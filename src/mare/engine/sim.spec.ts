import {
  MARE_CREATURES,
  MARE_ITEMS,
  MARE_NODES,
  marePieceCost,
  type MareAct,
  type MareDelta,
  type MareFx,
  type MareMe,
  type MareSlots,
  type MareSnapshot,
} from '../../contracts';
import { MareSim, type MareSave } from './sim';

type Sent = { pid: number | null; event: string; payload: unknown };
const count = (slots: MareSlots, item: string) =>
  slots.reduce((n, s) => n + (s?.i === item ? s.n : 0), 0);

function world(
  options: { pvp?: boolean; rate?: number; save?: MareSave } = {},
) {
  const sent: Sent[] = [];
  let r = 1;
  const random = () => {
    r = (r * 16807) % 2147483647;
    return r / 2147483647;
  };
  const sim = new MareSim(
    { seed: 7, pvp: options.pvp ?? true, rate: options.rate ?? 1 },
    { send: (pid, event, payload) => sent.push({ pid, event, payload }) },
    options.save ?? null,
    random,
  );
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) sim.tick(50);
  };
  /** Join (again) just to read the current private state. */
  const enter = (user: string) => sim.join(user, user);
  const me = (user: string): MareMe => {
    const p = sim.save().players.find((q) => q.userId === user)!;
    return {
      ...enter(user).me,
      bag: p.bag,
    };
  };
  const act = (user: string, a: MareAct) => sim.act(sim.pidOf(user)!, a);
  return { sim, sent, run, enter, me, act };
}
type W = ReturnType<typeof world>;

/** A flat dry open spot away from everything, found once. */
function field(w: W): { x: number; z: number } {
  const { map, grid } = w.sim.space;
  for (let x = -400; x < 400; x += 6)
    for (let z = -400; z < 400; z += 6) {
      if (map.placeAt(x, z, 60) || map.lakeAt(x, z)) continue;
      const hs = [-8, -4, 0, 4, 8].flatMap((a) =>
        [-8, -4, 0, 4, 8].map((b) => map.height(x + a, z + b)),
      );
      if (Math.min(...hs) < 3 || Math.max(...hs) - Math.min(...hs) > 1.2)
        continue;
      let clear = true;
      for (let a = -8; a <= 8; a += 2)
        for (let b = -8; b <= 8; b += 2)
          if (grid.near(x + a, z + b).length) clear = false;
      if (clear) return { x, z };
    }
  throw new Error('no field');
}
const build = (
  kind: Extract<MareAct, { t: 'build' }>['kind'],
  frame: number | null,
  at: { x: number; z: number },
  spot: Partial<{ i: number; j: number; l: number; e: number }> = {},
): MareAct => ({
  t: 'build',
  kind,
  frame,
  x: at.x,
  z: at.z,
  yaw: 0,
  i: 0,
  j: 0,
  l: 0,
  e: 0,
  ...spot,
});

/** One foundation with four walls (one a doorway) around `at`. */
function hut(w: W, user: string, at: { x: number; z: number }) {
  w.sim.grant(user, 'hammer');
  w.sim.grant(user, 'wood', 6000);
  w.sim.teleport(user, at.x, at.z + 4);
  w.act(user, build('foundation', null, at));
  const frame = [...w.sim.bases.bases.keys()].at(-1)!;
  w.act(user, build('doorway', frame, at, { j: 1 }));
  w.act(user, build('wall', frame, at));
  w.act(user, build('wall', frame, at, { e: 1 }));
  w.act(user, build('wall', frame, at, { i: 1, e: 1 }));
  return frame;
}
/** Aims from the player's eye to a point. */
function aimAt(w: W, user: string, t: { x: number; y: number; z: number }) {
  const { body } = w.sim.save().players.find((p) => p.userId === user)!;
  const d = { x: t.x - body.x, y: t.y - (body.y + 1.62), z: t.z - body.z };
  return {
    t: 'attack' as const,
    yaw: Math.atan2(-d.x, -d.z),
    pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)),
    at: w.sim.now,
  };
}

