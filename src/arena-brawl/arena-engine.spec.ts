import {
  BRAWL,
  BRAWL_DT,
  BRAWL_HERO_IDS,
  BRAWL_HEROES,
  BRAWL_MAP_IDS,
  BRAWL_MAPS,
  brawlGrid,
  brawlMapsFor,
  brawlSolid,
  brawlTileAt,
  type BrawlEvent,
  type BrawlHeroId,
  type BrawlInput,
  type BrawlMapData,
  type BrawlMode,
} from '../contracts';
import { findPath } from './arena-bot';
import { ArenaEngine } from './arena-engine';

/** Campo aberto de 21x21 com o que o teste precisar no meio. Linha 10 = z 0. */
function field(
  mode: BrawlMode,
  edit: (rows: string[][]) => void = () => undefined,
): BrawlMapData {
  const rows = Array.from({ length: 21 }, (_, r) =>
    Array.from({ length: 21 }, (_, c) =>
      r === 0 || c === 0 || r === 20 || c === 20 ? '#' : '.',
    ),
  );
  edit(rows);
  const at = (x: number, z: number) => ({ x, z });
  return {
    id: 'campinho',
    name: 'Teste',
    mode,
    width: 21,
    height: 21,
    rows: rows.map((r) => r.join('')),
    spawns: [at(0, 6), at(-3, 6), at(3, 6), at(0, -6), at(3, -6), at(-3, -6)],
  };
}
/** Bloco em coordenadas do mundo (centro inteiro no mapa 21x21). */
const put = (rows: string[][], x: number, z: number, ch: string) => {
  rows[z + 10][x + 10] = ch;
};

function engine(
  mode: BrawlMode,
  heroes: BrawlHeroId[],
  map = field(mode),
  rand = () => 0.5,
) {
  const teamSize = mode === 'solo_showdown' ? 1 : 2;
  const e = new ArenaEngine({
    mode,
    teamSize,
    map,
    players: heroes.map((heroId, slot) => ({ slot, heroId, bot: false })),
    rand,
  });
  for (let i = 0; i <= BRAWL.countdown / BRAWL_DT; i++) e.step();
  expect(e.phase).toBe('playing');
  return e;
}

let seq = 0;
const cmd = (over: Partial<BrawlInput> = {}): BrawlInput => ({
  seq: ++seq,
  moveX: 0,
  moveZ: 0,
  aimX: 0,
  aimZ: 0,
  fire: false,
  super: false,
  autoAim: false,
  ...over,
});

/** Roda `seconds`, repetindo o comando a cada tick, e devolve os eventos. */
function run(
  e: ArenaEngine,
  seconds: number,
  slot = 0,
  over?: Partial<BrawlInput>,
): BrawlEvent[] {
  const out: BrawlEvent[] = [];
  for (let i = 0; i < Math.round(seconds / BRAWL_DT); i++) {
    if (over) e.pushInput(slot, cmd(over));
    e.step();
    out.push(...e.eventsFor(slot));
  }
  return out;
}

const place = (e: ArenaEngine, slot: number, x: number, z: number) =>
  Object.assign(e.player(slot)!, { x, z });
const down = (e: ArenaEngine, slot: number, by = 0) => {
  const p = e.player(slot)!;
  p.hp = 1;
  const killer = e.player(by)!;
  place(e, by, p.x, p.z + 1);
  killer.ammo = 3;
  killer.nextAttackAt = 0;
  e.pushInput(by, cmd({ fire: true, aimZ: -1 }));
  for (let i = 0; i < 4 && p.alive; i++) e.step();
  expect(p.alive).toBe(false);
};

