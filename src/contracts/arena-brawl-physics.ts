/**
 * Movimento e colisão do Arena Brawl, sem estado. O servidor usa estas funções na simulação e o
 * front pode usar as mesmas para prever o próprio personagem (e reconciliar com `lastProcessedSeq`).
 */

import { BRAWL_TILE } from './arena-brawl-maps';

export interface BrawlVec {
  x: number;
  z: number;
}

/** Mapa vivo: `cells` é a grade achatada (linha * width + coluna), centrada em (0, 0). */
export interface BrawlGrid {
  width: number;
  height: number;
  cells: string[];
}

export function brawlGrid(rows: readonly string[]): BrawlGrid {
  return {
    width: rows[0].length,
    height: rows.length,
    cells: rows.flatMap((r) => [...r]),
  };
}

export function brawlRows(grid: BrawlGrid): string[] {
  return Array.from({ length: grid.height }, (_, r) =>
    grid.cells.slice(r * grid.width, (r + 1) * grid.width).join(''),
  );
}

/** Índice do bloco que contém o ponto, ou -1 fora do mapa. */
export function brawlTileAt(grid: BrawlGrid, x: number, z: number): number {
  const c = Math.floor(x + grid.width / 2);
  const r = Math.floor(z + grid.height / 2);
  if (c < 0 || r < 0 || c >= grid.width || r >= grid.height) return -1;
  return r * grid.width + c;
}

export function brawlTileCenter(grid: BrawlGrid, tile: number): BrawlVec {
  return {
    x: (tile % grid.width) - grid.width / 2 + 0.5,
    z: Math.floor(tile / grid.width) - grid.height / 2 + 0.5,
  };
}

/** Parede, parede quebrável e caixa bloqueiam; fora do mapa também. */
export function brawlSolid(grid: BrawlGrid, tile: number): boolean {
  if (tile < 0) return true;
  const c = grid.cells[tile];
  return (
    c === BRAWL_TILE.WALL ||
    c === BRAWL_TILE.BREAKABLE ||
    c === BRAWL_TILE.CRATE
  );
}

/** Tira o círculo de dentro dos blocos vizinhos. Devolve a normal do último choque, se houve. */
export function brawlPushOut(
  grid: BrawlGrid,
  p: BrawlVec,
  radius: number,
): BrawlVec | null {
  let normal: BrawlVec | null = null;
  // Duas voltas: sair de um bloco pode encostar em outro (cantos).
  for (let pass = 0; pass < 2; pass++) {
    const c0 = Math.floor(p.x - radius + grid.width / 2);
    const c1 = Math.floor(p.x + radius + grid.width / 2);
    const r0 = Math.floor(p.z - radius + grid.height / 2);
    const r1 = Math.floor(p.z + radius + grid.height / 2);
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const inside = c >= 0 && r >= 0 && c < grid.width && r < grid.height;
        if (inside && !brawlSolid(grid, r * grid.width + c)) continue;
        const minX = c - grid.width / 2;
        const minZ = r - grid.height / 2;
        const nx = Math.max(minX, Math.min(p.x, minX + 1));
        const nz = Math.max(minZ, Math.min(p.z, minZ + 1));
        let dx = p.x - nx;
        let dz = p.z - nz;
        const d = Math.hypot(dx, dz);
        if (d >= radius) continue;
        let push = radius - d;
        if (d > 1e-6) {
          dx /= d;
          dz /= d;
        } else {
          // Centro dentro do bloco: sai pelo lado mais perto.
          const sides = [
            { d: p.x - minX, x: -1, z: 0 },
            { d: minX + 1 - p.x, x: 1, z: 0 },
            { d: p.z - minZ, x: 0, z: -1 },
            { d: minZ + 1 - p.z, x: 0, z: 1 },
          ].sort((a, b) => a.d - b.d);
          dx = sides[0].x;
          dz = sides[0].z;
          push = sides[0].d + radius;
        }
        p.x += dx * push;
        p.z += dz * push;
        normal = { x: dx, z: dz };
      }
  }
  return normal;
}

/** Anda `dx, dz` em passos curtos, deslizando nas paredes. Altera `p`. */
export function brawlMove(
  grid: BrawlGrid,
  p: BrawlVec,
  dx: number,
  dz: number,
  radius: number,
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.25));
  for (let i = 0; i < steps; i++) {
    p.x += dx / steps;
    p.z += dz / steps;
    brawlPushOut(grid, p, radius);
  }
}

/** Um passo do personagem com o direcional (`mx, mz` em [-1, 1]; diagonal não corre mais). */
export function brawlWalk(
  grid: BrawlGrid,
  p: BrawlVec,
  mx: number,
  mz: number,
  speed: number,
  radius: number,
  dt: number,
): void {
  const len = Math.hypot(mx, mz);
  if (len < 0.05) return;
  const k = (speed * dt) / Math.max(1, len);
  brawlMove(grid, p, mx * k, mz * k, radius);
}

/** Nada sólido entre os dois pontos. */
export function brawlLineClear(
  grid: BrawlGrid,
  a: BrawlVec,
  b: BrawlVec,
  /** Bloco ignorado (a própria caixa que é o alvo). */
  except = -1,
): boolean {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.2);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const tile = brawlTileAt(
      grid,
      a.x + (b.x - a.x) * t,
      a.z + (b.z - a.z) * t,
    );
    if (tile !== except && brawlSolid(grid, tile)) return false;
  }
  return true;
}