describe('MareSim: gathering and crafting', () => {
  it('starts with almost nothing, chops a tree and crafts an axe from it', () => {
    const w = world();
    const snap = w.enter('ana');
    expect(snap.me.bag.filter(Boolean).map((s) => s!.i)).toEqual([
      'shard',
      'torch',
      'coco',
    ]);
    const tree = w.sim.space.map.nodes.find((n) => n.kind === 'tree')!;
    w.sim.teleport('ana', tree.x, tree.z + 1.6);
    w.run(1);
    for (let i = 0; i < 16; i++) {
      w.act('ana', aimAt(w, 'ana', { ...tree, y: tree.y + 1.5 }));
      w.run(0.85);
    }
    const wood = count(w.me('ana').bag, 'wood');
    expect(Math.abs(wood - MARE_NODES.tree.gives.wood)).toBeLessThan(16);
    expect(w.enter('ana').gone).toContain(tree.id);
    expect(w.sim.space.grid.has(`n${tree.id}`)).toBe(false);

    w.sim.grant('ana', 'stone', 50);
    w.sim.grant('ana', 'fiber', 10);
    w.act('ana', { t: 'craft', item: 'axe_stone', n: 1 });
    expect(count(w.me('ana').bag, 'wood')).toBe(wood - 100);
    expect(count(w.me('ana').bag, 'axe_stone')).toBe(0);
    w.run(9);
    expect(count(w.me('ana').bag, 'axe_stone')).toBe(1);
  });

  it('refuses swings faster than the tool allows', () => {
    const w = world();
    w.enter('ana');
    const tree = w.sim.space.map.nodes.find((n) => n.kind === 'tree')!;
    w.sim.teleport('ana', tree.x, tree.z + 1.6);
    w.run(1);
    for (let i = 0; i < 50; i++)
      w.act('ana', aimAt(w, 'ana', { ...tree, y: tree.y + 1.5 }));
    expect(count(w.me('ana').bag, 'wood')).toBe(35);
  });

  it('gives everything back when a craft is cancelled', () => {
    const w = world();
    w.enter('ana');
    w.sim.grant('ana', 'wood', 300);
    w.act('ana', { t: 'craft', item: 'hammer', n: 3 });
    expect(count(w.me('ana').bag, 'wood')).toBe(0);
    w.run(5.5);
    w.act('ana', { t: 'uncraft', i: 0 });
    expect(count(w.me('ana').bag, 'hammer')).toBe(1);
    expect(count(w.me('ana').bag, 'wood')).toBe(200);
  });

  it('needs the bench, the research and its prerequisite', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.sim.teleport('ana', at.x, at.z);
    w.run(1);
    const y = w.sim.space.map.height(at.x, at.z - 2);
    expect(() => w.act('ana', { t: 'craft', item: 'revolver', n: 1 })).toThrow(
      /não aprendeu/,
    );
    expect(() => w.act('ana', { t: 'research', item: 'bullet' })).toThrow(
      /bancada/,
    );
    w.sim.grant('ana', 'bench1');
    w.sim.grant('ana', 'lumen', 200);
    const slot = w.me('ana').bag.findIndex((s) => s?.i === 'bench1');
    w.act('ana', { t: 'place', slot, x: at.x, y, z: at.z - 2, yaw: 0 });
    expect(() => w.act('ana', { t: 'research', item: 'revolver' })).toThrow(
      /Munição básica/,
    );
    w.act('ana', { t: 'research', item: 'bullet' });
    w.act('ana', { t: 'research', item: 'revolver' });
    expect(count(w.me('ana').bag, 'lumen')).toBe(110);
    w.sim.grant('ana', 'metal', 200);
    w.sim.grant('ana', 'parts', 50);
    w.act('ana', { t: 'craft', item: 'revolver', n: 1 });
    w.run(26);
    expect(count(w.me('ana').bag, 'revolver')).toBe(1);
  });

  it('learns from an item at the study table, consuming it', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.sim.teleport('ana', at.x, at.z);
    w.run(1);
    w.sim.grant('ana', 'study');
    w.sim.grant('ana', 'rifle');
    const y = w.sim.space.map.height(at.x, at.z - 2);
    const find = (i: string) => w.me('ana').bag.findIndex((s) => s?.i === i);
    expect(() => w.act('ana', { t: 'study', slot: find('rifle') })).toThrow();
    w.act('ana', {
      t: 'place',
      slot: find('study'),
      x: at.x,
      y,
      z: at.z - 2,
      yaw: 0,
    });
    w.act('ana', { t: 'study', slot: find('rifle') });
    expect(w.me('ana').learned).toContain('rifle');
    expect(find('rifle')).toBe(-1);
  });

  it('smelts ore into metal while there is wood', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.sim.teleport('ana', at.x, at.z);
    w.run(1);
    w.sim.grant('ana', 'furnace');
    const y = w.sim.space.map.height(at.x, at.z - 2);
    w.act('ana', {
      t: 'place',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'furnace'),
      x: at.x,
      y,
      z: at.z - 2,
      yaw: 0,
    });
    const id = [...w.sim.bases.deploys.keys()][0];
    w.sim.grant('ana', 'wood', 10);
    w.sim.grant('ana', 'iron_ore', 60);
    expect(() => w.act('ana', { t: 'fire', id, on: true })).toThrow(/madeira/);
    w.act('ana', { t: 'touch', kind: 'deploy', id });
    w.sim.save().players[0].bag.forEach((s, a) => {
      if (s?.i === 'wood' || s?.i === 'iron_ore')
        w.act('ana', { t: 'send', from: 'bag', a });
    });
    w.act('ana', { t: 'fire', id, on: true });
    w.run(30);
    const { slots, on } = w.sim.bases.deploys.get(id)!;
    expect(count(slots, 'metal')).toBe(60);
    expect(count(slots, 'coal')).toBeGreaterThan(2);
    expect(on).toBe(0);
  });
});