describe('maps', () => {
  it.each(BRAWL_MAP_IDS)('%s is closed, fair and connected', (id) => {
    const map = BRAWL_MAPS[id];
    const grid = brawlGrid(map.rows);
    expect(map.rows.every((r) => r.length === map.width)).toBe(true);
    expect(map.spawns).toHaveLength(6);
    // Girar 180° dá o mesmo mapa (com os gols trocados).
    const turned = [...map.rows].reverse().map((r) =>
      [...r]
        .reverse()
        .map((c) => ({ g: 'h', h: 'g' })[c] ?? c)
        .join(''),
    );
    expect(turned).toEqual(map.rows);
    const edge = [
      map.rows[0],
      map.rows[map.height - 1],
      map.rows.map((r) => r[0] + r[map.width - 1]).join(''),
    ].join('');
    expect(edge).toMatch(/^[#gh]+$/);
    for (const s of map.spawns) {
      expect(brawlSolid(grid, brawlTileAt(grid, s.x, s.z))).toBe(false);
      const path = findPath(grid, s, { x: 0, z: 0 });
      expect(path[path.length - 1]).toBe(brawlTileAt(grid, 0, 0));
    }
  });

  it('has two maps for every mode', () => {
    for (const mode of ['solo_showdown', 'knockout', 'brawl_ball'] as const)
      expect(brawlMapsFor(mode)).toHaveLength(2);
  });
});

describe('movement', () => {
  it('stops at a wall and slides along it', () => {
    const e = engine(
      'knockout',
      ['blaster', 'bard', 'spark'],
      field('knockout', (r) => {
        for (let x = -9; x <= 9; x++) put(r, x, 3, '#');
      }),
    );
    run(e, 3, 0, { moveZ: -1 });
    expect(e.player(0)!.z).toBeCloseTo(3.5 + BRAWL.playerRadius, 5);
    const x = e.player(0)!.x;
    run(e, 0.5, 0, { moveX: 1, moveZ: -1 });
    expect(e.player(0)!.x).toBeGreaterThan(x + 0.5);
    expect(e.player(0)!.z).toBeCloseTo(3.5 + BRAWL.playerRadius, 5);
  });

  it('never lets a flood of inputs, a diagonal or a long dt move anyone faster', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    const from = { x: e.player(0)!.x, z: e.player(0)!.z };
    for (let i = 0; i < 10; i++) {
      for (let k = 0; k < 5; k++) e.pushInput(0, cmd({ moveX: 1, moveZ: -1 }));
      e.step(5);
    }
    const p = e.player(0)!;
    // dt é cortado em 0,1 s
    expect(Math.hypot(p.x - from.x, p.z - from.z)).toBeLessThanOrEqual(
      BRAWL_HEROES.blaster.speed * 1 + 1e-6,
    );
  });

  it('acknowledges inputs, ignores old ones and keeps a shot squeezed out of the queue', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    e.pushInput(0, cmd());
    e.pushInput(0, cmd());
    const last = seq;
    e.pushInput(0, { ...cmd(), seq: 1 });
    e.step();
    expect(e.player(0)!.ammo).toBeCloseTo(2, 1);
    e.step();
    expect(e.snapshotFor(0).lastProcessedSeq).toBe(last);
  });

  it('stops whoever goes silent', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    run(e, 0.2, 0, { moveX: 1 });
    run(e, 0.5);
    const x = e.player(0)!.x;
    run(e, 0.5);
    expect(e.player(0)!.x).toBe(x);
  });
});

describe('combat', () => {
  it('spends ammo, respects the cooldown and reloads over time', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    place(e, 2, 0, 3);
    const events = run(e, 1.3, 0, { fire: true, aimZ: -1 });
    expect(events.filter((x) => x.type === 'attack')).toHaveLength(3);
    const target = e.player(2)!;
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(e.player(0)!.stats.damage).toBeCloseTo(target.maxHp - target.hp, 5);
    expect(e.player(0)!.charge).toBeGreaterThan(0);
    const low = e.player(0)!.ammo;
    expect(low).toBeLessThan(1);
    run(e, BRAWL_HEROES.blaster.reload);
    expect(e.player(0)!.ammo).toBeCloseTo(low + 1, 1);
  });

  it('blocks shots with walls and never hurts teammates', () => {
    const e = engine(
      'knockout',
      ['spark', 'bard', 'blaster'],
      field('knockout', (r) => put(r, 0, 4, '#')),
    );
    place(e, 2, 0, 2);
    run(e, 1, 0, { fire: true, aimZ: -1 });
    expect(e.player(2)!.hp).toBe(e.player(2)!.maxHp);
    place(e, 0, -4, 6);
    place(e, 1, -4, 4);
    run(e, 1, 0, { fire: true, aimZ: -1 });
    expect(e.player(1)!.hp).toBe(e.player(1)!.maxHp);
  });

  it('auto-aims at the nearest visible enemy in range', () => {
    const e = engine('knockout', ['spark', 'bard', 'blaster', 'titan']);
    place(e, 2, 4, 6);
    place(e, 3, 0, -8);
    run(e, 0.6, 0, { fire: true, autoAim: true });
    expect(e.player(2)!.hp).toBeLessThan(e.player(2)!.maxHp);
    expect(e.player(3)!.hp).toBe(e.player(3)!.maxHp);
  });

  it('bounces the spark shot to a second enemy', () => {
    const e = engine('knockout', ['spark', 'bard', 'blaster', 'titan']);
    place(e, 2, 0, 2);
    place(e, 3, 3, 2);
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    run(e, 1);
    const hit = BRAWL_HEROES.spark.attack.damage;
    expect(e.player(2)!.stats.deaths).toBe(0);
    expect(e.player(0)!.stats.damage).toBeCloseTo(hit * 1.8, 5);
  });

  it('pierces with the wave and hits each enemy once', () => {
    const e = engine('knockout', ['bard', 'spark', 'blaster', 'titan']);
    place(e, 2, 0, 3.5);
    place(e, 3, 0, 1.5);
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    run(e, 1);
    expect(e.player(0)!.stats.damage).toBeCloseTo(
      BRAWL_HEROES.bard.attack.damage * 2,
      5,
    );
  });

  it('heals passively only after three quiet seconds', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    place(e, 2, 0, 3);
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    run(e, 0.5);
    const hurt = e.player(2)!.hp;
    run(e, 2);
    expect(e.player(2)!.hp).toBe(hurt);
    run(e, 2);
    expect(e.player(2)!.hp).toBeGreaterThan(hurt);
  });
});

