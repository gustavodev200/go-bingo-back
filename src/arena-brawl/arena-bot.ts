import {
  BRAWL,
  BRAWL_TILE,
  brawlLineClear,
  brawlSolid,
  brawlTileAt,
  brawlTileCenter,
  type BrawlGrid,
  type BrawlInput,
  type BrawlVec,
} from '../contracts';
import type { ArenaEngine, EnginePlayer } from './arena-engine';

/**
 * CPU do Arena Brawl. Enxerga só o que um jogador enxergaria (`visibleTo`) e devolve o mesmo tipo de
 * comando que o cliente manda, então não tem vantagem além de não cansar.
 */

export interface BotMemory {
  /** Próxima vez que escolhe para onde ir. */
  replanAt: number;
  path: number[];
  /** Quando pode atirar de novo: imita o tempo de reação. */
  shootAt: number;
  strafe: number;
}

export function newBotMemory(): BotMemory {
  return { replanAt: 0, path: [], shootAt: 0, strafe: 1 };
}

const IDLE: BrawlInput = {
  seq: 0,
  moveX: 0,
  moveZ: 0,
  aimX: 0,
  aimZ: 0,
  fire: false,
  super: false,
  autoAim: false,
};
const REPLAN = 0.4;
/** Mais longe que isto a CPU não reage: é o que caberia na tela de um celular. */
const SIGHT = 9;
/** Erro de mira máximo, em radianos. */
const AIM_ERROR = 0.16;

const dist = (a: BrawlVec, b: BrawlVec) => Math.hypot(a.x - b.x, a.z - b.z);
const nearest = <T extends BrawlVec>(
  from: BrawlVec,
  list: T[],
): T | undefined => [...list].sort((a, b) => dist(from, a) - dist(from, b))[0];

export function botThink(
  game: ArenaEngine,
  me: EnginePlayer,
  rand: () => number,
): BrawlInput {
  const foes = game.players.filter(
    (o) =>
      o.team !== me.team &&
      o.alive &&
      !o.leap &&
      dist(me, o) <= SIGHT &&
      game.visibleTo(me.team, o),
  );
  const foe = nearest(me, foes);
  const mem = me.memory;
  if (game.now >= mem.replanAt) {
    mem.replanAt = game.now + REPLAN + rand() * 0.2;
    if (rand() < 0.3) mem.strafe *= -1;
    mem.path = findPath(game.grid, me, destination(game, me, foe));
  }
  const input: BrawlInput = { ...IDLE, ...follow(game.grid, me) };

  if (game.ball?.holder === me.slot) {
    const goal = game.goalCenter(1 - me.team);
    const open = dist(me, goal) < 6.5 && brawlLineClear(game.grid, me, goal);
    // Chuta com o gol aberto; pressionado de perto, solta para um aliado.
    const pressed = foe !== undefined && dist(me, foe) < 2.5 && rand() < 0.05;
    return { ...input, fire: open || pressed, autoAim: true };
  }
  if (foe) {
    const d = dist(me, foe);
    const clear = brawlLineClear(game.grid, me, foe);
    if (clear && d < preferred(me) && !dangerous(game, me)) {
      // Perto o bastante: anda de lado em vez de ficar parado na mira.
      const dx = (foe.x - me.x) / Math.max(d, 0.01);
      const dz = (foe.z - me.z) / Math.max(d, 0.01);
      const back = d < preferred(me) * 0.6 && !isMelee(me) ? -0.7 : 0.1;
      input.moveX = -dz * mem.strafe * 0.8 + dx * back;
      input.moveZ = dx * mem.strafe * 0.8 + dz * back;
    }
    if (me.charge >= BRAWL.superMax && wantsSuper(game, me, d, clear))
      return { ...input, super: true, autoAim: true };
    if (
      clear &&
      d <= me.hero.attack.range * 0.92 &&
      me.ammo >= 1 &&
      game.now >= mem.shootAt
    ) {
      mem.shootAt = game.now + 0.45 + rand() * 0.6;
      const a =
        Math.atan2(foe.x - me.x, foe.z - me.z) + (rand() - 0.5) * 2 * AIM_ERROR;
      return { ...input, fire: true, aimX: Math.sin(a), aimZ: Math.cos(a) };
    }
    return d > 5 ? shootCrate(game, me, input) : input;
  }
  return shootCrate(game, me, input);
}

