import {
  MARE_CABINET_RADIUS,
  MARE_DEPLOYS,
  MARE_TIERS,
  MARE_U,
  MARE_UPKEEP_PER_DAY,
  mareDeployBoxes,
  mareDoorPart,
  marePartBox,
  marePieceCost,
  marePieceParts,
  mareSpotKey,
  mareToWorld,
  type MareBox,
  type MareDeployState,
  type MareFrame,
  type MarePieceSpot,
  type MarePieceState,
  type MareSlots,
  type MareSpace,
} from '../../contracts';
import { countItem, takeItem } from './inventory';

export interface Piece extends MarePieceState {
  /** Who placed it. */
  o: number;
}
export interface Deploy extends MareDeployState {
  slots: MareSlots;
  /** Cabinet: players allowed to build. */
  allowed: number[];
  /** Bed: world time it works again. */
  readyAt: number;
}
export interface Base {
  frame: MareFrame;
  /** By mareSpotKey. */
  pieces: Map<string, Piece>;
}

/** Below this a piece cannot stand. */
const MIN_SUPPORT = 0.15;
const SIDES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

const spot = (p: Piece): MarePieceSpot => ({
  kind: p.k,
  i: p.i,
  j: p.j,
  l: p.l,
  e: p.e,
});

/** The four wall edges around a cell: [i, j, e]. */
const edges = (i: number, j: number) =>
  [
    [i, j, 0],
    [i, j + 1, 0],
    [i, j, 1],
    [i + 1, j, 1],
  ] as const;

function supportOf(
  p: MarePieceSpot,
  kindAt: (key: string) => string | undefined,
  value: (key: string) => number,
): number {
  const f = (i: number, j: number, l: number) => {
    const key = `f${i},${j},${l}`;
    return kindAt(key) === 'ramp' ? 0 : value(key);
  };
  const w = (i: number, j: number, l: number, e: number) => {
    const key = `w${i},${j},${l},${e}`;
    return kindAt(key) === 'half' ? 0 : value(key);
  };
  const { i, j, l, e } = p;
  switch (p.kind) {
    case 'foundation':
      return 1;
    case 'ramp':
      return Math.max(...SIDES.map(([a, b]) => f(i + a, j + b, 0)));
    case 'stairs':
      return f(i, j, l) * 0.95;
    case 'floor':
      return Math.max(
        ...edges(i, j).map(([a, b, c]) => w(a, b, l - 1, c) * 0.9),
        ...SIDES.map(([a, b]) => f(i + a, j + b, l) * 0.6),
      );
    default: {
      const other = e === 0 ? f(i, j - 1, l) : f(i - 1, j, l);
      const deck = Math.max(f(i, j, l), other) * 0.95;
      return Math.max(deck, l > 0 ? w(i, j, l - 1, e) * 0.9 : 0);
    }
  }
}

function overlaps(a: MareBox, b: MareBox): boolean {
  const slack = 0.06;
  if (a.y0 + slack >= b.y1 || b.y0 + slack >= a.y1) return false;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const extent = (o: MareBox, ax: number, az: number) =>
    o.r ??
    o.hx * Math.abs(o.c * ax - o.s * az) + o.hz * Math.abs(o.s * ax + o.c * az);
  for (const [ax, az] of [
    [a.c, -a.s],
    [a.s, a.c],
    [b.c, -b.s],
    [b.s, b.c],
  ])
    if (
      Math.abs(dx * ax + dz * az) + slack >=
      extent(a, ax, az) + extent(b, ax, az)
    )
      return false;
  return true;
}

/** Everything players built. Keeps the collision grid in step with it. */
export class Bases {
  readonly bases = new Map<number, Base>();
  readonly pieces = new Map<number, Piece>();
  readonly deploys = new Map<number, Deploy>();

  constructor(private readonly space: MareSpace) {}

  // --- Storage --------------------------------------------------------------

  addFrame(frame: MareFrame): Base {
    const base = { frame, pieces: new Map<string, Piece>() };
    this.bases.set(frame.id, base);
    return base;
  }

  addPiece(p: Piece): void {
    const base = this.bases.get(p.f);
    if (!base) return;
    base.pieces.set(mareSpotKey(spot(p)), p);
    this.pieces.set(p.id, p);
    for (const part of marePieceParts(spot(p)))
      this.space.grid.add(marePartBox(`s${p.id}`, base.frame, part));
    this.refreshDoor(p);
  }

  refreshDoor(p: Piece): void {
    const base = this.bases.get(p.f);
    this.space.grid.remove(`d${p.id}`);
    if (base && p.door)
      this.space.grid.add(
        marePartBox(`d${p.id}`, base.frame, mareDoorPart(spot(p), !!p.door[2])),
      );
  }