describe('MareSim: movement authority', () => {
  it('moves by commands and ignores a flood of them', () => {
    const w = world();
    const at = field(w);
    const { pid, seq } = w.enter('ana');
    w.sim.teleport('ana', at.x, at.z);
    w.run(1);
    const start = w.enter('ana').body.z;
    let s = seq;
    for (let i = 0; i < 20; i++) {
      // Ten times more steps than real time allows.
      for (let k = 0; k < 2; k++) {
        w.sim.input(pid, {
          s,
          p: 0,
          m: Array.from(
            { length: 10 },
            () => [0, 1, 0, 0] as [number, number, number, number],
          ),
        });
        s += 10;
      }
      w.sim.tick(50);
    }
    const moved = start - w.enter('ana').body.z;
    expect(moved).toBeGreaterThan(3);
    expect(moved).toBeLessThan(8);
  });

  it('hurts on a long fall', () => {
    const w = world();
    const at = field(w);
    const { pid } = w.enter('ana');
    w.sim.teleport('ana', at.x, at.z, w.sim.space.map.height(at.x, at.z) + 9);
    for (let i = 0; i < 60; i++) {
      w.sim.input(pid, {
        s: i * 2,
        p: 0,
        m: [
          [0, 0, 0, 0],
          [0, 0, 0, 0],
        ],
      });
      w.sim.tick(50);
    }
    const { hp } = w.me('ana').stats;
    expect(hp).toBeLessThan(85);
    expect(hp).toBeGreaterThan(10);
  });
});