describe('supers', () => {
  const charged = (heroes: BrawlHeroId[], map?: BrawlMapData) => {
    const e = engine('knockout', heroes, map);
    e.player(0)!.charge = BRAWL.superMax;
    return e;
  };

  it('does nothing without a full bar', () => {
    const e = engine('knockout', ['titan', 'bard', 'spark']);
    e.player(0)!.charge = 99;
    const events = run(e, 0.2, 0, { super: true, aimZ: -1 });
    expect(events.some((x) => x.type === 'super_used')).toBe(false);
  });

  it('titan leaps over walls, breaks the breakable ones, hurts and pushes', () => {
    const e = charged(
      ['titan', 'bard', 'spark'],
      field('knockout', (r) => {
        for (let x = -9; x <= 9; x++) put(r, x, 4, '#');
        put(r, 0, 1, 'x');
      }),
    );
    place(e, 2, 1.5, 0);
    e.pushInput(0, cmd({ super: true, aimZ: -1 }));
    e.step();
    expect(e.snapshotFor(0).players[0].leap).not.toBeNull();
    const events = run(e, 1);
    const p = e.player(0)!;
    expect(p.leap).toBeNull();
    expect(p.z).toBeLessThan(0);
    expect(events.map((x) => x.type)).toEqual(
      expect.arrayContaining(['wall_break', 'super_land', 'hit']),
    );
    expect(e.mapNow().rows.join('')).not.toContain('x');
    expect(e.player(2)!.x).toBeGreaterThan(2);
    // o próprio impacto já começa a encher a barra de novo
    expect(p.charge).toBeLessThan(20);
  });

  it('blaster pushes enemies and opens cover', () => {
    const e = charged(
      ['blaster', 'bard', 'spark'],
      field('knockout', (r) => put(r, 0, 4, 'x')),
    );
    place(e, 2, 0, 2);
    run(e, 0.1, 0, { super: true, aimZ: -1 });
    run(e, 1);
    expect(e.mapNow().rows.join('')).not.toContain('x');
    expect(e.mapVersion).toBe(1);
    expect(e.player(2)!.z).toBeLessThan(1.5);
  });

  it('spark places one turret that shoots by itself and can be destroyed', () => {
    const e = charged(['spark', 'bard', 'blaster']);
    e.pushInput(0, cmd({ super: true, aimZ: -1 }));
    e.step();
    expect(e.turrets).toHaveLength(1);
    place(e, 2, 0, -2);
    run(e, 1.5);
    expect(e.player(2)!.hp).toBeLessThan(e.player(2)!.maxHp);
    e.player(0)!.charge = 100;
    e.pushInput(0, cmd({ super: true, aimX: 1 }));
    e.step();
    expect(e.turrets).toHaveLength(1);
    const t = e.turrets[0];
    t.hp = 10;
    place(e, 2, t.x, t.z - 1);
    const events = run(e, 0.3, 2, { fire: true, aimZ: 1 });
    expect(e.turrets).toHaveLength(0);
    expect(events.some((x) => x.type === 'turret_down')).toBe(true);
  });

  it('bard heals the whole team around, never enemies', () => {
    const e = charged(['bard', 'blaster', 'spark']);
    for (const s of [0, 1, 2]) {
      place(e, s, s, 5);
      e.player(s)!.hp = 1000;
      e.player(s)!.lastFightAt = e.now;
    }
    e.pushInput(0, cmd({ super: true }));
    e.step();
    const s = BRAWL_HEROES.bard.super;
    const amount = s.type === 'heal' ? s.amount : 0;
    expect([0, 1, 2].map((i) => e.player(i)!.hp)).toEqual([
      1000 + amount,
      1000 + amount,
      1000,
    ]);
    expect(e.player(0)!.stats.healing).toBe(amount * 2);
  });
});