function shootCrate(
  game: ArenaEngine,
  me: EnginePlayer,
  input: BrawlInput,
): BrawlInput {
  const mem = me.memory;
  const crate = nearestCrate(game, me);
  if (
    crate &&
    me.ammo >= 2 &&
    game.now >= mem.shootAt &&
    dist(me, crate) <= me.hero.attack.range * 0.7 &&
    brawlLineClear(game.grid, me, crate, crate.tile)
  ) {
    mem.shootAt = game.now + 0.5;
    return {
      ...input,
      fire: true,
      aimX: (crate.x - me.x) / dist(me, crate),
      aimZ: (crate.z - me.z) / dist(me, crate),
    };
  }
  return input;
}

function isMelee(me: EnginePlayer): boolean {
  return me.hero.attack.type === 'cone';
}

/** Distância em que o herói gosta de lutar. */
function preferred(me: EnginePlayer): number {
  if (isMelee(me)) return 1.6;
  return me.hero.attack.type === 'spread' ? 3.5 : me.hero.attack.range * 0.65;
}

/** Fora do círculo ou quase. */
function dangerous(game: ArenaEngine, me: EnginePlayer): boolean {
  return (
    game.mode !== 'brawl_ball' &&
    Math.hypot(me.x, me.z) > game.stormRadius() - 1.5
  );
}

function wantsSuper(
  game: ArenaEngine,
  me: EnginePlayer,
  d: number,
  clear: boolean,
): boolean {
  const s = me.hero.super;
  switch (s.type) {
    case 'leap':
      return d > 1.5 && d <= s.range;
    case 'blast':
      return clear && d <= 4;
    case 'turret':
      return d <= s.range;
    case 'heal':
      return game.players.some(
        (o) =>
          o.team === me.team &&
          o.alive &&
          dist(me, o) <= s.radius &&
          o.hp < o.maxHp * 0.6,
      );
  }
}

function nearestCrate(game: ArenaEngine, me: EnginePlayer) {
  return nearest(
    me,
    [...game.crates.keys()].map((tile) => ({
      ...brawlTileCenter(game.grid, tile),
      tile,
    })),
  );
}

function destination(
  game: ArenaEngine,
  me: EnginePlayer,
  foe: EnginePlayer | undefined,
): BrawlVec {
  const center = { x: 0, z: 0 };
  if (dangerous(game, me)) return center;
  if (game.ball) return ballDestination(game, me, foe);
  const solo = game.mode === 'solo_showdown';
  if (foe && me.hp < me.maxHp * (solo ? 0.5 : 0.35))
    return cover(game, me, foe) ?? center;
  if (solo) {
    const safe = (p: BrawlVec) =>
      Math.hypot(p.x, p.z) < game.stormRadius() - 1.5;
    const cube = nearest(me, game.cubes.filter(safe));
    if (cube && (!foe || dist(me, cube) < dist(me, foe))) return cube;
    // Enquanto há caixa por perto, só briga com quem chega junto.
    if (!foe || dist(me, foe) > 4) {
      const crate = nearestCrate(game, me);
      if (crate && safe(crate)) return crate;
    }
  }
  if (foe) return foe;
  // Solo sem alvo: ronda perto de onde está até a nuvem empurrar para o meio.
  return solo ? { x: me.x * 0.8, z: me.z * 0.8 } : center;
}