  addDeploy(d: Deploy): void {
    this.deploys.set(d.id, d);
    this.refreshDeploy(d);
  }

  refreshDeploy(d: Deploy): void {
    this.space.grid.remove(`x${d.id}`);
    for (const box of mareDeployBoxes(
      `x${d.id}`,
      d.k,
      d.x,
      d.y,
      d.z,
      d.yaw,
      d.k === 'gate' && !!d.on,
    ))
      this.space.grid.add(box);
  }

  removeDeploy(id: number): void {
    this.deploys.delete(id);
    this.space.grid.remove(`x${id}`);
  }

  /** Removes a piece and everything that no longer stands without it. */
  removePiece(id: number): Piece[] {
    const first = this.pieces.get(id);
    if (!first) return [];
    const base = this.bases.get(first.f)!;
    const gone = [first];
    this.unlink(base, first);
    const support = this.support(base);
    for (const [key, p] of [...base.pieces])
      if ((support.get(key) ?? 0) < MIN_SUPPORT) {
        gone.push(p);
        this.unlink(base, p);
      }
    if (base.pieces.size === 0) this.bases.delete(first.f);
    return gone;
  }

  private unlink(base: Base, p: Piece): void {
    base.pieces.delete(mareSpotKey(spot(p)));
    this.pieces.delete(p.id);
    this.space.grid.remove(`s${p.id}`);
    this.space.grid.remove(`d${p.id}`);
  }

  // --- Structure ------------------------------------------------------------

  /** How well held each piece is, 0..1, spreading out from the foundations. */
  support(base: Base): Map<string, number> {
    const value = new Map<string, number>();
    const kindAt = (key: string) => base.pieces.get(key)?.k;
    const get = (key: string) => value.get(key) ?? 0;
    for (let changed = true; changed;) {
      changed = false;
      for (const [key, p] of base.pieces) {
        const v = supportOf(spot(p), kindAt, get);
        if (v > get(key) + 1e-6) {
          value.set(key, v);
          changed = true;
        }
      }
    }
    return value;
  }

