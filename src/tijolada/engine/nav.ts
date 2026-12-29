import {
  TIJO_BOXES,
  TIJO_HALF_X,
  TIJO_HALF_Z,
  TIJO_RADIUS,
  TIJO_STEP,
} from '../../contracts';

/** Grade de caminhada do mapa: cada célula guarda a altura do chão para um boneco parado ali. */
const CELL = 0.5;
const W = (TIJO_HALF_X * 2) / CELL;
const H = (TIJO_HALF_Z * 2) / CELL;
const CLEARANCE = TIJO_RADIUS + 0.05;
/** Dá para se jogar daqui para baixo. */
const MAX_DROP = 3;

const centerX = (i: number) => -TIJO_HALF_X + ((i % W) + 0.5) * CELL;
const centerZ = (i: number) => -TIJO_HALF_Z + (Math.floor(i / W) + 0.5) * CELL;

const HEIGHT = Float32Array.from({ length: W * H }, (_, i) => {
  const x = centerX(i);
  const z = centerZ(i);
  let top = 0;
  for (const b of TIJO_BOXES)
    if (
      x + CLEARANCE > b.x0 &&
      x - CLEARANCE < b.x1 &&
      z + CLEARANCE > b.z0 &&
      z - CLEARANCE < b.z1
    )
      top = Math.max(top, b.y1);
  return top;
});

const walkable = (from: number, to: number) => {
  const d = HEIGHT[to] - HEIGHT[from];
  return d <= TIJO_STEP && d >= -MAX_DROP;
};

export function cellAt(x: number, z: number): number {
  const cx = Math.floor((x + TIJO_HALF_X) / CELL);
  const cz = Math.floor((z + TIJO_HALF_Z) / CELL);
  return (
    Math.min(H - 1, Math.max(0, cz)) * W + Math.min(W - 1, Math.max(0, cx))
  );
}

function neighbors(i: number): number[] {
  const x = i % W;
  const out: number[] = [];
  if (x > 0) out.push(i - 1);
  if (x < W - 1) out.push(i + 1);
  if (i >= W) out.push(i - W);
  if (i < W * (H - 1)) out.push(i + W);
  return out;
}

/** Passos até o destino a partir de cada célula (-1 = não chega). */
export function fieldTo(x: number, z: number): Int16Array {
  const dist = new Int16Array(W * H).fill(-1);
  const goal = cellAt(x, z);
  dist[goal] = 0;
  const queue = [goal];
  for (let q = 0; q < queue.length; q++) {
    const to = queue[q];
    for (const from of neighbors(to))
      if (dist[from] < 0 && walkable(from, to)) {
        dist[from] = dist[to] + 1;
        queue.push(from);
      }
  }
  return dist;
}

/** Ponto alguns passos à frente no caminho, ou null se não há caminho. */
export function nextPoint(
  field: Int16Array,
  x: number,
  z: number,
  ahead = 3,
): { x: number; z: number; left: number } | null {
  let at = cellAt(x, z);
  if (field[at] < 0) {
    // Encostado numa parede a célula pode ser "alta": usa a vizinha.
    const side = neighbors(at).find((n) => field[n] >= 0);
    if (side === undefined) return null;
    at = side;
  }
  for (let step = 0; step < ahead && field[at] > 0; step++) {
    const next = neighbors(at).find(
      (n) => field[n] >= 0 && field[n] < field[at] && walkable(at, n),
    );
    if (next === undefined) break;
    at = next;
  }
  return { x: centerX(at), z: centerZ(at), left: field[at] };
}
