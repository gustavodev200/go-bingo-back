// Maré Brava: the island (deterministic from the seed), collision and player movement.
// Server and client run exactly this code: the server decides, the client predicts.
import {
  MARE_DEPLOYS,
  type MareDeployKind,
  type MarePieceKind,
} from './mare-items';

// Local references: globals are slow to reach inside test sandboxes and these run millions of times.
const { imul, floor, hypot, cos, sin, min, max, abs, sqrt, PI } = Math;

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Side of the square map, metres (~2 km²). */
export const MARE_SIZE = 1400;
export const MARE_HALF = MARE_SIZE / 2;
/** Terrain grid step; the drawn mesh uses the same vertices, so feet match the ground. */
export const MARE_CELL = 4;
const N = MARE_SIZE / MARE_CELL + 1;

export const MARE_STEP_DT = 1 / 30;
export const MARE_EYE = 1.62;
export const MARE_EYE_CROUCH = 1.05;
export const MARE_BODY_H = 1.75;
export const MARE_BODY_R = 0.34;
const CLIMB = 0.55;
const GRAVITY = 17;
/** Full day, seconds. */
export const MARE_DAY = 24 * 60;

export const MARE_U = 3;
export const MARE_WALL = 0.2;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Integer hash to 0..1; no trigonometry, so every engine agrees. */
export function mareHash(x: number, y: number, seed: number): number {
  let h =
    imul(x | 0, 374761393) ^
    imul(y | 0, 668265263) ^
    imul(seed | 0, 1274126177);
  h = imul(h ^ (h >>> 13), 1103515245);
  h = imul(h ^ (h >>> 16), 1540483477);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export function mareNoise(x: number, y: number, seed: number): number {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return lerp(
    lerp(mareHash(ix, iy, seed), mareHash(ix + 1, iy, seed), u),
    lerp(mareHash(ix, iy + 1, seed), mareHash(ix + 1, iy + 1, seed), u),
    v,
  );
}

function fbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * mareNoise(x, y, seed + i * 17);
    x *= 2.03;
    y *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

/** 0 = midnight, 0.5 = noon. */
export const mareDayFraction = (clock: number) => (clock / MARE_DAY) % 1;
/** Sunlight 0..1; nights are the shorter part of the cycle. */
export const mareSunlight = (clock: number) =>
  clamp01(0.62 - cos(mareDayFraction(clock) * PI * 2) * 0.9);

// ---------------------------------------------------------------------------
// Collision
// ---------------------------------------------------------------------------

export interface MareBox {
  id: string;
  x: number;
  z: number;
  y0: number;
  y1: number;
  hx: number;
  hz: number;
  /** cos/sin of the yaw. */
  c: number;
  s: number;
  /** Cylinder radius (trees, tanks). */
  r?: number;
  /** Slope: y0 at local +z, y1 at local -z. */
  ramp?: boolean;
}

const GRID = 8;
const MARGIN = 1.2;
const NONE: MareBox[] = [];

/** Spatial hash of static boxes; one cell lookup covers any body narrower than the margin. */
export class MareGrid {
  private readonly cells = new Map<number, MareBox[]>();
  private readonly byId = new Map<string, MareBox[]>();

  private key(cx: number, cz: number) {
    return (cx + 512) * 1024 + (cz + 512);
  }

  add(box: MareBox): void {
    const list = this.byId.get(box.id);
    if (list) list.push(box);
    else this.byId.set(box.id, [box]);
    this.each(box, (k) => {
      const cell = this.cells.get(k);
      if (cell) cell.push(box);
      else this.cells.set(k, [box]);
    });
  }

  remove(id: string): void {
    for (const box of this.byId.get(id) ?? NONE)
      this.each(box, (k) => {
        const cell = this.cells.get(k);
        const i = cell?.indexOf(box) ?? -1;
        if (cell && i >= 0) cell.splice(i, 1);
      });
    this.byId.delete(id);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  near(x: number, z: number): readonly MareBox[] {
    return this.cells.get(this.key(floor(x / GRID), floor(z / GRID))) ?? NONE;
  }

  private each(b: MareBox, fn: (key: number) => void) {
    const ex = (b.r ?? abs(b.hx * b.c) + abs(b.hz * b.s)) + MARGIN;
    const ez = (b.r ?? abs(b.hx * b.s) + abs(b.hz * b.c)) + MARGIN;
    for (let i = floor((b.x - ex) / GRID); i <= floor((b.x + ex) / GRID); i++)
      for (let j = floor((b.z - ez) / GRID); j <= floor((b.z + ez) / GRID); j++)
        fn(this.key(i, j));
  }
}

export function mareBox(
  id: string,
  x: number,
  y0: number,
  z: number,
  w: number,
  h: number,
  d: number,
  yaw = 0,
): MareBox {
  return {
    id,
    x,
    z,
    y0,
    y1: y0 + h,
    hx: w / 2,
    hz: d / 2,
    c: cos(yaw),
    s: sin(yaw),
  };
}

export interface MareSpace {
  map: MareMap;
  grid: MareGrid;
}

/** Highest surface a body with feet at `y` can stand on. */
export function mareGround(
  space: MareSpace,
  x: number,
  z: number,
  y: number,
): number {
  let top = space.map.height(x, z);
  for (const b of space.grid.near(x, z)) {
    if (b.y0 > y + CLIMB) continue;
    const dx = x - b.x;
    const dz = z - b.z;
    if (b.r !== undefined) {
      if (b.y1 <= y + CLIMB && b.y1 > top && dx * dx + dz * dz < b.r * b.r)
        top = b.y1;
      continue;
    }
    const lx = dx * b.c - dz * b.s;
    const lz = dx * b.s + dz * b.c;
    if (abs(lx) > b.hx + 0.12 || abs(lz) > b.hz + 0.12) continue;
    const surface = b.ramp
      ? b.y0 + (b.y1 - b.y0) * clamp01((b.hz - lz) / (2 * b.hz))
      : b.y1;
    if (surface <= y + CLIMB && surface > top) top = surface;
  }
  return top;
}

/** Pushes a standing circle out of the walls around it; returns true when it touched one. */
export function mareCollide(
  space: MareSpace,
  p: { x: number; y: number; z: number },
  radius: number,
  height: number,
): boolean {
  let hit = false;
  for (let pass = 0; pass < 2; pass++)
    for (const b of space.grid.near(p.x, p.z)) {
      if (b.ramp || b.y1 <= p.y + CLIMB || b.y0 >= p.y + height) continue;
      const dx = p.x - b.x;
      const dz = p.z - b.z;
      if (b.r !== undefined) {
        const min = b.r + radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = sqrt(d2) || 1e-4;
        p.x = b.x + (dx / d) * min;
        p.z = b.z + (dz / d) * min;
        hit = true;
        continue;
      }
      const lx = dx * b.c - dz * b.s;
      const lz = dx * b.s + dz * b.c;
      const qx = max(-b.hx, min(b.hx, lx));
      const qz = max(-b.hz, min(b.hz, lz));
      let nx = lx - qx;
      let nz = lz - qz;
      const d2 = nx * nx + nz * nz;
      if (d2 >= radius * radius) continue;
      let ox: number;
      let oz: number;
      if (d2 > 1e-9) {
        const d = sqrt(d2);
        nx /= d;
        nz /= d;
        ox = qx + nx * radius;
        oz = qz + nz * radius;
      } else if (b.hx - abs(lx) < b.hz - abs(lz)) {
        ox = (lx < 0 ? -1 : 1) * (b.hx + radius);
        oz = lz;
      } else {
        ox = lx;
        oz = (lz < 0 ? -1 : 1) * (b.hz + radius);
      }
      p.x = b.x + ox * b.c + oz * b.s;
      p.z = b.z - ox * b.s + oz * b.c;
      hit = true;
    }
  return hit;
}

export interface MareRayHit {
  dist: number;
  /** Box id, or 'ground'. */
  id: string;
}

/** Distance along a unit ray to an oriented box, or -1. */
export function mareRayBox(
  b: MareBox,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): number {
  const px = ox - b.x;
  const pz = oz - b.z;
  const o = [px * b.c - pz * b.s, oy, px * b.s + pz * b.c];
  const v = [dx * b.c - dz * b.s, dy, dx * b.s + dz * b.c];
  const hx = b.r ?? b.hx;
  const hz = b.r ?? b.hz;
  const lo = [-hx, b.y0, -hz];
  const hi = [hx, b.y1, hz];
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (abs(v[i]) < 1e-9) {
      if (o[i] < lo[i] || o[i] > hi[i]) return -1;
      continue;
    }
    const a = (lo[i] - o[i]) / v[i];
    const c = (hi[i] - o[i]) / v[i];
    t0 = max(t0, min(a, c));
    t1 = min(t1, max(a, c));
    if (t0 > t1) return -1;
  }
  return t0;
}

/** First thing a ray meets: walls, trees, rocks or the ground. */
export function mareRaycast(
  space: MareSpace,
  o: { x: number; y: number; z: number },
  d: { x: number; y: number; z: number },
  reach: number,
): MareRayHit | null {
  let best: MareRayHit | null = null;
  const seen = new Set<readonly MareBox[]>();
  for (let t = 0; t <= reach + 1; t += 1) {
    if (best && best.dist < t - 2) break;
    const at = min(t, reach);
    const x = o.x + d.x * at;
    const z = o.z + d.z * at;
    const cell = space.grid.near(x, z);
    if (!seen.has(cell)) {
      seen.add(cell);
      for (const b of cell) {
        if (b.ramp) continue;
        const dist = mareRayBox(b, o.x, o.y, o.z, d.x, d.y, d.z);
        if (dist >= 0 && dist <= reach && (!best || dist < best.dist))
          best = { dist, id: b.id };
      }
    }
    if ((!best || at < best.dist) && o.y + d.y * at < space.map.height(x, z)) {
      let lo = max(0, at - 1);
      let hi = at;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        if (
          o.y + d.y * mid <
          space.map.height(o.x + d.x * mid, o.z + d.z * mid)
        )
          hi = mid;
        else lo = mid;
      }
      if (!best || hi < best.dist) best = { dist: hi, id: 'ground' };
      break;
    }
  }
  return best;
}