describe('bushes', () => {
  const hidden = () => {
    const e = engine(
      'knockout',
      ['blaster', 'bard', 'spark'],
      field('knockout', (r) => {
        for (let x = -1; x <= 1; x++) put(r, x, 0, 'b');
      }),
    );
    place(e, 2, 0, 0);
    e.step();
    return e;
  };
  const sees = (e: ArenaEngine, viewer: number) =>
    e.snapshotFor(viewer).players.some((p) => p.slot === 2);

  it('leaves a hidden enemy out of the snapshot, but not out of their own team', () => {
    const e = hidden();
    expect(sees(e, 0)).toBe(false);
    expect(sees(e, 1)).toBe(false);
    expect(sees(e, 2)).toBe(true);
  });

  it('reveals up close', () => {
    const e = hidden();
    place(e, 1, 0, 2.4);
    expect(sees(e, 0)).toBe(true);
    place(e, 1, 0, 2.6);
    expect(sees(e, 0)).toBe(false);
  });

  it('reveals for one second after shooting or taking damage', () => {
    const e = hidden();
    e.pushInput(2, cmd({ fire: true, aimX: 1 }));
    e.step();
    expect(sees(e, 0)).toBe(true);
    run(e, 1.1);
    expect(sees(e, 0)).toBe(false);
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    run(e, 0.6);
    expect(e.player(2)!.hp).toBeLessThan(e.player(2)!.maxHp);
    expect(sees(e, 0)).toBe(true);
  });

  it('keeps ammo and super private to the team', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    const [me, mate, foe] = e.snapshotFor(0).players;
    expect(me.ammo).toBe(3);
    expect(mate.super).toBe(0);
    expect(foe).not.toHaveProperty('ammo');
    expect(foe).not.toHaveProperty('super');
  });
});

describe('solo_showdown', () => {
  it('drops a cube from a crate, which makes whoever takes it stronger', () => {
    const e = engine(
      'solo_showdown',
      ['titan', 'bard'],
      field('solo_showdown', (r) => put(r, 0, 4, 'C')),
    );
    place(e, 1, -8, -8);
    run(e, 4, 0, { fire: true, autoAim: true });
    expect(e.crates.size).toBe(0);
    expect(e.cubes).toHaveLength(1);
    run(e, 1, 0, { moveZ: -1 });
    const p = e.player(0)!;
    expect(p.cubes).toBe(1);
    expect(p.maxHp).toBe(BRAWL_HEROES.titan.hp + BRAWL.cubeHp);
    place(e, 1, p.x, p.z - 1.5);
    const before = p.stats.damage;
    p.nextAttackAt = 0;
    p.ammo = 3;
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    e.step();
    expect(p.stats.damage - before).toBeCloseTo(
      BRAWL_HEROES.titan.attack.damage * 1.1,
      5,
    );
  });

  it('closes the storm in a circle and only hurts outside of it', () => {
    const e = engine('solo_showdown', ['titan', 'bard']);
    place(e, 0, 9, 9);
    place(e, 1, 0, 0);
    const full = e.stormRadius();
    run(e, BRAWL.soloStormStart - 1);
    expect(e.stormRadius()).toBe(full);
    expect(e.player(0)!.hp).toBe(e.player(0)!.maxHp);
    run(e, BRAWL.soloStormShrink / 3);
    expect(e.stormRadius()).toBeLessThan(full * 0.75);
    expect(e.player(0)!.hp).toBeLessThan(e.player(0)!.maxHp);
    expect(e.player(1)!.hp).toBe(e.player(1)!.maxHp);
  });

  it('gives the win to the last one standing and orders the rest by who lasted', () => {
    const e = engine('solo_showdown', ['blaster', 'bard', 'spark']);
    down(e, 2);
    expect(e.result).toBeNull();
    expect(e.cubes.length).toBeGreaterThan(0);
    down(e, 1);
    expect(e.result!.winner).toBe(0);
    expect([...e.result!.placements]).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(e.stats()[0]).toMatchObject({ kills: 2, deaths: 0 });
    expect(e.phase).toBe('match_end');
  });

  it('always ends, even if nobody fights', () => {
    const e = engine('solo_showdown', ['blaster', 'bard']);
    run(e, BRAWL.soloStormStart + BRAWL.soloStormShrink + 15);
    expect(e.result).not.toBeNull();
    expect(e.result!.placements.size).toBe(2);
  });
});

