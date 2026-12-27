import {
  REINOS_BORDER,
  REINOS_BUILDING_TYPES,
  REINOS_BUILDINGS,
  REINOS_MAP,
  REINOS_PRODUCERS,
  REINOS_THEME_IDS,
  reinosCanPlace,
  reinosCaps,
  reinosLevelOf,
  reinosPending,
  type ReinosBattleSetup,
  type ReinosBuilding,
  type ReinosBuildingType,
  type ReinosLoot,
  type ReinosOpponent,
} from '../../contracts';
import type { RandomInt } from '../../core/random';
import { readyHeroes, type Village } from './village';

const NO_LOOT: ReinosLoot = { amber: 0, sap: 0, moon: 0 };
const RESOURCES = ['amber', 'sap', 'moon'] as const;
const STORES: Record<(typeof RESOURCES)[number], ReinosBuildingType> = {
  amber: 'amber_vault',
  sap: 'sap_barrel',
  moon: 'moon_jar',
};

export type Fort = Pick<
  ReinosBattleSetup,
  'buildings' | 'garrison' | 'defenders'
>;
export type Force = Pick<
  ReinosBattleSetup,
  'army' | 'spells' | 'spellLevel' | 'troopLevels' | 'heroes'
>;
export const NO_FORCE: Force = {
  army: {},
  spells: {},
  spellLevel: 1,
  troopLevels: {},
  heroes: {},
};

export function forceOf(v: Village, now: number): Force {
  return {
    army: { ...v.state.army },
    spells: { ...v.state.spells },
    spellLevel: Math.max(1, reinosLevelOf(v.state.buildings, 'lab')),
    troopLevels: { ...v.state.troops },
    heroes: readyHeroes(v, now),
  };
}

/** Atacar vila bem mais fraca rende menos (evita bater em iniciante). */
function lootFactor(attackerTree: number, defenderTree: number): number {
  const gap = attackerTree - defenderTree;
  return gap <= 0 ? 1 : ([0.8, 0.5, 0.25][gap - 1] ?? 0.05);
}

/**
 * Congela a vila para a batalha. Com `attackerTree`, distribui o saque: 20% do que
 * está guardado (depósitos e Árvore-Mãe) e 50% do que está parado nos coletores.
 */
export function fortOf(v: Village, now: number, attackerTree?: number): Fort {
  const { buildings, garrison, heroes } = v.state;
  const factor =
    attackerTree === undefined
      ? 0
      : lootFactor(attackerTree, reinosLevelOf(buildings, 'tree'));
  const share = { ...NO_LOOT };
  for (const r of RESOURCES) {
    const holders = buildings.filter(
      (b) => b.type === 'tree' || (b.type === STORES[r] && b.level > 0),
    ).length;
    share[r] = Math.floor((v.wallet[r] * 0.2 * factor) / holders);
  }
  return {
    buildings: buildings.map((b) => {
      const loot = { ...NO_LOOT };
      for (const r of RESOURCES)
        if (b.type === 'tree' || (b.type === STORES[r] && b.level > 0))
          loot[r] = share[r];
      const producer = REINOS_PRODUCERS[b.type];
      if (producer && b.since !== undefined)
        loot[producer.resource] = Math.floor(
          reinosPending(b.type, b.level, b.since, now) * 0.5 * factor,
        );
      const base = { type: b.type, level: b.level, x: b.x, y: b.y };
      return RESOURCES.some((r) => loot[r] > 0) ? { ...base, loot } : base;
    }),
    garrison: [...garrison],
    defenders: Object.fromEntries(
      Object.entries(heroes)
        .filter(([, h]) => h.level > 0 && h.endsAt === undefined)
        .map(([id, h]) => [id, h.level]),
    ),
  };
}
export function totalLoot(fort: Pick<Fort, 'buildings'>): ReinosLoot {
  const total = { ...NO_LOOT };
  for (const { loot } of fort.buildings)
    if (loot) for (const r of RESOURCES) total[r] += loot[r];
  return total;
}

const WILD_NAMES = [
  'Toca dos Cupins',
  'Brejo do Jacaré',
  'Morro da Cotia',
  'Vale das Saúvas',
  'Barranco do Teiú',
  'Mangue do Guará',
  'Serra da Jaguatirica',
  'Várzea da Garça',
  'Gruta do Bacurau',
  'Capão do Ouriço',
];