export function mareDirection(yaw: number, pitch: number) {
  const c = cos(pitch);
  return { x: -sin(yaw) * c, y: sin(pitch), z: -cos(yaw) * c };
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

export interface MareBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ground: boolean;
  swim: boolean;
  /** 0..100 */
  stamina: number;
}

export interface MareCommand {
  /** Strafe and forward, -1..1. */
  mx: number;
  mz: number;
  yaw: number;
  run: boolean;
  jump: boolean;
  crouch: boolean;
}

/**
 * One fixed movement step. Returns the landing speed (0 when not landing) so the
 * server can apply fall damage.
 */
export function mareStep(
  b: MareBody,
  cmd: MareCommand,
  space: MareSpace,
  slow = 1,
): number {
  const dt = MARE_STEP_DT;
  let { mx, mz } = cmd;
  const len = hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  const running =
    cmd.run && !cmd.crouch && mz > 0.3 && b.stamina > 0 && !b.swim;
  b.stamina = running
    ? max(0, b.stamina - 9 * dt)
    : min(100, b.stamina + (len > 0.1 ? 7 : 14) * dt);
  const speed = (b.swim ? 2.6 : cmd.crouch ? 1.9 : running ? 6 : 3.9) * slow;
  const sy = sin(cmd.yaw);
  const cy = cos(cmd.yaw);
  const tx = (mx * cy - mz * sy) * speed;
  const tz = (-mx * sy - mz * cy) * speed;
  const k = min(1, (b.ground ? 14 : 2.5) * dt);
  b.vx += (tx - b.vx) * k;
  b.vz += (tz - b.vz) * k;

  const px = b.x;
  const pz = b.z;
  const from = space.map.height(px, pz);
  b.x += b.vx * dt;
  b.z += b.vz * dt;
  // Cliffs: too steep to walk up while the feet are on bare ground.
  const rise = space.map.height(b.x, b.z) - from;
  if (rise > 0 && b.y - from < 0.3 && rise > 1.35 * hypot(b.x - px, b.z - pz)) {
    b.x = px;
    b.z = pz;
  }
  mareCollide(space, b, MARE_BODY_R, cmd.crouch ? 1.2 : MARE_BODY_H);
  const edge = MARE_HALF - 10;
  b.x = max(-edge, min(edge, b.x));
  b.z = max(-edge, min(edge, b.z));

  const floor = mareGround(space, b.x, b.z, b.y);
  const float = space.map.water(b.x, b.z) - 1.3;
  if (floor < float && b.y <= float + 0.08) {
    b.swim = true;
    b.ground = true;
    b.vy = 0;
    b.y += (float - b.y) * min(1, 6 * dt);
    return 0;
  }
  b.swim = false;

  if (b.ground) {
    if (cmd.jump && b.stamina > 6) {
      b.vy = 6;
      b.ground = false;
      b.stamina -= 6;
    } else if (b.y - floor < 0.5) {
      b.y = floor;
      b.vy = 0;
      return 0;
    } else b.ground = false;
  }
  b.vy -= GRAVITY * dt;
  const head = b.y + MARE_BODY_H;
  b.y += b.vy * dt;
  if (b.vy > 0)
    for (const w of space.grid.near(b.x, b.z)) {
      if (
        w.ramp ||
        w.r !== undefined ||
        w.y0 < head - 0.05 ||
        w.y0 > b.y + MARE_BODY_H
      )
        continue;
      const dx = b.x - w.x;
      const dz = b.z - w.z;
      if (abs(dx * w.c - dz * w.s) < w.hx && abs(dx * w.s + dz * w.c) < w.hz) {
        b.y = w.y0 - MARE_BODY_H;
        b.vy = 0;
      }
    }
  if (b.vy <= 0 && b.y <= floor) {
    const impact = -b.vy;
    b.y = floor;
    b.vy = 0;
    b.ground = true;
    return impact;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export const MARE_NODES = {
  tree: {
    name: 'Jatobá',
    tool: 'wood',
    r: 0.42,
    h: 6,
    gives: { wood: 500 },
    bonus: {},
  },
  pine: {
    name: 'Araucária',
    tool: 'wood',
    r: 0.4,
    h: 8,
    gives: { wood: 600 },
    bonus: {},
  },
  palm: {
    name: 'Coqueiro',
    tool: 'wood',
    r: 0.28,
    h: 6,
    gives: { wood: 300 },
    bonus: { coco: 2 },
  },
  cactus: {
    name: 'Mandacaru',
    tool: 'wood',
    r: 0.4,
    h: 3,
    gives: { fiber: 40, cloth: 20 },
    bonus: { pitanga: 2 },
  },
  rock: {
    name: 'Rocha',
    tool: 'rock',
    r: 1.1,
    h: 1.5,
    gives: { stone: 600 },
    bonus: {},
  },
  iron: {
    name: 'Rocha com ferro',
    tool: 'rock',
    r: 1.1,
    h: 1.6,
    gives: { iron_ore: 350, stone: 100 },
    bonus: {},
  },
  brim: {
    name: 'Rocha com enxofre',
    tool: 'rock',
    r: 1.1,
    h: 1.6,
    gives: { sulfur: 250, stone: 100 },
    bonus: {},
  },
  sisal: {
    name: 'Sisal',
    tool: 'hand',
    r: 0,
    h: 1,
    gives: { fiber: 20, cloth: 6 },
    bonus: {},
  },
  pitanga: {
    name: 'Pitangueira',
    tool: 'hand',
    r: 0,
    h: 1.2,
    gives: { pitanga: 4 },
    bonus: {},
  },
} as const satisfies Record<
  string,
  {
    name: string;
    tool: 'wood' | 'rock' | 'hand';
    r: number;
    h: number;
    gives: Record<string, number>;
    bonus: Record<string, number>;
  }
>;
export type MareNodeKind = keyof typeof MARE_NODES;

export interface MareNode {
  id: number;
  kind: MareNodeKind;
  x: number;
  y: number;
  z: number;
  /** Size multiplier. */
  s: number;
  yaw: number;
}

export function mareNodeBox(n: MareNode): MareBox | null {
  const info = MARE_NODES[n.kind];
  if (!info.r) return null;
  return {
    id: `n${n.id}`,
    x: n.x,
    z: n.z,
    y0: n.y - 1,
    y1: n.y + info.h * n.s,
    hx: info.r * n.s,
    hz: info.r * n.s,
    c: 1,
    s: 0,
    r: info.r * n.s,
  };
}

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

export type MareMat =
  | 'concrete'
  | 'rust'
  | 'brick'
  | 'wood'
  | 'steel'
  | 'roof'
  | 'white'
  | 'red'
  | 'glow';

export interface MareSolid {
  shape: 'box' | 'cyl' | 'ramp';
  mat: MareMat;
  x: number;
  /** Bottom. */
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  yaw: number;
}

export interface MareCrate {
  id: string;
  tier: 1 | 2 | 3;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export type MarePlaceKind =
  'vila' | 'porto' | 'estaleiro' | 'cidade' | 'usina' | 'forte' | 'farol';

export interface MarePlace {
  kind: MarePlaceKind;
  name: string;
  x: number;
  y: number;
  z: number;
  r: number;
  yaw: number;
  tier: 0 | 1 | 2 | 3;
  /** No fighting here. */
  safe: boolean;
  /** Contamination per second near the centre. */
  radiation: number;
  solids: MareSolid[];
  crates: MareCrate[];
  guards: { x: number; z: number }[];
  /** Merchant position. */
  trader?: { x: number; y: number; z: number; yaw: number };
}

export interface MareLake {
  x: number;
  z: number;
  r: number;
  level: number;
}

const PLACE_INFO: Record<
  MarePlaceKind,
  { name: string; r: number; tier: 0 | 1 | 2 | 3; radiation: number }
> = {
  vila: { name: 'Vila da Lagoa', r: 30, tier: 0, radiation: 0 },
  porto: { name: 'Porto Caído', r: 34, tier: 1, radiation: 0 },
  farol: { name: 'Farol Apagado', r: 20, tier: 1, radiation: 0 },
  estaleiro: { name: 'Estaleiro Santa Rita', r: 38, tier: 2, radiation: 0 },
  cidade: { name: 'Cidade Baixa', r: 44, tier: 1, radiation: 0 },
  usina: { name: 'Usina da Maré', r: 40, tier: 2, radiation: 1.2 },
  forte: { name: 'Forte Albatroz', r: 48, tier: 3, radiation: 3 },
};

/** Collects a place's pieces in local coordinates and turns them into the world. */
class PlaceBuilder {
  constructor(private readonly p: MarePlace) {}

  private at(x: number, z: number) {
    const c = cos(this.p.yaw);
    const s = sin(this.p.yaw);
    return { x: this.p.x + x * c + z * s, z: this.p.z - x * s + z * c };
  }

  box(
    mat: MareMat,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    y = 0,
    yaw = 0,
  ) {
    this.p.solids.push({
      shape: 'box',
      mat,
      ...this.at(x, z),
      y: this.p.y + y,
      w,
      h,
      d,
      yaw: this.p.yaw + yaw,
    });
    return this;
  }

  cyl(mat: MareMat, x: number, z: number, r: number, h: number, y = 0) {
    this.p.solids.push({
      shape: 'cyl',
      mat,
      ...this.at(x, z),
      y: this.p.y + y,
      w: r * 2,
      h,
      d: r * 2,
      yaw: 0,
    });
    return this;
  }

  ramp(
    mat: MareMat,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    y = 0,
    yaw = 0,
  ) {
    this.p.solids.push({
      shape: 'ramp',
      mat,
      ...this.at(x, z),
      y: this.p.y + y,
      w,
      h,
      d,
      yaw: this.p.yaw + yaw,
    });
    return this;
  }

  /** Four walls with a door on the +z side and windows; roof optional. */
  house(
    mat: MareMat,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    roof: MareMat | null = 'roof',
    door = 1.8,
  ) {
    const t = 0.3;
    const side = (w - door) / 2;
    this.box('concrete', x, z, w + 0.4, d + 0.4, 0.2, -0.05);
    this.box(mat, x, z - d / 2, w, t, h);
    this.box(mat, x - w / 2, z, t, d, h);
    this.box(mat, x + w / 2, z, t, d, h);
    this.box(mat, x - (door + side) / 2, z + d / 2, side, t, h);
    this.box(mat, x + (door + side) / 2, z + d / 2, side, t, h);
    if (h > 2.6) this.box(mat, x, z + d / 2, door, t, h - 2.4, 2.4);
    if (roof) this.box(roof, x, z, w + 0.8, d + 0.8, 0.25, h);
    return this;
  }

  crate(tier: 1 | 2 | 3, x: number, z: number, y = 0.15) {
    this.p.crates.push({
      id: `c${this.p.kind}${this.p.crates.length}`,
      tier,
      ...this.at(x, z),
      y: this.p.y + y,
      yaw: this.p.yaw + this.p.crates.length,
    });
    return this;
  }

  guard(x: number, z: number) {
    this.p.guards.push(this.at(x, z));
    return this;
  }

  trader(x: number, z: number) {
    this.p.trader = {
      ...this.at(x, z),
      y: this.p.y + 0.15,
      yaw: this.p.yaw + PI,
    };
  }
}

const BUILD: Record<MarePlaceKind, (b: PlaceBuilder) => void> = {
  vila: (b) => {
    b.house('white', -11, -9, 9, 7, 3)
      .house('white', 11, -9, 9, 7, 3)
      .house('wood', 0, -17, 7, 6, 3);
    b.box('wood', 0, 6, 5, 1, 1).box('roof', 0, 7.5, 6.4, 4.4, 0.2, 2.9);
    for (const [x, z] of [
      [-3, 5.6],
      [3, 5.6],
      [-3, 9.4],
      [3, 9.4],
    ])
      b.box('wood', x, z, 0.2, 0.2, 2.9);
    b.cyl('concrete', 0, -4, 1.6, 0.8).trader(0, 7.6);
  },
  porto: (b) => {
    b.house('rust', -12, -6, 12, 9, 4.2).house('brick', 10, -10, 9, 8, 3.4);
    for (const [x, z, a, m] of [
      [6, 6, 0.2, 'red'],
      [12, 9, 1.4, 'steel'],
      [-4, 10, 0, 'rust'],
      [-14, 11, 0.5, 'steel'],
    ] as const)
      b.box(m, x, z, 6, 2.5, 2.6, 0, a);
    b.box('red', 6.3, 6.1, 6, 2.5, 2.6, 2.6, 0.5);
    b.box('wood', 0, 26, 4, 24, 0.4, -0.3)
      .box('steel', 20, 0, 1, 1, 12)
      .box('steel', 15, 0, 14, 0.9, 0.9, 12);
    b.crate(1, -14, -8)
      .crate(1, -9, -4)
      .crate(1, 10, -12)
      .crate(1, 0, 3, 0)
      .crate(1, 0, 34, 0.12);
  },
  farol: (b) => {
    b.cyl('white', 0, 0, 3.2, 7)
      .cyl('red', 0, 0, 2.9, 5, 7)
      .cyl('white', 0, 0, 2.6, 5, 12)
      .cyl('steel', 0, 0, 3.4, 0.4, 17)
      .cyl('glow', 0, 0, 1.6, 2.2, 17.4)
      .cyl('red', 0, 0, 2.2, 0.8, 19.6);
    b.house('white', 9, -3, 6, 6, 3).crate(1, 9, -4.5).crate(1, -5, 2, 0);
  },
  estaleiro: (b) => {
    b.house('rust', 0, -14, 24, 14, 7, 'roof', 7);
    b.box('steel', 0, 12, 7, 22, 3, 0.6)
      .box('rust', 0, 0.5, 5, 2, 3, 0.6)
      .box('rust', 0, 18, 4, 5, 2.4, 3.6);
    b.ramp('wood', 5.5, 8, 3, 9, 3.6)
      .cyl('rust', -20, 6, 4, 7)
      .cyl('steel', -20, 16, 3.4, 5);
    b.box('red', 18, 6, 2.5, 6, 2.6).box('steel', 20, 14, 2.5, 6, 2.6, 0, 0.6);
    b.crate(2, -8, -17)
      .crate(2, 8, -17)
      .crate(1, 0, -12)
      .crate(2, 0, 12, 3.6)
      .crate(1, 15, 2, 0);
    b.guard(0, -4).guard(12, 12).guard(-12, 10);
  },
  cidade: (b) => {
    b.house('brick', -18, -14, 11, 9, 3.4)
      .house('white', 2, -18, 12, 9, 3.4, null)
      .house('brick', 20, -14, 10, 10, 6);
    b.house('white', -20, 10, 10, 9, 3.4, null).house(
      'brick',
      18,
      12,
      12,
      9,
      3.4,
    );
    b.box('brick', 0, 10, 0.4, 9, 2.2)
      .box('concrete', 3, 14, 7, 0.4, 1.2)
      .box('rust', -6, 0, 4.2, 1.8, 1.4, 0, 0.4)
      .box('red', 9, 1, 4.2, 1.8, 1.4, 0, -0.7);
    b.crate(1, -20, -16)
      .crate(1, 2, -20)
      .crate(1, 20, -17)
      .crate(1, -22, 9)
      .crate(1, 20, 10)
      .crate(1, -6, 5, 0);
  },
  usina: (b) => {
    b.house('concrete', 0, -14, 20, 13, 6, 'roof', 4)
      .cyl('concrete', -19, 8, 6, 13)
      .cyl('concrete', 19, 8, 6, 13);
    b.cyl('rust', 0, 10, 3, 5)
      .box('steel', -9, 9, 12, 0.8, 0.8, 3)
      .box('steel', 9, 9, 12, 0.8, 0.8, 3);
    b.house('steel', 24, -14, 7, 7, 3.2);
    b.crate(2, -7, -17)
      .crate(2, 7, -17)
      .crate(2, 24, -15)
      .crate(1, 0, 5, 0)
      .crate(2, 0, 16, 0);
    b.guard(0, 0).guard(-10, 16).guard(10, 16).guard(14, -6);
  },
  forte: (b) => {
    const w = 36;
    b.box('concrete', 0, -w, w * 2, 1.4, 5)
      .box('concrete', -w, 0, 1.4, w * 2, 5)
      .box('concrete', w, 0, 1.4, w * 2, 5);
    b.box('concrete', -21, w, 30, 1.4, 5).box('concrete', 21, w, 30, 1.4, 5);
    for (const [x, z] of [
      [-w, -w],
      [w, -w],
      [-w, w],
      [w, w],
    ])
      b.cyl('concrete', x, z, 3.6, 7.5);
    b.house('concrete', 0, -20, 22, 14, 5, 'concrete', 3)
      .house('steel', -22, 8, 11, 9, 3.6)
      .house('steel', 22, 8, 11, 9, 3.6);
    b.cyl('steel', 0, 4, 0.6, 16)
      .cyl('glow', 0, 4, 1.1, 1.4, 16)
      .box('concrete', -6, 20, 5, 1, 1.2)
      .box('concrete', 7, 24, 5, 1, 1.2, 0, 0.5);
    b.crate(3, -8, -24)
      .crate(3, 8, -24)
      .crate(3, 0, -23)
      .crate(2, -24, 6)
      .crate(2, 24, 6)
      .crate(2, 12, -4, 0);
    b.guard(0, 26)
      .guard(-12, 14)
      .guard(12, 14)
      .guard(0, -8)
      .guard(-18, -10)
      .guard(18, -10)
      .guard(0, -18);
  },
};

export type MareBiome = 'praia' | 'mata' | 'campo' | 'sertao' | 'serra';

/** Everything about the island that never changes until the next wipe. */
export class MareMap {
  readonly heights = new Float32Array(N * N);
  readonly places: MarePlace[] = [];
  readonly lakes: MareLake[] = [];
  readonly nodes: MareNode[] = [];
  readonly spawns: { x: number; z: number }[] = [];
  private readonly c: number;
  private readonly s: number;

  constructor(readonly seed: number) {
    const a = mareHash(1, 1, seed) * PI * 2;
    this.c = cos(a);
    this.s = sin(a);
    this.layout(a);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++)
        this.heights[j * N + i] = this.shaped(
          i * MARE_CELL - MARE_HALF,
          j * MARE_CELL - MARE_HALF,
        );
    for (const p of this.places) BUILD[p.kind](new PlaceBuilder(p));
    this.scatter();
    this.findSpawns();
  }

  /** Same triangles as the drawn mesh. */
  height(x: number, z: number): number {
    const gx = max(0, min(N - 1.001, (x + MARE_HALF) / MARE_CELL));
    const gz = max(0, min(N - 1.001, (z + MARE_HALF) / MARE_CELL));
    const i = floor(gx);
    const j = floor(gz);
    const u = gx - i;
    const v = gz - j;
    const k = j * N + i;
    const h = this.heights;
    const b = h[k + 1];
    const c = h[k + N];
    if (u + v <= 1) return h[k] + (b - h[k]) * u + (c - h[k]) * v;
    const d = h[k + N + 1];
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }

  water(x: number, z: number): number {
    return this.lakeAt(x, z)?.level ?? 0;
  }

  lakeAt(x: number, z: number): MareLake | null {
    for (const l of this.lakes) if (hypot(x - l.x, z - l.z) < l.r + 6) return l;
    return null;
  }

  /** Is there fresh water within reach of these feet? */
  freshWater(x: number, z: number): boolean {
    const l = this.lakeAt(x, z);
    return !!l && this.height(x, z) < l.level + 0.6;
  }

  placeAt(x: number, z: number, margin = 0): MarePlace | null {
    for (const p of this.places)
      if (hypot(x - p.x, z - p.z) < p.r + margin) return p;
    return null;
  }

  /** 0 = green, 1 = dry sertão. */
  dryness(x: number, z: number): number {
    const u = x * this.c - z * this.s;
    const v = x * this.s + z * this.c;
    return smooth(
      0.3,
      0.46,
      (u * 0.8 + v * 0.6) / 560 +
        (mareNoise(x / 120, z / 120, this.seed + 5) - 0.5) * 0.4,
    );
  }

  biome(x: number, z: number): MareBiome {
    const h = this.height(x, z);
    if (h > 36) return 'serra';
    if (h < 2.4 && !this.lakeAt(x, z)) return 'praia';
    if (this.dryness(x, z) > 0.5) return 'sertao';
    return mareNoise(x / 90, z / 90, this.seed + 6) > 0.56 ? 'campo' : 'mata';
  }

  private raw(x: number, z: number): number {
    const u = x * this.c - z * this.s;
    const v = x * this.s + z * this.c;
    const { seed } = this;
    const r =
      hypot(u, v) / 640 + (fbm(u / 170, v / 170, seed, 3) - 0.44) * 0.42;
    const land = 1 - smooth(0.62, 0.98, r);
    let h = -11 + land * 15.5;
    h += (fbm(u / 130 + 7, v / 130, seed + 1, 4) - 0.38) * 26 * land * land;
    const peak = 1 - smooth(40, 290, hypot(u + 60, v + 250));
    const ridge = 1 - abs(fbm(u / 95, v / 95 + 3, seed + 2, 4) * 2 - 0.95);
    h += peak * peak * (24 + ridge * 52);
    return h;
  }

  private shaped(x: number, z: number): number {
    let h = this.raw(x, z);
    for (const l of this.lakes) {
      const d = hypot(x - l.x, z - l.z);
      if (d > l.r + 40) continue;
      h = lerp(max(h, l.level + 0.8), h, smooth(l.r + 6, l.r + 40, d));
      if (d < l.r + 6)
        h = lerp(l.level - 4.5, l.level + 0.8, smooth(l.r * 0.35, l.r + 6, d));
    }
    for (const p of this.places) {
      const d = hypot(x - p.x, z - p.z);
      if (d < p.r + 30) h = lerp(p.y, h, smooth(p.r, p.r + 30, d));
    }
    return h;
  }

  /** From map-frame coordinates (rotated with the seed) to world ones. */
  private out(u: number, v: number) {
    return { x: u * this.c + v * this.s, z: -u * this.s + v * this.c };
  }

  private coast(angle: number, inset: number) {
    const dx = cos(angle);
    const dz = sin(angle);
    let r = 200;
    while (r < 660 && this.raw(dx * r, dz * r) > 1) r += 4;
    return { x: dx * (r - inset), z: dz * (r - inset) };
  }

  private layout(a: number) {
    for (const [u, v, r] of [
      [90, 120, 34],
      [-250, 60, 26],
    ] as const) {
      const p = this.out(u, v);
      this.lakes.push({ ...p, r, level: max(3, this.raw(p.x, p.z)) });
    }
    const add = (
      kind: MarePlaceKind,
      p: { x: number; z: number },
      yaw: number,
      y?: number,
    ) =>
      this.places.push({
        kind,
        ...PLACE_INFO[kind],
        ...p,
        y: y ?? max(3.5, this.raw(p.x, p.z)),
        yaw,
        safe: kind === 'vila',
        solids: [],
        crates: [],
        guards: [],
      });
    /** Yaw whose local +z looks at the sea along `angle`. */
    const seaward = (angle: number) => Math.atan2(cos(angle), sin(angle));
    add('vila', this.out(20, 90), a, this.lakes[0].level + 1.2);
    add('cidade', this.out(-150, 190), a + 0.6);
    add('usina', this.out(260, -90), a + 2.1);
    add('forte', this.out(-60, -120), a + PI * 0.1);
    for (const [kind, angle, inset] of [
      ['porto', 1.3 - a, 34],
      ['estaleiro', 3 - a, 46],
      ['farol', 0.5 - a, 26],
    ] as const)
      add(
        kind,
        this.coast(angle, inset),
        seaward(angle),
        kind === 'farol' ? 5 : 2.6,
      );
  }

  private scatter() {
    const step = 10;
    const per = MARE_SIZE / step;
    const { seed } = this;
    for (let j = 1; j < per - 1; j++)
      for (let i = 1; i < per - 1; i++) {
        const id = j * per + i;
        const roll = mareHash(i, j, seed + 21);
        const x =
          (i + 0.15 + mareHash(i, j, seed + 22) * 0.7) * step - MARE_HALF;
        const z =
          (j + 0.15 + mareHash(i, j, seed + 23) * 0.7) * step - MARE_HALF;
        const y = this.height(x, z);
        if (y < this.water(x, z) + 0.7 || this.placeAt(x, z, 5)) continue;
        const kind = this.nodeKind(
          this.biome(x, z),
          roll,
          mareHash(i, j, seed + 24),
        );
        if (!kind) continue;
        this.nodes.push({
          id,
          kind,
          x,
          y,
          z,
          s: 0.8 + mareHash(i, j, seed + 25) * 0.55,
          yaw: mareHash(i, j, seed + 26) * PI * 2,
        });
      }
  }

  private nodeKind(
    biome: MareBiome,
    roll: number,
    pick: number,
  ): MareNodeKind | null {
    switch (biome) {
      case 'praia':
        return roll < 0.13 ? 'palm' : roll < 0.16 ? 'rock' : null;
      case 'mata':
        if (roll < 0.42) return pick < 0.85 ? 'tree' : 'pine';
        return roll < 0.5
          ? pick < 0.65
            ? 'sisal'
            : 'pitanga'
          : roll < 0.54
            ? pick < 0.6
              ? 'rock'
              : 'iron'
            : null;
      case 'campo':
        if (roll < 0.05) return 'tree';
        return roll < 0.16
          ? pick < 0.65
            ? 'sisal'
            : 'pitanga'
          : roll < 0.22
            ? pick < 0.55
              ? 'rock'
              : pick < 0.88
                ? 'iron'
                : 'brim'
            : null;
      case 'sertao':
        return roll < 0.09
          ? 'cactus'
          : roll < 0.13
            ? 'sisal'
            : roll < 0.21
              ? pick < 0.35
                ? 'rock'
                : pick < 0.62
                  ? 'iron'
                  : 'brim'
              : null;
      default:
        return roll < 0.16
          ? 'pine'
          : roll < 0.3
            ? pick < 0.35
              ? 'rock'
              : pick < 0.72
                ? 'iron'
                : 'brim'
            : null;
    }
  }

  private findSpawns() {
    for (let i = 0; i < 40; i++) {
      const p = this.coast((i / 40) * PI * 2, 8);
      const h = this.height(p.x, p.z);
      if (h > 0.4 && h < 6 && !this.placeAt(p.x, p.z, 25)) this.spawns.push(p);
    }
    if (!this.spawns.length)
      this.spawns.push({ x: this.places[0].x, z: this.places[0].z });
  }

  /** Fixed colliders of every place. */
  addPlaces(grid: MareGrid): void {
    for (const p of this.places) {
      for (const s of p.solids) {
        const box = mareBox(`p${p.kind}`, s.x, s.y, s.z, s.w, s.h, s.d, s.yaw);
        if (s.shape === 'cyl') box.r = s.w / 2;
        if (s.shape === 'ramp') box.ramp = true;
        grid.add(box);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Player-made structures
// ---------------------------------------------------------------------------

/** A base: its own rotated grid of 3 m cells. `y` is the top of the foundations. */
export interface MareFrame {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface MarePieceSpot {
  kind: MarePieceKind;
  i: number;
  j: number;
  /** Storey. */
  l: number;
  /** Walls: 0 = -z side of the cell, 1 = -x side. Stairs and ramps: quarter turns. */
  e: number;
}

/** Two pieces with the same key cannot coexist. */
export function mareSpotKey(p: MarePieceSpot): string {
  switch (p.kind) {
    case 'foundation':
    case 'floor':
      return `f${p.i},${p.j},${p.l}`;
    case 'ramp':
      return `f${p.i},${p.j},0`;
    case 'stairs':
      return `s${p.i},${p.j},${p.l}`;
    default:
      return `w${p.i},${p.j},${p.l},${p.e}`;
  }
}

export function mareToWorld(f: MareFrame, lx: number, lz: number) {
  const c = cos(f.yaw);
  const s = sin(f.yaw);
  return { x: f.x + lx * c + lz * s, z: f.z - lx * s + lz * c };
}

export function mareToLocal(f: MareFrame, x: number, z: number) {
  const c = cos(f.yaw);
  const s = sin(f.yaw);
  const dx = x - f.x;
  const dz = z - f.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

export interface MarePart {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  yaw: number;
  ramp?: boolean;
}

/** Local boxes of a piece, relative to the frame. Drawing and collision both use them. */
export function marePieceParts(p: MarePieceSpot): MarePart[] {
  const U = MARE_U;
  const T = MARE_WALL;
  const cx = p.i * U;
  const cz = p.j * U;
  const y = p.l * U;
  if (p.kind === 'foundation')
    return [{ x: cx, y: -2.6, z: cz, w: U, h: 2.6, d: U, yaw: 0 }];
  if (p.kind === 'floor')
    return [{ x: cx, y: y - T, z: cz, w: U, h: T, d: U, yaw: 0 }];
  if (p.kind === 'stairs')
    return [
      {
        x: cx,
        y,
        z: cz,
        w: U * 0.6,
        h: U,
        d: U,
        yaw: (p.e * PI) / 2,
        ramp: true,
      },
    ];
  if (p.kind === 'ramp')
    return [
      {
        x: cx,
        y: -1.8,
        z: cz,
        w: U * 0.8,
        h: 1.8,
        d: U,
        yaw: (p.e * PI) / 2,
        ramp: true,
      },
    ];
  const along = (a: number, y0: number, w: number, h: number): MarePart =>
    p.e === 0
      ? { x: cx + a, y: y + y0, z: cz - U / 2, w, h, d: T, yaw: 0 }
      : { x: cx - U / 2, y: y + y0, z: cz + a, w, h, d: T, yaw: PI / 2 };
  const tall = U - T;
  if (p.kind === 'half') return [along(0, 0, U, 1.1)];
  if (p.kind === 'doorway')
    return [
      along(-1.05, 0, 0.9, tall),
      along(1.05, 0, 0.9, tall),
      along(0, 2.25, 1.2, tall - 2.25),
    ];
  if (p.kind === 'window')
    return [
      along(0, 0, U, 1.05),
      along(0, 2, U, tall - 2),
      along(-1.1, 1.05, 0.8, 0.95),
      along(1.1, 1.05, 0.8, 0.95),
    ];
  return [along(0, 0, U, tall)];
}

/** The door leaf inside a doorway; an open one swings against the inner side. */
export function mareDoorPart(p: MarePieceSpot, open: boolean): MarePart {
  const U = MARE_U;
  const y = p.l * U;
  const w = 1.2;
  const base =
    p.e === 0
      ? { x: p.i * U, z: p.j * U - U / 2 }
      : { x: p.i * U - U / 2, z: p.j * U };
  const closedYaw = p.e === 0 ? 0 : PI / 2;
  if (!open) return { ...base, y, w, h: 2.25, d: 0.1, yaw: closedYaw };
  return p.e === 0
    ? {
        x: base.x - w / 2,
        y,
        z: base.z + w / 2,
        w,
        h: 2.25,
        d: 0.1,
        yaw: PI / 2,
      }
    : { x: base.x + w / 2, y, z: base.z - w / 2, w, h: 2.25, d: 0.1, yaw: 0 };
}

export function marePartBox(id: string, f: MareFrame, part: MarePart): MareBox {
  const at = mareToWorld(f, part.x, part.z);
  const box = mareBox(
    id,
    at.x,
    f.y + part.y,
    at.z,
    part.w,
    part.h,
    part.d,
    f.yaw + part.yaw,
  );
  if (part.ramp) box.ramp = true;
  return box;
}

export function mareDeployBoxes(
  id: string,
  kind: MareDeployKind,
  x: number,
  y: number,
  z: number,
  yaw: number,
  open = false,
): MareBox[] {
  const def = MARE_DEPLOYS[kind];
  if (!def.solid) return [];
  if (kind !== 'gate')
    return [
      mareBox(
        id,
        x,
        y - (kind === 'palisade' ? 0.6 : 0),
        z,
        def.hx * 2,
        def.h,
        def.hz * 2,
        yaw,
      ),
    ];
  const c = cos(yaw);
  const s = sin(yaw);
  const post = (a: number, w: number) =>
    mareBox(id, x + a * c, y - 0.6, z - a * s, w, def.h, 0.44, yaw);
  return open ? [post(-1.6, 0.4), post(1.6, 0.4)] : [post(0, 3.6)];
}