describe('knockout', () => {
  it('plays best of three: no respawn, map restored, two rounds win it', () => {
    const e = engine(
      'knockout',
      ['blaster', 'bard', 'spark'],
      field('knockout', (r) => put(r, 8, 8, 'x')),
    );
    e.player(0)!.charge = 40;
    e.grid.cells[brawlTileAt(e.grid, 8, 8)] = '.';
    down(e, 2);
    expect(e.score).toEqual([1, 0]);
    expect(e.phase).toBe('round_end');
    const events = run(e, BRAWL.roundEnd + 0.1);
    const start = events.find((x) => x.type === 'round_start');
    expect(start).toMatchObject({ round: 2 });
    expect(e.mapNow().rows.join('')).toContain('x');
    expect(e.player(2)!.alive).toBe(true);
    expect(e.player(0)!.charge).toBeGreaterThanOrEqual(40);
    expect(e.phase).toBe('countdown');
    run(e, BRAWL.countdown + 0.1);
    down(e, 2);
    expect(e.result).toMatchObject({ winner: 0, score: [2, 0] });
    expect(e.result!.placements.get(2)).toBe(2);
  });

  it('starts the storm after 45 s so a round cannot last forever', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    run(e, BRAWL.knockoutStormStart - 1);
    expect(e.score).toEqual([0, 0]);
    const events = run(e, BRAWL.knockoutStormShrink + 15);
    expect(e.score[0] + e.score[1]).toBe(1);
    expect(events.some((x) => x.type === 'kill' && x.by === null)).toBe(true);
  });
});

