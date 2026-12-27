import {
  REINOS_BATTLE_TICKS,
  REINOS_BUILDINGS,
  REINOS_TROOP_IDS,
  REINOS_TROOPS,
  ReinosBattleSim,
  type ReinosBattleSetup,
  type ReinosBuildingType,
  type ReinosCommand,
  type ReinosTroopId,
} from '../../contracts';
import {
  fortOf,
  NO_FORCE,
  trophyDelta,
  trophyStakes,
  wildOpponent,
} from './opponent';
import { newVillage } from './village';

/** Gerador simples e repetível para os testes. */
function seeded(seed: number) {
  let s = seed;
  return (min: number, max: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return min + (s % (max - min));
  };
}
const b = (type: ReinosBuildingType, x: number, y: number, level = 1) => ({
  type,
  level,
  x,
  y,
});
const setup = (over: Partial<ReinosBattleSetup>): ReinosBattleSetup => ({
  ...NO_FORCE,
  garrison: [],
  defenders: {},
  buildings: [b('tree', 19, 19)],
  ...over,
});
const drop = (
  id: ReinosTroopId,
  t: number,
  x: number,
  y: number,
): ReinosCommand => ({ k: 'troop', id, t, x: x * 100, y: y * 100 });
function play(s: ReinosBattleSetup, commands: ReinosCommand[]) {
  const sim = new ReinosBattleSim(s);
  commands.forEach((c) => sim.queue(c));
  return sim.run();
}

describe('ReinosBattleSim', () => {
  it('mesmos comandos dão exatamente o mesmo resultado', () => {
    for (let tree = 1; tree <= 8; tree++) {
      const foe = wildOpponent(tree, 0, seeded(tree));
      const s = {
        ...foe.setup,
        army: { quati: 30, sagui: 20, caititu: 4, morcega: 2, jabuti: 1 },
        heroes: { capivara: 5, gaviao: 5 },
        spells: { chuva: 1, tambor: 1, raio: 1 },
      };
      const cmds: ReinosCommand[] = [
        ...Array.from({ length: 57 }, (_, i) =>
          drop(
            i < 30
              ? 'quati'
              : i < 50
                ? 'sagui'
                : i < 54
                  ? 'caititu'
                  : i < 56
                    ? 'morcega'
                    : 'jabuti',
            i * 3,
            1 + (i % 20),
            1,
          ),
        ),
        { k: 'hero', id: 'capivara', t: 180, x: 500, y: 100 },
        { k: 'hero', id: 'gaviao', t: 181, x: 600, y: 100 },
        { k: 'spell', id: 'tambor', t: 200, x: 1500, y: 1500 },
        { k: 'spell', id: 'raio', t: 210, x: 2000, y: 2000 },
        { k: 'ability', id: 'capivara', t: 300 },
        { k: 'ability', id: 'gaviao', t: 320 },
      ];
      const [p, q] = [play(s, cmds), play(s, cmds)];
      expect([p.tick, p.stars, p.destruction, p.loot]).toEqual([
        q.tick,
        q.stars,
        q.destruction,
        q.loot,
      ]);
      expect(p.destruction).toBeGreaterThan(0);
    }
  });

  it('todo guerreiro derruba uma vila indefesa (menos o curandeiro)', () => {
    for (const id of REINOS_TROOP_IDS) {
      if (REINOS_TROOPS[id].target === 'ally') continue;
      const n = id === 'caititu' ? 130 : 10;
      const sim = play(
        setup({ army: { [id]: n } }),
        Array.from({ length: n }, (_, i) => drop(id, i, 1 + (i % 10), 1)),
      );
      expect({ id, stars: sim.stars }).toEqual({ id, stars: 3 });
    }
  });

  it('cerca segura quem é do chão; saltador e voador passam', () => {
    const ring: ReturnType<typeof b>[] = [];
    for (let i = 0; i < 8; i++)
      ring.push(
        b('hedge', 17 + i, 17),
        b('hedge', 17 + i, 24),
        ...(i > 0 && i < 7
          ? [b('hedge', 17, 17 + i), b('hedge', 24, 17 + i)]
          : []),
      );
    const time = (id: ReinosTroopId) => {
      const s = setup({
        buildings: [b('tree', 19, 19), ...ring],
        army: { [id]: 1 },
      });
      const sim = new ReinosBattleSim(s);
      sim.queue(drop(id, 0, 20, 10));
      while (sim.buildings[0].hp === sim.buildings[0].maxHp && !sim.ended)
        sim.step();
      const broken = sim.buildings.some((o) => o.type === 'hedge' && o.hp <= 0);
      return { broken };
    };
    expect(time('quati').broken).toBe(true);
    expect(time('lobo').broken).toBe(false);
    expect(time('arara').broken).toBe(false);
  });

  it('ignora tropa que não existe e lugar proibido', () => {
    const sim = play(setup({ army: { quati: 1 } }), [
      drop('sagui', 0, 1, 1),
      drop('quati', 0, 20, 20),
      { k: 'end', t: 5 },
    ]);
    expect(sim.used).toEqual({});
    expect(sim.army.quati).toBe(1);
  });

  it('defesa mata, aliados saltam da casa e a batalha acaba sem tropas', () => {
    const sim = play(
      setup({
        buildings: [
          b('tree', 19, 19, 8),
          b('sling', 15, 15, 8),
          b('ally_house', 24, 19, 2),
        ],
        army: { quati: 2 },
        garrison: [{ troop: 'sagui', level: 1 }],
      }),
      [drop('quati', 0, 13, 13), drop('quati', 0, 12, 12)],
    );
    expect(sim.stars).toBe(0);
    expect(sim.tick).toBeLessThan(REINOS_BATTLE_TICKS);
    expect(sim.garrisonLeft()).toHaveLength(1);
  });

  it('simular o pior caso cabe no orçamento do servidor', () => {
    const foe = wildOpponent(8, 0, seeded(3));
    const n = 165;
    const started = performance.now();
    play(
      { ...foe.setup, army: { quati: n } },
      Array.from({ length: n }, (_, i) => drop('quati', i * 2, i % 40, 1)),
    );
    expect(performance.now() - started).toBeLessThan(2500);
  });
});