describe('MareSim: building', () => {
  it('builds, upgrades, hangs a door and keeps strangers out', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.enter('beto');
    const frame = hut(w, 'ana', at);
    const spent =
      marePieceCost('foundation', 0) +
      marePieceCost('doorway', 0) +
      3 * marePieceCost('wall', 0);
    expect(count(w.me('ana').bag, 'wood')).toBe(6000 - spent);
    expect(() => w.act('ana', build('wall', frame, at))).toThrow(/Já existe/);
    expect(() => w.act('ana', build('floor', frame, at, { l: 2 }))).toThrow(
      /apoio/,
    );
    w.act('ana', build('floor', frame, at, { l: 1 }));

    const doorway = [...w.sim.bases.pieces.values()].find(
      (p) => p.k === 'doorway',
    )!;
    w.sim.grant('ana', 'door_wood');
    w.act('ana', {
      t: 'door',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'door_wood'),
      piece: doorway.id,
    });
    w.sim.teleport('beto', at.x, at.z + 3);
    expect(() =>
      w.act('beto', { t: 'touch', kind: 'door', id: doorway.id }),
    ).toThrow(/Trancada/);
    w.act('ana', { t: 'touch', kind: 'door', id: doorway.id });
    expect(w.sim.bases.pieces.get(doorway.id)!.door![2]).toBe(1);

    w.sim.grant('ana', 'stone', 200);
    const wall = [...w.sim.bases.pieces.values()].find((p) => p.k === 'wall')!;
    w.act('ana', { t: 'upgrade', piece: wall.id, tier: 1 });
    expect(w.sim.bases.pieces.get(wall.id)).toMatchObject({ tier: 1, hp: 500 });
  });

  it('gives the land to whoever the cabinet allows', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.enter('beto');
    const frame = hut(w, 'ana', at);
    w.sim.grant('ana', 'cabinet');
    const y = w.sim.bases.bases.get(frame)!.frame.y;
    w.sim.teleport('ana', at.x, at.z + 1, y);
    w.act('ana', {
      t: 'place',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'cabinet'),
      x: at.x,
      y,
      z: at.z - 0.9,
      yaw: 0,
    });
    w.sim.grant('beto', 'hammer');
    w.sim.grant('beto', 'wood', 500);
    w.sim.teleport('beto', at.x + 8, at.z);
    expect(() =>
      w.act('beto', build('foundation', null, { x: at.x + 8, z: at.z + 3 })),
    ).toThrow(/dono/);
    // Same clan: allowed.
    w.act('ana', { t: 'team', do: 'invite', pid: w.sim.pidOf('beto') });
    expect(w.me('beto').invite?.from).toBe('ana');
  });

  it('collapses what loses its support and spills the chest inside', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    const frame = hut(w, 'ana', at);
    const { y } = w.sim.bases.bases.get(frame)!.frame;
    w.sim.teleport('ana', at.x, at.z + 1, y);
    w.act('ana', build('floor', frame, at, { l: 1 }));
    w.sim.grant('ana', 'chest');
    w.act('ana', {
      t: 'place',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'chest'),
      x: at.x,
      y,
      z: at.z - 0.9,
      yaw: 0,
    });
    const chest = [...w.sim.bases.deploys.values()][0];
    chest.slots[0] = { i: 'lumen', n: 40 };
    const foundation = [...w.sim.bases.pieces.values()].find(
      (p) => p.k === 'foundation',
    )!;
    w.act('ana', { t: 'demolish', kind: 'piece', id: foundation.id });
    expect(w.sim.bases.pieces.size).toBe(0);
    expect(w.sim.bases.deploys.size).toBe(0);
    expect(count(w.sim.save().bags.at(-1)!.slots, 'lumen')).toBe(40);
  });

  it('wears out without upkeep and holds while the cabinet pays', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    hut(w, 'ana', at);
    const hour = 3_600_000;
    w.sim.skip(3 * hour);
    const [p] = w.sim.bases.pieces.values();
    expect(p.hp).toBeCloseTo(250 - 3 * 12.5);
    w.sim.grant('ana', 'cabinet');
    const y = w.sim.bases.bases.get(p.f)!.frame.y;
    w.sim.teleport('ana', at.x, at.z + 1, y);
    w.act('ana', {
      t: 'place',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'cabinet'),
      x: at.x,
      y,
      z: at.z - 0.9,
      yaw: 0,
    });
    const cabinet = [...w.sim.bases.deploys.values()][0];
    cabinet.slots[0] = { i: 'wood', n: 1000 };
    const before = p.hp;
    w.sim.skip(5 * hour);
    expect(p.hp).toBe(before);
    expect(count(cabinet.slots, 'wood')).toBeLessThan(1000);
    w.sim.skip(240 * hour);
    expect(w.sim.bases.pieces.size).toBe(0);
  });

  it('breaks a wall with a powder keg only where fighting is allowed', () => {
    for (const pvp of [true, false]) {
      const w = world({ pvp });
      const at = field(w);
      w.enter('ana');
      w.enter('beto');
      hut(w, 'ana', at);
      const walls = w.sim.bases.pieces.size;
      w.sim.teleport('beto', at.x, at.z - 3);
      w.run(1);
      w.sim.grant('beto', 'keg');
      const slot = w.me('beto').bag.findIndex((s) => s?.i === 'keg');
      w.act('beto', { t: 'hold', slot });
      w.run(0.5);
      w.act('beto', { t: 'attack', yaw: Math.PI, pitch: 0, at: w.sim.now });
      expect(count(w.me('beto').bag, 'keg')).toBe(0);
      w.sim.teleport('beto', at.x, at.z - 30);
      w.run(7);
      if (pvp) expect(w.sim.bases.pieces.size).toBeLessThan(walls);
      else expect(w.sim.bases.pieces.size).toBe(walls);
    }
  });
});