function ballDestination(
  game: ArenaEngine,
  me: EnginePlayer,
  foe: EnginePlayer | undefined,
): BrawlVec {
  const ball = game.ball!;
  const attackGoal = game.goalCenter(1 - me.team);
  if (ball.holder === me.slot) return attackGoal;
  const holder = ball.holder === null ? undefined : game.player(ball.holder);
  if (holder?.team === me.team)
    // Abre à frente de quem leva a bola para receber o passe.
    return {
      x: holder.x > 0 ? -3.5 : 3.5,
      z: holder.z + Math.sign(attackGoal.z) * 4,
    };
  const mates = game.players.filter((p) => p.team === me.team && p.alive);
  const own = game.goalCenter(me.team);
  // Bola do inimigo: quem está mais perto do próprio gol fecha o caminho, o resto persegue.
  const guard = holder ? nearest(own, mates) : undefined;
  if (guard !== me && (holder || nearest(ball, mates) === me)) return ball;
  if (!holder && foe && dist(me, foe) < 7) return foe;
  const back = guard === me ? 0.75 : 0.5;
  return {
    x: ball.x * (1 - back),
    z: ball.z * (1 - back) + own.z * back,
  };
}

/** Arbusto mais perto que fique mais longe do inimigo do que de mim. */
function cover(
  game: ArenaEngine,
  me: EnginePlayer,
  foe: BrawlVec,
): BrawlVec | undefined {
  const bushes = game.grid.cells.flatMap((c, i) =>
    c === BRAWL_TILE.BUSH ? [brawlTileCenter(game.grid, i)] : [],
  );
  return nearest(
    me,
    bushes.filter(
      (b) =>
        dist(b, foe) > dist(b, me) + 1 &&
        dist(b, me) > 0.5 &&
        Math.hypot(b.x, b.z) < game.stormRadius() - 2,
    ),
  );
}

/** Direção para o próximo bloco do caminho; descarta os que já ficaram para trás. */
function follow(
  grid: BrawlGrid,
  me: EnginePlayer,
): { moveX: number; moveZ: number } {
  const path = me.memory.path;
  while (path.length && dist(me, brawlTileCenter(grid, path[0])) < 0.35)
    path.shift();
  if (!path.length) return { moveX: 0, moveZ: 0 };
  const next = brawlTileCenter(grid, path[0]);
  const d = dist(me, next);
  return { moveX: (next.x - me.x) / d, moveZ: (next.z - me.z) / d };
}

/**
 * Caminho mais curto em blocos (busca em largura, 4 direções). Os mapas têm menos de 750 blocos,
 * então custa pouco. Destino dentro de parede = chega ao lado dele.
 */
export function findPath(
  grid: BrawlGrid,
  from: BrawlVec,
  to: BrawlVec,
): number[] {
  const start = brawlTileAt(grid, from.x, from.z);
  const limit = (v: number, half: number) =>
    Math.max(-half + 0.5, Math.min(half - 0.5, v));
  const goal = brawlTileAt(
    grid,
    limit(to.x, grid.width / 2),
    limit(to.z, grid.height / 2),
  );
  if (start < 0 || start === goal) return [];
  const prev = new Int32Array(grid.cells.length).fill(-1);
  prev[start] = start;
  const queue = [start];
  let best = start;
  let bestD = Infinity;
  const target = brawlTileCenter(grid, goal);
  for (let i = 0; i < queue.length; i++) {
    const tile = queue[i];
    const d = dist(brawlTileCenter(grid, tile), target);
    if (d < bestD) {
      bestD = d;
      best = tile;
    }
    if (tile === goal) break;
    for (const next of [
      tile - 1,
      tile + 1,
      tile - grid.width,
      tile + grid.width,
    ])
      if (
        next >= 0 &&
        next < prev.length &&
        prev[next] === -1 &&
        !brawlSolid(grid, next)
      ) {
        prev[next] = tile;
        queue.push(next);
      }
  }
  const path: number[] = [];
  for (let t = best; t !== start; t = prev[t]) path.unshift(t);
  return path;
}