describe('aldeia selvagem', () => {
  it('é legal, respeita limites e tem saque', () => {
    for (let tree = 1; tree <= 8; tree++)
      for (let seed = 1; seed < 6; seed++) {
        const foe = wildOpponent(tree, 0, seeded(seed * 97));
        const seen = new Set<number>();
        for (const o of foe.setup.buildings) {
          const size = REINOS_BUILDINGS[o.type].size;
          for (let y = o.y; y < o.y + size; y++)
            for (let x = o.x; x < o.x + size; x++) {
              expect(seen.has(y * 42 + x)).toBe(false);
              seen.add(y * 42 + x);
            }
        }
        expect(
          foe.setup.buildings.filter((o) => o.type === 'tree'),
        ).toHaveLength(1);
        expect(foe.loot.amber).toBeGreaterThan(0);
      }
  });
});

describe('saque e troféus', () => {
  it('vila bem mais fraca rende menos', () => {
    const v = newVillage(0);
    const sum = (tree: number) =>
      fortOf(v, 1_800_000, tree).buildings.reduce(
        (n, o) => n + (o.loot?.amber ?? 0),
        0,
      );
    expect(sum(1)).toBeGreaterThan(sum(3));
  });
  it('vencer alguém mais forte vale mais', () => {
    expect(trophyDelta(3, trophyStakes(0, 300))).toBeGreaterThan(
      trophyDelta(3, trophyStakes(300, 0)),
    );
    expect(trophyDelta(0, trophyStakes(0, 0))).toBe(-16);
  });
});