describe('MareSim: fighting and loot', () => {
  function duel(w: W, gap: number) {
    const at = field(w);
    w.enter('ana');
    w.enter('beto');
    w.sim.teleport('ana', at.x, at.z);
    w.sim.teleport('beto', at.x, at.z - gap);
    w.run(1);
    return () => {
      const b = w.sim.save().players.find((p) => p.userId === 'beto')!.body;
      return { x: b.x, y: b.y + 1.1, z: b.z };
    };
  }

  it('kills, drops everything, lets the winner loot and brings the loser back', () => {
    const w = world();
    const target = duel(w, 1.8);
    w.sim.grant('ana', 'spear');
    w.sim.grant('beto', 'lumen', 77);
    w.act('ana', {
      t: 'hold',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'spear'),
    });
    w.run(0.5);
    for (let i = 0; i < 5; i++) {
      w.act('ana', aimAt(w, 'ana', target()));
      w.run(1.1);
    }
    expect(w.sent.some((s) => s.event === 'mare:dead')).toBe(true);
    expect(w.me('beto').dead).toBe(true);
    expect(w.me('beto').bag.every((s) => s === null)).toBe(true);
    const body = w.sim.save().bags.find((b) => b.name === 'beto')!;
    w.act('ana', { t: 'touch', kind: 'bag', id: body.id });
    w.act('ana', {
      t: 'send',
      from: 'box',
      a: body.slots.findIndex((s) => s?.i === 'lumen'),
    });
    expect(count(w.me('ana').bag, 'lumen')).toBe(77);
    w.run(5);
    w.act('beto', { t: 'respawn', bed: null });
    expect(w.me('beto')).toMatchObject({ dead: false });
  });

  it('shoots with ammo, reloads, and armour softens the blow', () => {
    const w = world();
    const target = duel(w, 12);
    w.sim.grant('ana', 'revolver');
    w.sim.grant('ana', 'bullet', 10);
    w.act('ana', {
      t: 'hold',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'revolver'),
    });
    w.act('ana', { t: 'reload' });
    w.act('ana', aimAt(w, 'ana', target()));
    expect(w.me('beto').stats.hp).toBe(100);
    w.run(3);
    w.act('ana', aimAt(w, 'ana', target()));
    const naked = 100 - w.me('beto').stats.hp;
    expect(naked).toBeGreaterThan(25);
    w.sim.grant('beto', 'plate_vest');
    w.act('beto', {
      t: 'consume',
      slot: w.me('beto').bag.findIndex((s) => s?.i === 'plate_vest'),
    });
    w.run(0.5);
    const before = w.me('beto').stats.hp;
    w.act('ana', aimAt(w, 'ana', target()));
    expect(before - w.me('beto').stats.hp).toBeLessThan(naked * 0.7);
    const gun = w.me('ana').bag.find((s) => s?.i === 'revolver')!;
    expect(gun.a).toBe(4);
    expect(count(w.me('ana').bag, 'bullet')).toBe(4);
  });

  it('arrows fly and hit', () => {
    const w = world();
    const target = duel(w, 10);
    w.sim.grant('ana', 'bow');
    w.sim.grant('ana', 'arrow', 2);
    w.act('ana', {
      t: 'hold',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'bow'),
    });
    w.run(0.5);
    w.act('ana', aimAt(w, 'ana', target()));
    expect(w.me('beto').stats.hp).toBe(100);
    w.run(0.6);
    expect(w.me('beto').stats.hp).toBeLessThan(75);
  });

  it('nobody gets hurt on a PvE server or in the village', () => {
    const w = world({ pvp: false });
    const target = duel(w, 1.5);
    w.act('ana', aimAt(w, 'ana', target()));
    expect(w.me('beto').stats.hp).toBe(100);

    const v = world();
    v.enter('ana');
    v.enter('beto');
    const vila = v.sim.space.map.places.find((p) => p.safe)!;
    v.sim.teleport('ana', vila.x, vila.z + 14);
    v.sim.teleport('beto', vila.x, vila.z + 12.5);
    v.run(1);
    v.act('ana', { t: 'attack', yaw: 0, pitch: -0.2, at: v.sim.now });
    expect(v.me('beto').stats.hp).toBe(100);
  });

  it('fills the island with animals and guards that fight back', () => {
    const w = world();
    w.enter('ana');
    const forte = w.sim.space.map.places.find((p) => p.kind === 'forte')!;
    const out = {
      x: forte.x + Math.sin(forte.yaw) * 34,
      z: forte.z + Math.cos(forte.yaw) * 34,
    };
    w.sim.teleport('ana', out.x, out.z);
    w.run(25);
    const shots = w.sent
      .filter((s) => s.event === 'mare:fx')
      .flatMap((s) => s.payload as MareFx[])
      .filter((f) => f.k === 'shot' && f.gun === 'sentinela');
    expect(shots.length).toBeGreaterThan(3);
    expect(w.me('ana').stats.hp < 100 || w.me('ana').dead).toBe(true);
    expect(Object.keys(MARE_CREATURES)).toHaveLength(6);
  });
});

