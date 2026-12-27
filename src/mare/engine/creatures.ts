import {
  MARE_CREATURES,
  MARE_HALF,
  mareCollide,
  mareGround,
  mareRaycast,
  mareSunlight,
  type MareCreatureKind,
  type MareMap,
  type MareSpace,
} from '../../contracts';

export interface Creature {
  id: number;
  kind: MareCreatureKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  /** 0 idle, 1 walk, 2 run, 3 attack. */
  state: 0 | 1 | 2 | 3;
  home: { x: number; z: number };
  goal: { x: number; z: number } | null;
  /** Player it is after. */
  target: number | null;
  /** World ms. */
  thinkAt: number;
  attackAt: number;
  scaredUntil: number;
  /** Turning around an obstacle: radians added to the heading until a time. */
  detour: number;
  detourUntil: number;
  /** Index of the guard post, for sentinels. */
  post: number | null;
  trail: { t: number; x: number; y: number; z: number }[];
}

/** What a creature can see of a player. */
export interface Prey {
  pid: number;
  x: number;
  y: number;
  z: number;
  crouch: boolean;
}

export interface CreatureHost {
  space: MareSpace;
  now: number;
  clock: number;
  random(): number;
  prey: readonly Prey[];
  bite(c: Creature, pid: number, damage: number): void;
  shoot(c: Creature, prey: Prey, hit: boolean): void;
}

const ACTIVE_RANGE = 95;
const HERD: Record<Exclude<MareCreatureKind, 'sentinela'>, number> = {
  galinha: 16,
  veado: 16,
  javali: 14,
  lobo: 10,
  onca: 5,
};
export const WILD_KINDS = Object.keys(HERD) as (keyof typeof HERD)[];

export function newCreature(
  id: number,
  kind: MareCreatureKind,
  at: { x: number; z: number },
  map: MareMap,
  post: number | null = null,
): Creature {
  return {
    id,
    kind,
    x: at.x,
    y: map.height(at.x, at.z),
    z: at.z,
    yaw: 0,
    hp: MARE_CREATURES[kind].hp,
    state: 0,
    home: { x: at.x, z: at.z },
    goal: null,
    target: null,
    thinkAt: 0,
    attackAt: 0,
    scaredUntil: 0,
    detour: 0,
    detourUntil: 0,
    post,
    trail: [],
  };
}

/** Which kind is missing, if any. */
export function missingKind(
  alive: Iterable<Creature>,
): keyof typeof HERD | null {
  const count = new Map<string, number>();
  for (const c of alive) count.set(c.kind, (count.get(c.kind) ?? 0) + 1);
  return WILD_KINDS.find((k) => (count.get(k) ?? 0) < HERD[k]) ?? null;
}

/** A dry wild spot that suits the kind, away from people and places. */
export function wildSpot(
  kind: MareCreatureKind,
  map: MareMap,
  random: () => number,
  avoid: readonly { x: number; z: number }[],
): { x: number; z: number } | null {
  for (let i = 0; i < 25; i++) {
    const x = (random() * 2 - 1) * MARE_HALF * 0.8;
    const z = (random() * 2 - 1) * MARE_HALF * 0.8;
    if (map.height(x, z) < map.water(x, z) + 1.2 || map.placeAt(x, z, 25))
      continue;
    const biome = map.biome(x, z);
    if (biome === 'praia' && kind !== 'galinha') continue;
    if (kind === 'onca' && biome !== 'mata' && biome !== 'serra') continue;
    if (avoid.some((p) => Math.hypot(p.x - x, p.z - z) < 60)) continue;
    return { x, z };
  }
  return null;
}

function sees(host: CreatureHost, c: Creature, p: Prey): boolean {
  const o = { x: c.x, y: c.y + 1.7, z: c.z };
  const dx = p.x - o.x;
  const dy = p.y + (p.crouch ? 0.8 : 1.4) - o.y;
  const dz = p.z - o.z;
  const dist = Math.hypot(dx, dy, dz) || 1;
  const hit = mareRaycast(
    host.space,
    o,
    { x: dx / dist, y: dy / dist, z: dz / dist },
    dist,
  );
  return !hit || hit.dist > dist - 0.5;
}