  /** Why a piece cannot go there, or null. `base` null = first foundation of a new base. */
  refuse(base: Base | null, frame: MareFrame, p: MarePieceSpot): string | null {
    const { map, grid } = this.space;
    const at = mareToWorld(frame, p.i * MARE_U, p.j * MARE_U);
    if (map.placeAt(at.x, at.z, 25))
      return 'Área protegida: construa mais longe';
    if (!base && p.kind !== 'foundation') return 'Comece por uma fundação';
    if (p.kind === 'floor' ? p.l < 1 : false)
      return 'O piso de baixo é a fundação';
    if ((p.kind === 'foundation' || p.kind === 'ramp') && p.l !== 0)
      return 'Só no chão';
    if (base) {
      if (base.pieces.has(mareSpotKey(p))) return 'Já existe uma peça aí';
      if (p.kind === 'foundation') {
        if (
          !SIDES.some(
            ([a, b]) =>
              base.pieces.get(`f${p.i + a},${p.j + b},0`)?.k === 'foundation',
          )
        )
          return 'Encoste em outra fundação';
      } else {
        const support = this.support(base);
        const v = supportOf(
          p,
          (key) => base.pieces.get(key)?.k,
          (key) => support.get(key) ?? 0,
        );
        if (v < MIN_SUPPORT) return 'Falta apoio para essa peça';
      }
    }
    if (p.kind === 'foundation') {
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
        [0, 0],
      ]) {
        const c = mareToWorld(
          frame,
          (p.i + a / 2) * MARE_U,
          (p.j + b / 2) * MARE_U,
        );
        const h = map.height(c.x, c.z);
        if (h < map.water(c.x, c.z) - 0.4) return 'Fundo demais';
        if (h > frame.y + 0.1) return 'O terreno sobe demais aí';
        if (h < frame.y - 2.5) return 'O terreno desce demais aí';
      }
    }
    const own = new Set<string>();
    if (base)
      for (const q of base.pieces.values()) {
        own.add(`s${q.id}`);
        own.add(`d${q.id}`);
      }
    for (const part of marePieceParts(p)) {
      const box = marePartBox('new', frame, part);
      for (const [a, b] of [
        [0, 0],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ])
        for (const other of grid.near(box.x + a * 1.5, box.z + b * 1.5))
          if (!own.has(other.id) && overlaps(box, other))
            return 'Tem algo no caminho';
    }
    return null;
  }

  /** Is there room for a deployable? */
  refuseDeploy(boxes: MareBox[]): string | null {
    for (const box of boxes)
      for (const other of this.space.grid.near(box.x, box.z)) {
        const lifted = { ...box, y0: box.y0 + 0.1 };
        if (!other.ramp && overlaps(lifted, other))
          return 'Tem algo no caminho';
      }
    return null;
  }

  // --- Territory ------------------------------------------------------------

  cabinetsNear(x: number, z: number): Deploy[] {
    const found: Deploy[] = [];
    for (const d of this.deploys.values())
      if (
        d.k === 'cabinet' &&
        Math.hypot(d.x - x, d.z - z) < MARE_CABINET_RADIUS
      )
        found.push(d);
    return found;
  }

  pieceAt(p: Piece): { x: number; y: number; z: number } {
    const { frame } = this.bases.get(p.f)!;
    const at = mareToWorld(frame, p.i * MARE_U, p.j * MARE_U);
    return { ...at, y: frame.y + p.l * MARE_U };
  }

  /** Hourly upkeep of everything one cabinet protects. */
  upkeepCost(cabinet: Deploy): Record<string, number> {
    const cost: Record<string, number> = {};
    for (const p of this.pieces.values()) {
      const at = this.pieceAt(p);
      if (Math.hypot(at.x - cabinet.x, at.z - cabinet.z) >= MARE_CABINET_RADIUS)
        continue;
      const { item } = MARE_TIERS[p.tier];
      cost[item] =
        (cost[item] ?? 0) +
        (marePieceCost(p.k, p.tier) * MARE_UPKEEP_PER_DAY) / 24;
    }
    for (const item of Object.keys(cost)) cost[item] = Math.ceil(cost[item]);
    return cost;
  }

  upkeepHours(cabinet: Deploy, cost = this.upkeepCost(cabinet)): number {
    const hours = Object.entries(cost).map(([item, n]) =>
      Math.floor(countItem(cabinet.slots, item) / n),
    );
    return hours.length ? Math.min(...hours) : 0;
  }

  /** One real hour: cabinets pay; what nobody pays for wears out. Returns pieces to destroy and to update. */
  hour(): { dead: number[]; worn: Piece[] } {
    const paid = new Set<number>();
    for (const c of this.deploys.values()) {
      if (c.k !== 'cabinet') continue;
      for (const [item, n] of Object.entries(this.upkeepCost(c))) {
        if (!takeItem(c.slots, item, n)) continue;
        for (const p of this.pieces.values()) {
          if (MARE_TIERS[p.tier].item !== item) continue;
          const at = this.pieceAt(p);
          if (Math.hypot(at.x - c.x, at.z - c.z) < MARE_CABINET_RADIUS)
            paid.add(p.id);
        }
      }
    }
    const dead: number[] = [];
    const worn: Piece[] = [];
    for (const p of this.pieces.values()) {
      if (paid.has(p.id)) continue;
      p.hp -= MARE_TIERS[p.tier].hp * 0.05;
      if (p.hp <= 0) dead.push(p.id);
      else worn.push(p);
    }
    return { dead, worn };
  }

  /** Deployables near a spot that lost the floor under them. */
  floating(x: number, z: number): Deploy[] {
    return [...this.deploys.values()].filter((d) => {
      if (Math.hypot(d.x - x, d.z - z) > 40) return false;
      if (d.y < this.space.map.height(d.x, d.z) + 0.1) return false;
      return !this.space.grid.near(d.x, d.z).some((b) => {
        if (b.id === `x${d.id}` || b.id[0] === 'x' || b.ramp) return false;
        if (Math.abs(b.y1 - d.y) > 0.3) return false;
        const dx = d.x - b.x;
        const dz = d.z - b.z;
        return (
          Math.abs(dx * b.c - dz * b.s) <= b.hx + 0.1 &&
          Math.abs(dx * b.s + dz * b.c) <= b.hz + 0.1
        );
      });
    });
  }
}

export function newDeploy(
  id: number,
  k: Deploy['k'],
  at: { x: number; y: number; z: number },
  yaw: number,
  owner: number,
): Deploy {
  const def = MARE_DEPLOYS[k];
  const d: Deploy = {
    id,
    k,
    ...at,
    yaw,
    hp: def.hp,
    o: owner,
    slots: Array<null>(def.slots).fill(null),
    allowed: k === 'cabinet' ? [owner] : [],
    readyAt: 0,
  };
  if (k === 'campfire' || k === 'furnace' || k === 'gate') d.on = 0;
  if (k === 'planter' || k === 'rain') d.water = 0;
  return d;
}