describe('brawl_ball', () => {
  const pitch = () =>
    field('brawl_ball', (r) => {
      for (let x = -2; x <= 2; x++) {
        put(r, x, -10, 'h');
        put(r, x, 10, 'g');
      }
      put(r, 8, 0, 'x');
    });
  const match = () =>
    engine('brawl_ball', ['blaster', 'bard', 'spark'], pitch());

  it('picks the ball up, kicks instead of shooting, and scores', () => {
    const e = match();
    place(e, 2, 8, -8);
    place(e, 0, 0, 0.5);
    e.step();
    expect(e.snapshotFor(0).ball!.holder).toBe(0);
    e.pushInput(0, cmd({ fire: true, aimZ: -1 }));
    const events = run(e, 2);
    expect(events.map((x) => x.type)).toEqual(
      expect.arrayContaining(['ball_kick', 'goal']),
    );
    expect(events.some((x) => x.type === 'attack')).toBe(false);
    expect(e.score).toEqual([1, 0]);
    expect(e.player(0)!.stats.goals).toBe(1);
  });

  it('goes back to the kickoff after a goal and ends at two', () => {
    const e = match();
    const score = () => {
      place(e, 2, 8, -8);
      place(e, 0, 0, -8);
      Object.assign(e.ball!, { x: 0, z: -8.2, vx: 0, vz: 0 });
      e.step();
      return run(e, 1.5, 0, { moveZ: -1 });
    };
    score();
    expect(e.phase).toBe('round_end');
    run(e, BRAWL.roundEnd + BRAWL.countdown + 0.1);
    expect(e.snapshotFor(0).ball).toMatchObject({ x: 0, z: 0, holder: null });
    expect(e.player(0)!.z).toBe(6);
    score();
    expect(e.result).toMatchObject({ winner: 0, score: [2, 0] });
  });

  it('counts an own goal for the other team without crediting the player', () => {
    const e = match();
    place(e, 0, 0, 8.5);
    Object.assign(e.ball!, { x: 0, z: 8.5 });
    e.step();
    run(e, 1, 0, { moveZ: 1 });
    expect(e.score).toEqual([0, 1]);
    expect(e.player(0)!.stats.goals).toBe(0);
  });

  it('bounces off walls losing speed and stops by friction', () => {
    const e = match();
    Object.assign(e.ball!, { x: 7, z: 5, vx: 10, vz: 0 });
    run(e, 0.4);
    expect(e.ball!.vx).toBeLessThan(0);
    expect(Math.abs(e.ball!.vx)).toBeLessThan(7);
    run(e, 6);
    expect(e.ball!.vx).toBe(0);
  });

  it('drops the ball when the carrier falls, who returns after four seconds', () => {
    const e = match();
    place(e, 2, 0, 0);
    e.step();
    expect(e.ball!.holder).toBe(2);
    down(e, 2);
    expect(e.ball!.holder).not.toBe(2);
    run(e, BRAWL.ballRespawn - 0.5);
    expect(e.player(2)!.alive).toBe(false);
    run(e, 0.6);
    expect(e.player(2)!).toMatchObject({ alive: true, z: -6 });
  });

  it('passes to a teammate ahead on a quick tap', () => {
    const e = match();
    place(e, 0, 5, 5);
    place(e, 1, 5, 0);
    place(e, 2, -8, -8);
    Object.assign(e.ball!, { x: 5, z: 5 });
    e.step();
    run(e, 0.1, 0, { fire: true, autoAim: true });
    run(e, 1);
    expect(e.ball!.holder).toBe(1);
  });

  it('goes to golden goal on a draw, opening the breakable walls, and may end level', () => {
    const e = match();
    place(e, 0, -8, 8);
    e.clock = BRAWL.ballTime - 0.05;
    const events = run(e, 0.2);
    expect(events.map((x) => x.type)).toEqual(
      expect.arrayContaining(['overtime', 'wall_break']),
    );
    expect(e.overtime).toBe(true);
    expect(e.mapNow().rows.join('')).not.toContain('x');
    e.clock = BRAWL.ballTime + BRAWL.ballOvertime;
    e.step();
    expect(e.result).toMatchObject({ winner: null });
    expect(e.result!.placements.get(2)).toBe(1);
  });

  it('gives the win on time to whoever is ahead', () => {
    const e = match();
    e.score = [0, 1];
    e.clock = BRAWL.ballTime;
    e.step();
    expect(e.result).toMatchObject({ winner: 1 });
  });
});

describe('CPU', () => {
  /** Gerador fixo: as partidas do teste são sempre as mesmas. */
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it.each(BRAWL_MAP_IDS)('finishes a whole match by itself on %s', (id) => {
    const map = BRAWL_MAPS[id];
    const solo = map.mode === 'solo_showdown';
    const e = new ArenaEngine({
      mode: map.mode,
      teamSize: solo ? 1 : 3,
      map,
      players: Array.from({ length: 6 }, (_, slot) => ({
        slot,
        heroId: BRAWL_HERO_IDS[slot % 4],
        bot: true,
      })),
      rand: seeded(7),
    });
    const seen = new Set<string>();
    for (let i = 0; i < 20 * 400 && !e.result; i++) {
      e.step();
      for (const x of e.eventsFor(0)) seen.add(x.type);
      for (const p of e.players)
        expect(
          p.leap !== null || !brawlSolid(e.grid, brawlTileAt(e.grid, p.x, p.z)),
        ).toBe(true);
    }
    expect(e.result).not.toBeNull();
    expect(seen.has('kill')).toBe(true);
    expect(seen.has('super_used')).toBe(true);
  });

  it('takes over a player and gives the control back', () => {
    const e = engine('knockout', ['blaster', 'bard', 'spark']);
    e.setBot(0, true);
    e.pushInput(0, cmd({ moveX: 1 }));
    run(e, 1.5);
    expect(e.player(0)!.z).toBeLessThan(5);
    e.setBot(0, false);
    e.resetInput(0);
    const z = e.player(0)!.z;
    run(e, 0.5);
    expect(e.player(0)!.z).toBe(z);
    e.pushInput(0, { ...cmd({ moveX: 1 }), seq: 1 });
    e.step();
    expect(e.snapshotFor(0).lastProcessedSeq).toBe(1);
  });
});
