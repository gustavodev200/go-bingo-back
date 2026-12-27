import {
  MARE_ITEMS,
  MARE_LOOT,
  MARE_STEP_DT,
  MARE_TRADES,
  MareGrid,
  MareMap,
  mareBox,
  mareNodeBox,
  mareRaycast,
  mareStep,
  type MareBody,
  type MareCommand,
} from '.';

const go: MareCommand = {
  mx: 0,
  mz: 1,
  yaw: 0,
  run: false,
  jump: false,
  crouch: false,
};
const still = { ...go, mz: 0 };

function setup(seed = 7) {
  const map = new MareMap(seed);
  const grid = new MareGrid();
  return { map, grid };
}
function bodyAt(
  space: ReturnType<typeof setup>,
  x: number,
  z: number,
): MareBody {
  return {
    x,
    y: space.map.height(x, z),
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    ground: true,
    swim: false,
    stamina: 100,
  };
}

describe('Maré island', () => {
  it('is the same for the same seed and differs for another', () => {
    const a = new MareMap(7);
    const b = new MareMap(7);
    const key = (m: MareMap) => m.heights.join() + JSON.stringify(m.nodes);
    expect(key(b) === key(a)).toBe(true);
    expect(key(new MareMap(8)) === key(a)).toBe(false);
  });

  it.each([1, 7, 42, 1234, 99999])(
    'seed %i has land, sea, every biome, every resource and dry places',
    (seed) => {
      const { map } = setup(seed);
      expect(map.places).toHaveLength(7);
      for (const p of map.places) {
        expect(p.y).toBeGreaterThan(1.5);
        expect(Math.abs(map.height(p.x, p.z) - p.y)).toBeLessThan(0.3);
        for (const q of map.places)
          if (p !== q)
            expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(p.r + q.r);
      }
      const kinds = new Set(map.nodes.map((n) => n.kind));
      expect([...kinds].sort()).toEqual(
        'brim cactus iron palm pine pitanga rock sisal tree'.split(' '),
      );
      expect(map.nodes.length).toBeGreaterThan(1500);
      expect(map.nodes.length).toBeLessThan(6000);
      expect(map.spawns.length).toBeGreaterThan(8);
      for (const s of map.spawns)
        expect(map.height(s.x, s.z)).toBeGreaterThan(0.3);
      expect(map.height(-690, -690)).toBeLessThan(-3);
      const lake = map.lakes[0];
      expect(map.height(lake.x, lake.z)).toBeLessThan(lake.level - 3);
      expect(map.freshWater(lake.x + lake.r, lake.z)).toBe(true);
    },
  );
});

describe('Maré movement', () => {
  it('walks forward on the ground and cannot cross a wall', () => {
    const space = setup();
    const p = space.map.places[0];
    const b = bodyAt(space, p.x, p.z + 5);
    space.grid.add(mareBox('w', p.x, p.y - 1, p.z, 10, 4, 0.2));
    for (let i = 0; i < 3 / MARE_STEP_DT; i++) mareStep(b, go, space);
    expect(b.z).toBeGreaterThan(p.z + 0.4);
    expect(b.z).toBeLessThan(p.z + 0.5);
  });

  it('jumps, lands and reports the impact of a long fall', () => {
    const space = setup();
    const p = space.map.places[0];
    const b = bodyAt(space, p.x, p.z);
    mareStep(b, { ...still, jump: true }, space);
    expect(b.ground).toBe(false);
    for (let i = 0; i < 60; i++) mareStep(b, still, space);
    expect(b.ground).toBe(true);
    b.y += 12;
    b.ground = false;
    let impact = 0;
    for (let i = 0; i < 90; i++)
      impact = Math.max(impact, mareStep(b, still, space));
    expect(impact).toBeGreaterThan(15);
  });

  it('climbs a ramp and stands on what it reaches', () => {
    const space = setup();
    const p = space.map.places[0];
    const ramp = mareBox('r', p.x, p.y, p.z, 2, 3, 3);
    ramp.ramp = true;
    space.grid.add(ramp);
    space.grid.add(mareBox('t', p.x, p.y + 2.8, p.z - 3, 3, 0.2, 3));
    const b = bodyAt(space, p.x, p.z + 2.5);
    for (let i = 0; i < 42; i++) mareStep(b, go, space);
    expect(b.y).toBeCloseTo(p.y + 3, 1);
  });

  it('floats in deep water', () => {
    const space = setup();
    const lake = space.map.lakes[0];
    const b = bodyAt(space, lake.x, lake.z);
    for (let i = 0; i < 200; i++) mareStep(b, still, space);
    expect(b.swim).toBe(true);
    expect(b.y).toBeCloseTo(lake.level - 1.3, 1);
  });

  it('runs only while there is stamina', () => {
    const space = setup();
    const p = space.map.places[0];
    const b = bodyAt(space, p.x, p.z);
    b.stamina = 1;
    for (let i = 0; i < 30; i++) mareStep(b, { ...go, run: true }, space);
    expect(b.stamina).toBeLessThan(5);
  });
});

describe('Maré rays', () => {
  it('stops at trees and at the ground', () => {
    const space = setup();
    const tree = space.map.nodes.find((n) => n.kind === 'tree')!;
    space.grid.add(mareNodeBox(tree)!);
    const o = { x: tree.x, y: tree.y + 1.5, z: tree.z + 5 };
    expect(mareRaycast(space, o, { x: 0, y: 0, z: -1 }, 10)?.id).toBe(
      `n${tree.id}`,
    );
    const down = mareRaycast(space, o, { x: 0, y: -1, z: 0 }, 20)!;
    expect(down.id).toBe('ground');
    space.grid.remove(`n${tree.id}`);
    expect(space.grid.has(`n${tree.id}`)).toBe(false);
  });
});

describe('Maré catalogue', () => {
  it('only references items that exist', () => {
    const ok = (id: string) => expect(MARE_ITEMS[id]).toBeDefined();
    for (const item of Object.values(MARE_ITEMS)) {
      Object.keys(item.recipe?.cost ?? {}).forEach(ok);
      if (item.gun) ok(item.gun.ammo);
      if (item.requires) ok(item.requires);
      if (item.crop) ok(item.crop.gives);
      if (item.use?.leaves) ok(item.use.leaves);
    }
    for (const t of MARE_TRADES) [t.give[0], t.get[0]].forEach(ok);
    for (const l of Object.values(MARE_LOOT)) l.table.forEach((e) => ok(e[0]));
  });
});