describe('MareSim: survival', () => {
  it('gets hungry and thirsty, eats and drinks', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.sim.teleport('ana', at.x, at.z);
    w.run(60);
    const before = w.me('ana').stats;
    expect(before.food).toBeLessThan(70);
    expect(before.water).toBeLessThan(before.food);
    w.act('ana', {
      t: 'consume',
      slot: w.me('ana').bag.findIndex((s) => s?.i === 'coco'),
    });
    expect(w.me('ana').stats.water).toBeGreaterThan(before.water + 20);
    const [lake] = w.sim.space.map.lakes;
    w.sim.teleport('ana', lake.x, lake.z + lake.r);
    w.sim.grant('ana', 'bottle');
    w.act('ana', { t: 'touch', kind: 'water', id: 0 });
    expect(count(w.me('ana').bag, 'bottle_full')).toBe(1);
    const [s] = w.sim.space.map.spawns;
    w.sim.teleport('ana', s.x, s.z);
    expect(() => w.act('ana', { t: 'touch', kind: 'water', id: 0 })).toThrow();
  });

  it('is contaminated in the fort unless sealed', () => {
    const w = world();
    const forte = w.sim.space.map.places.find((p) => p.kind === 'forte')!;
    for (const user of ['ana', 'beto']) {
      w.enter(user);
      // Inside the main building, out of the guards' sight for a moment.
      w.sim.teleport(user, forte.x, forte.z);
    }
    w.sim.grant('beto', 'suit');
    w.act('beto', {
      t: 'consume',
      slot: w.me('beto').bag.findIndex((s) => s?.i === 'suit'),
    });
    w.run(4);
    expect(w.me('ana').stats.rad).toBeGreaterThan(8);
    expect(w.me('beto').stats.rad).toBeLessThan(2);
  });

  it('grows a crop that was planted and watered', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.sim.teleport('ana', at.x, at.z);
    w.run(1);
    for (const [i, n] of [
      ['planter', 1],
      ['seed_manioc', 1],
      ['bottle_full', 5],
    ] as const)
      w.sim.grant('ana', i, n);
    const find = (i: string) => w.me('ana').bag.findIndex((s) => s?.i === i);
    w.act('ana', {
      t: 'place',
      slot: find('planter'),
      x: at.x,
      y: w.sim.space.map.height(at.x, at.z - 2.5),
      z: at.z - 2.5,
      yaw: 0,
    });
    const [d] = w.sim.bases.deploys.values();
    const { id } = d;
    w.act('ana', { t: 'garden', id, what: 'plant', slot: find('seed_manioc') });
    for (let i = 0; i < 5; i++)
      w.act('ana', { t: 'garden', id, what: 'water' });
    expect(d.water).toBe(5000);
    expect(count(w.me('ana').bag, 'bottle')).toBe(5);
    w.run(20);
    expect(d.grow).toBeGreaterThan(0.02);
    d.grow = 1;
    w.act('ana', { t: 'garden', id, what: 'harvest' });
    expect(count(w.me('ana').bag, 'manioc')).toBe(
      MARE_ITEMS.seed_manioc.crop!.amount,
    );
  });
});