function walk(
  host: CreatureHost,
  c: Creature,
  tx: number,
  tz: number,
  speed: number,
  dt: number,
): void {
  const { map } = host.space;
  let yaw = Math.atan2(-(tx - c.x), -(tz - c.z));
  if (host.now < c.detourUntil) yaw += c.detour;
  c.yaw = yaw;
  const px = c.x;
  const pz = c.z;
  const def = MARE_CREATURES[c.kind];
  c.x -= Math.sin(yaw) * speed * dt;
  c.z -= Math.cos(yaw) * speed * dt;
  const h = map.height(c.x, c.z);
  const wet = h < map.water(c.x, c.z) - 0.3;
  const steep = Math.abs(h - map.height(px, pz)) > 1.6 * speed * dt + 0.05;
  if (wet || steep || (c.kind !== 'sentinela' && map.placeAt(c.x, c.z, 2))) {
    c.x = px;
    c.z = pz;
  } else mareCollide(host.space, c, def.r, def.h);
  c.y = mareGround(host.space, c.x, c.z, c.y);
  if (
    Math.hypot(c.x - px, c.z - pz) < speed * dt * 0.3 &&
    host.now >= c.detourUntil
  ) {
    c.detour = (host.random() < 0.5 ? -1 : 1) * (0.9 + host.random() * 0.9);
    c.detourUntil = host.now + 700 + host.random() * 700;
  }
}

/** Advances one creature. Far from everybody it just sleeps, which keeps big islands cheap. */
export function stepCreature(
  host: CreatureHost,
  c: Creature,
  dt: number,
): void {
  let near: Prey | null = null;
  let dist = Infinity;
  for (const p of host.prey) {
    const d = Math.hypot(p.x - c.x, p.z - c.z);
    if (d < dist) {
      dist = d;
      near = p;
    }
  }
  if (!near || dist > ACTIVE_RANGE) {
    c.state = 0;
    c.target = null;
    return;
  }
  c.trail.push({ t: host.now, x: c.x, y: c.y, z: c.z });
  while (c.trail[0].t < host.now - 600) c.trail.shift();

  const def = MARE_CREATURES[c.kind];
  const sentinel = c.kind === 'sentinela';
  const night = mareSunlight(host.clock) < 0.3;
  const away = Math.hypot(c.x - c.home.x, c.z - c.home.z);

  if (host.now >= c.thinkAt) {
    c.thinkAt = host.now + 350 + host.random() * 250;
    const sight =
      (sentinel ? 30 : def.hostile ? (night ? 24 : 16) : 9) *
      (near.crouch ? 0.5 : 1);
    if (def.hostile) {
      if (
        c.target === null &&
        dist < sight &&
        Math.abs(near.y - c.y) < 12 &&
        (!sentinel || sees(host, c, near))
      )
        c.target = near.pid;
    } else if (dist < sight && c.target === null)
      c.scaredUntil = Math.max(c.scaredUntil, host.now + 2500);
    if (away > (sentinel ? 26 : 70)) c.target = null;
  }

  const prey =
    c.target === null ? undefined : host.prey.find((p) => p.pid === c.target);
  if (
    c.target !== null &&
    (!prey || Math.hypot(prey.x - c.x, prey.z - c.z) > 48)
  )
    c.target = null;

  if (prey && c.target !== null) {
    const d = Math.hypot(prey.x - c.x, prey.z - c.z);
    c.yaw = Math.atan2(-(prey.x - c.x), -(prey.z - c.z));
    if (sentinel) {
      const visible = sees(host, c, prey);
      if (visible && d < 32 && host.now >= c.attackAt) {
        c.attackAt = host.now + 1000 + host.random() * 500;
        host.shoot(c, prey, host.random() < 0.62 - d / 75);
      }
      c.state = host.now < c.attackAt - 700 ? 3 : 0;
      if (d > 14 || !visible) {
        walk(host, c, prey.x, prey.z, def.speed, dt);
        c.state = 1;
      }
      return;
    }
    if (d < def.r + 1.3 && Math.abs(prey.y - c.y) < 2) {
      c.state = 3;
      if (host.now >= c.attackAt) {
        c.attackAt = host.now + 1200;
        host.bite(c, prey.pid, def.damage);
      }
      return;
    }
    walk(host, c, prey.x, prey.z, def.speed, dt);
    c.state = 2;
    return;
  }

  if (host.now < c.scaredUntil) {
    walk(host, c, c.x * 2 - near.x, c.z * 2 - near.z, def.speed, dt);
    c.state = 2;
    return;
  }

  if (c.goal) {
    walk(host, c, c.goal.x, c.goal.z, def.speed * 0.3, dt);
    c.state = 1;
    if (
      Math.hypot(c.goal.x - c.x, c.goal.z - c.z) < 1.5 ||
      host.random() < 0.002
    )
      c.goal = null;
    return;
  }
  c.state = 0;
  if (host.random() < 0.012) {
    const a = host.random() * Math.PI * 2;
    const r = sentinel ? 9 : 22;
    c.goal = {
      x: c.home.x + Math.cos(a) * r * host.random(),
      z: c.home.z + Math.sin(a) * r * host.random(),
    };
  }
}