/** Aldeia selvagem: plausível para o nível da Árvore-Mãe, sempre diferente. */
export function wildBuildings(tree: number, random: RandomInt) {
  const placed: ReinosBuilding[] = [];
  let id = 1;
  const put = (type: ReinosBuildingType, x: number, y: number): boolean => {
    if (!reinosCanPlace(placed, type, x, y)) return false;
    const level =
      type === 'tree' ? tree : Math.max(1, tree - random(0, tree > 2 ? 3 : 2));
    placed.push({
      id: id++,
      type,
      level: Math.min(level, REINOS_BUILDINGS[type].maxLevel),
      x,
      y,
    });
    return true;
  };
  // Muro quadrado em volta do miolo, com o tamanho que a cota de cerca permite.
  const hedges = REINOS_BUILDINGS.hedge.counts[tree - 1];
  const side = Math.min(20, Math.floor(hedges / 4) + 1);
  const x0 = Math.floor((REINOS_MAP - side) / 2) + random(-2, 3);
  const y0 = Math.floor((REINOS_MAP - side) / 2) + random(-2, 3);
  const mid = (o: number) => o + Math.floor(side / 2) - 2;
  put('tree', mid(x0), mid(y0));
  if (side >= 6)
    for (let i = 0; i < side - 1; i++) {
      put('hedge', x0 + i, y0);
      put('hedge', x0 + side - 1, y0 + i);
      put('hedge', x0 + side - 1 - i, y0 + side - 1);
      put('hedge', x0, y0 + side - 1 - i);
    }
  const order: ReinosBuildingType[] = [
    'totem',
    'moon_jar',
    'amber_vault',
    'sap_barrel',
    'hive',
    'roost',
    'sling',
    ...REINOS_BUILDING_TYPES.filter((t) =>
      ['resource', 'army'].includes(REINOS_BUILDINGS[t].category),
    ).filter((t) => !['moon_jar', 'amber_vault', 'sap_barrel'].includes(t)),
  ];
  const cx = x0 + side / 2;
  const cy = y0 + side / 2;
  const cells: { x: number; y: number; d: number }[] = [];
  for (let y = REINOS_BORDER; y < REINOS_MAP - REINOS_BORDER; y++)
    for (let x = REINOS_BORDER; x < REINOS_MAP - REINOS_BORDER; x++)
      cells.push({
        x,
        y,
        d: (x + 1 - cx) ** 2 + (y + 1 - cy) ** 2 + random(0, 14),
      });
  cells.sort((a, b) => a.d - b.d);
  for (const type of order)
    for (let n = 0; n < REINOS_BUILDINGS[type].counts[tree - 1]; n++) {
      // Primeiro com um respiro em volta, depois onde couber.
      const size = REINOS_BUILDINGS[type].size;
      const roomy = cells.find(
        (c) =>
          reinosCanPlace(placed, type, c.x, c.y) &&
          placed.every((b) => {
            if (b.type === 'hedge') return true;
            const s = REINOS_BUILDINGS[b.type].size;
            return (
              c.x + size < b.x ||
              b.x + s < c.x ||
              c.y + size < b.y ||
              b.y + s < c.y
            );
          }),
      );
      const spot =
        roomy ?? cells.find((c) => reinosCanPlace(placed, type, c.x, c.y));
      if (spot) put(type, spot.x, spot.y);
    }
  return placed;
}

export function wildOpponent(
  tree: number,
  trophies: number,
  random: RandomInt,
  name = WILD_NAMES[random(0, WILD_NAMES.length)],
): ReinosOpponent {
  const buildings = wildBuildings(tree, random);
  const caps = reinosCaps(buildings);
  const fill = () => random(25, 60) / 100;
  const wallet = {
    amber: Math.floor(caps.amber * fill()),
    sap: Math.floor(caps.sap * fill()),
    moon: Math.floor(caps.moon * fill()),
    crystals: 0,
  };
  const fort = fortOf(
    { wallet, xp: 0, state: { buildings, garrison: [], heroes: {} } } as never,
    0,
    tree,
  );
  return {
    userId: null,
    name,
    trophies,
    tree,
    clan: null,
    theme: REINOS_THEME_IDS[random(0, REINOS_THEME_IDS.length)],
    setup: { ...NO_FORCE, ...fort },
    loot: totalLoot(fort),
    ...trophyStakes(trophies, trophies),
  };
}

/** Quem vence alguém mais forte ganha mais. Valores para 3 estrelas / derrota. */
export function trophyStakes(mine: number, theirs: number) {
  const edge = Math.max(-12, Math.min(12, Math.round((theirs - mine) / 25)));
  return { winTrophies: 24 + edge, loseTrophies: 16 - edge };
}
export function trophyDelta(
  stars: number,
  stakes: { winTrophies: number; loseTrophies: number },
): number {
  return stars === 0
    ? -stakes.loseTrophies
    : Math.round((stakes.winTrophies * stars) / 3);
}