describe('MareSim: people and persistence', () => {
  it('forms a clan, talks in it and leaves', () => {
    const w = world();
    w.enter('ana');
    w.enter('beto');
    w.enter('caio');
    w.act('ana', { t: 'team', do: 'invite', pid: w.sim.pidOf('beto') });
    w.act('beto', { t: 'team', do: 'accept' });
    expect(w.me('ana').team?.members).toHaveLength(2);
    w.sent.length = 0;
    w.act('ana', { t: 'chat', to: 'team', text: 'oi' });
    expect(w.sent.map((s) => s.pid)).toEqual([
      w.sim.pidOf('ana'),
      w.sim.pidOf('beto'),
    ]);
    w.act('ana', { t: 'whisper', pid: w.sim.pidOf('caio')!, text: 'psiu' });
    expect(w.sent.at(-1)!.pid).toBe(w.sim.pidOf('ana'));
    w.act('ana', { t: 'team', do: 'leave' });
    expect(w.me('beto').team).toMatchObject({ leader: w.sim.pidOf('beto') });
    expect(() => w.act('ana', { t: 'chat', to: 'team', text: 'oi' })).toThrow();
  });

  it('comes back exactly the same after being saved', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    hut(w, 'ana', at);
    w.sim.grant('ana', 'lumen', 33);
    w.sim.leave('ana');
    expect(w.sim.idle).toBe(false);
    w.run(46);
    expect(w.sim.idle).toBe(true);
    const save = JSON.parse(JSON.stringify(w.sim.save())) as MareSave;
    const again = world({ save });
    const snap: Omit<MareSnapshot, 'info'> = again.enter('ana');
    expect(count(snap.me.bag, 'lumen')).toBe(33);
    expect(snap.pieces).toHaveLength(5);
    expect(snap.body.x).toBeCloseTo(at.x, 0);
    const [wall] = [...again.sim.bases.pieces.values()].filter(
      (p) => p.k === 'wall',
    );
    expect(again.sim.space.grid.has(`s${wall.id}`)).toBe(true);
  });

  it('never creates or loses items when moving, splitting and dropping them', () => {
    const w = world();
    w.enter('ana');
    w.sim.grant('ana', 'wood', 1500);
    const total = () => {
      const s = w.sim.save();
      return [s.players[0].bag, ...s.bags.map((b) => b.slots)].reduce(
        (n, slots) => n + count(slots, 'wood'),
        0,
      );
    };
    let r = 5;
    const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
    for (let i = 0; i < 400; i++) {
      const kind = rnd(10);
      try {
        if (kind < 7)
          w.act('ana', {
            t: 'move',
            from: 'bag',
            a: rnd(24),
            to: 'bag',
            b: rnd(24),
            n: 1 + rnd(400),
          });
        else if (kind < 8) w.act('ana', { t: 'drop', from: 'bag', a: rnd(24) });
        else {
          const bag = w.sim.save().bags.at(-1);
          if (bag) {
            w.act('ana', { t: 'touch', kind: 'bag', id: bag.id });
            w.act('ana', { t: 'send', from: 'box', a: rnd(3) });
          }
        }
      } catch {
        // Refusals are fine; vanishing items are not.
      }
      expect(total()).toBe(1500);
    }
  });

  it('tells everybody about changes once per tick', () => {
    const w = world();
    const at = field(w);
    w.enter('ana');
    w.run(0.1);
    w.sent.length = 0;
    hut(w, 'ana', at);
    w.sim.tick(50);
    const deltas = w.sent.filter((s) => s.event === 'mare:world');
    expect(deltas).toHaveLength(1);
    expect((deltas[0].payload as MareDelta).pieces).toHaveLength(5);
  });
});
