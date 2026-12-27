import { z } from 'zod';

// ---------------------------------------------------------------------------
// Reinos da Mata: cada jogador governa uma clareira encantada habitada por
// bichos da mata. Este arquivo é a FONTE DO BALANCEAMENTO (custos, tempos,
// atributos) e o contrato do namespace /reinos. Tudo aqui é puro e roda igual
// no servidor (autoridade) e no cliente (só para exibir).
// ---------------------------------------------------------------------------

export const REINOS_NAMESPACE = '/reinos';
/** Lado do mapa em casas; a construção fica dentro da borda. */
export const REINOS_MAP = 42;
export const REINOS_BORDER = 3;
export const REINOS_MAX_TREE = 8;

export const REINOS_RESOURCES = ['amber', 'sap', 'moon', 'crystals'] as const;
export type ReinosResource = (typeof REINOS_RESOURCES)[number];
export type ReinosWallet = Record<ReinosResource, number>;
export type ReinosLoot = { amber: number; sap: number; moon: number };

export const REINOS_RESOURCE_NAMES: Record<ReinosResource, string> = {
  amber: 'Âmbar',
  sap: 'Seiva',
  moon: 'Luar',
  crystals: 'Cristais',
};

/** base * factor^(level-1) só com multiplicação: idêntico em qualquer navegador (Math.pow não garante). */
export function reinosGrow(base: number, factor: number, level: number) {
  let value = base;
  for (let i = 1; i < level; i++) value *= factor;
  return value;
}
/** Arredonda para 2 algarismos significativos (preços legíveis). */
function pretty(value: number): number {
  let unit = 1;
  while (value / unit >= 100) unit *= 10;
  return Math.round(value / unit) * unit;
}

// ----- Construções ---------------------------------------------------------

export const REINOS_BUILDING_TYPES = [
  'tree',
  'amber_mine',
  'amber_vault',
  'sap_well',
  'sap_barrel',
  'moon_flower',
  'moon_jar',
  'den',
  'camp',
  'lab',
  'altar',
  'ally_house',
  'hut',
  'sling',
  'roost',
  'hive',
  'totem',
  'hedge',
] as const;
export type ReinosBuildingType = (typeof REINOS_BUILDING_TYPES)[number];
export type ReinosCategory = 'core' | 'resource' | 'army' | 'defense' | 'wall';

export interface ReinosBuildingSpec {
  name: string;
  description: string;
  category: ReinosCategory;
  size: number;
  pay: ReinosResource;
  cost: number;
  costGrowth: number;
  /** Segundos do nível 1 e fator por nível. */
  time: number;
  timeGrowth: number;
  hp: number;
  hpGrowth: number;
  maxLevel: number;
  /** Quantas cabem na vila por nível da Árvore-Mãe (índice 0 = nível 1). */
  counts: readonly number[];
}

export const REINOS_BUILDINGS: Record<ReinosBuildingType, ReinosBuildingSpec> =
  {
    tree: {
      name: 'Árvore-Mãe',
      description:
        'Coração do reino. Cada nível libera construções e níveis novos.',
      category: 'core',
      size: 4,
      pay: 'amber',
      cost: 400,
      costGrowth: 2.5,
      time: 20,
      timeGrowth: 4.2,
      hp: 1500,
      hpGrowth: 1.32,
      maxLevel: 8,
      counts: [1, 1, 1, 1, 1, 1, 1, 1],
    },
    amber_mine: {
      name: 'Garimpo de Âmbar',
      description: 'Formigas garimpam âmbar o dia todo. Toque para recolher.',
      category: 'resource',
      size: 3,
      pay: 'sap',
      cost: 150,
      costGrowth: 2.1,
      time: 8,
      timeGrowth: 3.1,
      hp: 380,
      hpGrowth: 1.2,
      maxLevel: 8,
      counts: [1, 2, 3, 4, 4, 5, 5, 6],
    },
    amber_vault: {
      name: 'Cofre de Âmbar',
      description: 'Aumenta quanto âmbar você consegue guardar.',
      category: 'resource',
      size: 3,
      pay: 'sap',
      cost: 250,
      costGrowth: 2.1,
      time: 10,
      timeGrowth: 3.1,
      hp: 520,
      hpGrowth: 1.25,
      maxLevel: 8,
      counts: [1, 1, 1, 2, 2, 2, 3, 3],
    },
    sap_well: {
      name: 'Poço de Seiva',
      description: 'Puxa seiva das raízes. Toque para recolher.',
      category: 'resource',
      size: 3,
      pay: 'amber',
      cost: 150,
      costGrowth: 2.1,
      time: 8,
      timeGrowth: 3.1,
      hp: 380,
      hpGrowth: 1.2,
      maxLevel: 8,
      counts: [1, 2, 3, 4, 4, 5, 5, 6],
    },
    sap_barrel: {
      name: 'Tonel de Seiva',
      description: 'Aumenta quanta seiva você consegue guardar.',
      category: 'resource',
      size: 3,
      pay: 'amber',
      cost: 250,
      costGrowth: 2.1,
      time: 10,
      timeGrowth: 3.1,
      hp: 520,
      hpGrowth: 1.25,
      maxLevel: 8,
      counts: [1, 1, 1, 2, 2, 2, 3, 3],
    },
    moon_flower: {
      name: 'Flor do Luar',
      description: 'Desabrocha à noite e destila luar, a essência mais rara.',
      category: 'resource',
      size: 3,
      pay: 'sap',
      cost: 1500,
      costGrowth: 1.8,
      time: 60,
      timeGrowth: 2.4,
      hp: 420,
      hpGrowth: 1.2,
      maxLevel: 8,
      counts: [0, 0, 0, 1, 1, 2, 2, 3],
    },
    moon_jar: {
      name: 'Jarro de Luar',
      description: 'Guarda o luar colhido.',
      category: 'resource',
      size: 2,
      pay: 'sap',
      cost: 2000,
      costGrowth: 1.8,
      time: 60,
      timeGrowth: 2.4,
      hp: 560,
      hpGrowth: 1.22,
      maxLevel: 8,
      counts: [0, 0, 0, 1, 1, 1, 1, 1],
    },
    den: {
      name: 'Toca de Treino',
      description: 'Treina a bicharada. Cada nível libera guerreiros novos.',
      category: 'army',
      size: 3,
      pay: 'sap',
      cost: 200,
      costGrowth: 2.3,
      time: 10,
      timeGrowth: 3.3,
      hp: 480,
      hpGrowth: 1.2,
      maxLevel: 8,
      counts: [1, 1, 1, 1, 1, 1, 1, 1],
    },
    camp: {
      name: 'Acampamento',
      description: 'Onde o exército descansa. Mais nível, mais vagas.',
      category: 'army',
      size: 4,
      pay: 'sap',
      cost: 200,
      costGrowth: 2.4,
      time: 10,
      timeGrowth: 3.3,
      hp: 300,
      hpGrowth: 1.15,
      maxLevel: 8,
      counts: [1, 1, 2, 2, 2, 3, 3, 3],
    },
    lab: {
      name: 'Oficina de Ervas',
      description: 'Evolui os guerreiros e prepara os encantos de batalha.',
      category: 'army',
      size: 3,
      pay: 'sap',
      cost: 600,
      costGrowth: 2.1,
      time: 30,
      timeGrowth: 2.9,
      hp: 500,
      hpGrowth: 1.2,
      maxLevel: 8,
      counts: [0, 1, 1, 1, 1, 1, 1, 1],
    },
    altar: {
      name: 'Altar dos Guardiões',
      description: 'Desperta os heróis da mata, que atacam e defendem o reino.',
      category: 'army',
      size: 3,
      pay: 'sap',
      cost: 5000,
      costGrowth: 1.75,
      time: 300,
      timeGrowth: 1.9,
      hp: 700,
      hpGrowth: 1.2,
      maxLevel: 8,
      counts: [0, 0, 0, 1, 1, 1, 1, 1],
    },
    ally_house: {
      name: 'Casa da Aliança',
      description:
        'Abriga guerreiros doados pelo clã, que saltam para defender a vila.',
      category: 'army',
      size: 3,
      pay: 'amber',
      cost: 900,
      costGrowth: 2.1,
      time: 45,
      timeGrowth: 2.8,
      hp: 900,
      hpGrowth: 1.22,
      maxLevel: 8,
      counts: [0, 1, 1, 1, 1, 1, 1, 1],
    },
    hut: {
      name: 'Casa do João-de-Barro',
      description: 'Cada joão-de-barro toca uma obra por vez.',
      category: 'core',
      size: 2,
      pay: 'crystals',
      cost: 0,
      costGrowth: 1,
      time: 0,
      timeGrowth: 1,
      hp: 250,
      hpGrowth: 1,
      maxLevel: 1,
      counts: [4, 4, 4, 4, 4, 4, 4, 4],
    },
    sling: {
      name: 'Atiradeira de Coco',
      description: 'Arremessa cocos em quem vem pelo chão. Não alcança o céu.',
      category: 'defense',
      size: 3,
      pay: 'amber',
      cost: 220,
      costGrowth: 2.2,
      time: 12,
      timeGrowth: 3.2,
      hp: 460,
      hpGrowth: 1.22,
      maxLevel: 8,
      counts: [1, 2, 2, 3, 3, 4, 4, 5],
    },
    roost: {
      name: 'Poleiro de Vigia',
      description: 'Tucanos de pontaria afiada. Acertam terra e ar.',
      category: 'defense',
      size: 3,
      pay: 'amber',
      cost: 400,
      costGrowth: 2.15,
      time: 20,
      timeGrowth: 3.1,
      hp: 420,
      hpGrowth: 1.22,
      maxLevel: 8,
      counts: [0, 1, 2, 2, 3, 3, 4, 5],
    },
    hive: {
      name: 'Vespeiro',
      description: 'Enxame furioso que só persegue quem voa.',
      category: 'defense',
      size: 3,
      pay: 'amber',
      cost: 1200,
      costGrowth: 1.9,
      time: 60,
      timeGrowth: 2.7,
      hp: 480,
      hpGrowth: 1.22,
      maxLevel: 8,
      counts: [0, 0, 1, 1, 2, 2, 3, 3],
    },
    totem: {
      name: 'Totem do Trovão',
      description: 'Descarga em área: ótimo contra bandos, na terra e no ar.',
      category: 'defense',
      size: 2,
      pay: 'amber',
      cost: 3000,
      costGrowth: 1.8,
      time: 120,
      timeGrowth: 2.4,
      hp: 520,
      hpGrowth: 1.22,
      maxLevel: 8,
      counts: [0, 0, 0, 1, 2, 2, 3, 4],
    },
    hedge: {
      name: 'Cerca Viva',
      description: 'Espinheiro que segura o avanço de quem vem pelo chão.',
      category: 'wall',
      size: 1,
      pay: 'amber',
      cost: 20,
      costGrowth: 2.4,
      time: 0,
      timeGrowth: 1,
      hp: 300,
      hpGrowth: 1.42,
      maxLevel: 8,
      counts: [16, 40, 60, 80, 100, 125, 150, 175],
    },
  };

/** Nível da Árvore-Mãe em que a construção aparece. */
export function reinosUnlockTree(type: ReinosBuildingType): number {
  return REINOS_BUILDINGS[type].counts.findIndex((n) => n > 0) + 1;
}
/** Nível da Árvore-Mãe exigido para deixar a construção no nível `level`. */
export function reinosTreeNeeded(
  type: ReinosBuildingType,
  level: number,
): number {
  if (type === 'tree') return level - 1;
  if (type === 'hut') return 1;
  return Math.max(reinosUnlockTree(type), level);
}
/** Casas extras de joão-de-barro custam cristais (a 1ª e a 2ª vêm com a vila). */
export const REINOS_HUT_PRICES = [0, 0, 150, 400] as const;

export function reinosBuildCost(
  type: ReinosBuildingType,
  level: number,
  owned = 0,
): { pay: ReinosResource; amount: number; seconds: number; xp: number } {
  const s = REINOS_BUILDINGS[type];
  if (type === 'hut')
    return {
      pay: 'crystals',
      amount: REINOS_HUT_PRICES[owned] ?? 0,
      seconds: 0,
      xp: 20,
    };
  const seconds = Math.round(reinosGrow(s.time, s.timeGrowth, level));
  return {
    pay: s.pay,
    amount: pretty(reinosGrow(s.cost, s.costGrowth, level)),
    seconds,
    xp: type === 'hedge' ? 1 : 4 + Math.floor(Math.sqrt(seconds)),
  };
}
export function reinosBuildingHp(type: ReinosBuildingType, level: number) {
  const s = REINOS_BUILDINGS[type];
  return Math.round(reinosGrow(s.hp, s.hpGrowth, Math.max(1, level)));
}

export const REINOS_PRODUCERS: Partial<
  Record<
    ReinosBuildingType,
    { resource: 'amber' | 'sap' | 'moon'; perHour: number; growth: number }
  >
> = {
  amber_mine: { resource: 'amber', perHour: 700, growth: 1.5 },
  sap_well: { resource: 'sap', perHour: 700, growth: 1.5 },
  moon_flower: { resource: 'moon', perHour: 25, growth: 1.35 },
};
/** O coletor enche em 8 horas e para. */
export const REINOS_PRODUCER_HOURS = 8;
export function reinosPerHour(type: ReinosBuildingType, level: number): number {
  const p = REINOS_PRODUCERS[type];
  return p && level > 0
    ? Math.round(reinosGrow(p.perHour, p.growth, level))
    : 0;
}
export function reinosPending(
  type: ReinosBuildingType,
  level: number,
  since: number,
  now: number,
): number {
  const hours = Math.min(
    REINOS_PRODUCER_HOURS,
    Math.max(0, now - since) / 3_600_000,
  );
  return Math.floor(reinosPerHour(type, level) * hours);
}

/** Quanto cada construção acrescenta ao limite guardado. */
export function reinosStorage(
  type: ReinosBuildingType,
  level: number,
): ReinosLoot {
  const none = { amber: 0, sap: 0, moon: 0 };
  if (level < 1) return none;
  if (type === 'tree') {
    const base = 1500 * 2 ** (level - 1);
    return { amber: base, sap: base, moon: level >= 4 ? 300 : 0 };
  }
  if (type === 'amber_vault')
    return { ...none, amber: 2000 * 2 ** (level - 1) };
  if (type === 'sap_barrel') return { ...none, sap: 2000 * 2 ** (level - 1) };
  if (type === 'moon_jar') return { ...none, moon: 500 * 2 ** (level - 1) };
  return none;
}
export function reinosCaps(
  buildings: readonly { type: ReinosBuildingType; level: number }[],
): ReinosLoot {
  const caps = { amber: 0, sap: 0, moon: 0 };
  for (const b of buildings) {
    const s = reinosStorage(b.type, b.level);
    caps.amber += s.amber;
    caps.sap += s.sap;
    caps.moon += s.moon;
  }
  return caps;
}
export const reinosCampSpace = (level: number) =>
  level > 0 ? 15 + 5 * level : 0;
export const reinosGarrisonSpace = (level: number) => level * 5;
export const reinosSpellSpace = (labLevel: number) =>
  labLevel > 0 ? Math.min(4, 1 + Math.floor(labLevel / 2)) : 0;

export interface ReinosDefenseSpec {
  damage: number;
  growth: number;
  /** Ticks (50 ms) entre disparos. */
  every: number;
  range: number;
  splash: number;
  ground: boolean;
  air: boolean;
}
export const REINOS_DEFENSES: Partial<
  Record<ReinosBuildingType, ReinosDefenseSpec>
> = {
  sling: {
    damage: 13,
    growth: 1.25,
    every: 18,
    range: 8,
    splash: 0,
    ground: true,
    air: false,
  },
  roost: {
    damage: 10,
    growth: 1.25,
    every: 16,
    range: 9,
    splash: 0,
    ground: true,
    air: true,
  },
  hive: {
    damage: 70,
    growth: 1.22,
    every: 24,
    range: 9,
    splash: 0,
    ground: false,
    air: true,
  },
  totem: {
    damage: 17,
    growth: 1.25,
    every: 26,
    range: 6.5,
    splash: 1.4,
    ground: true,
    air: true,
  },
};

// ----- Guerreiros ----------------------------------------------------------

export const REINOS_TROOP_IDS = [
  'quati',
  'sagui',
  'tatu',
  'guaxinim',
  'caititu',
  'urubu',
  'sapo',
  'beijaflor',
  'lobo',
  'arara',
  'onca',
  'jabuti',
  'morcega',
] as const;
export type ReinosTroopId = (typeof REINOS_TROOP_IDS)[number];
/** Crias que só nascem em batalha. */
export type ReinosSpawnId = 'morceguinho' | 'jabutinho';
export type ReinosTarget = 'any' | 'defense' | 'resource' | 'wall' | 'ally';

export interface ReinosUnitSpec {
  name: string;
  description: string;
  hp: number;
  /** Dano por golpe (cura por pulso no beija-flor). */
  damage: number;
  every: number;
  /** Casas por segundo. */
  speed: number;
  range: number;
  splash: number;
  target: ReinosTarget;
  flying: boolean;
  hitsAir: boolean;
}
export interface ReinosTroopSpec extends ReinosUnitSpec {
  /** Nível da Toca que libera. */
  den: number;
  space: number;
  pay: 'sap' | 'moon';
  cost: number;
  /** Segundos de treino por unidade. */
  time: number;
}

const MELEE = 0.95;
export const REINOS_TROOPS: Record<ReinosTroopId, ReinosTroopSpec> = {
  quati: {
    name: 'Quati Brigão',
    description: 'Barato, valente e sempre em bando. Ataca o que vê primeiro.',
    den: 1,
    space: 1,
    pay: 'sap',
    cost: 20,
    time: 4,
    hp: 62,
    damage: 10,
    every: 18,
    speed: 2.2,
    range: MELEE,
    splash: 0,
    target: 'any',
    flying: false,
    hitsAir: false,
  },
  sagui: {
    name: 'Sagui Estilingueiro',
    description: 'Atira sementes de longe, na terra e no ar. Pele fina.',
    den: 1,
    space: 1,
    pay: 'sap',
    cost: 35,
    time: 5,
    hp: 28,
    damage: 9,
    every: 18,
    speed: 2.5,
    range: 3.8,
    splash: 0,
    target: 'any',
    flying: false,
    hitsAir: true,
  },
  tatu: {
    name: 'Tatu Bolão',
    description: 'Rola direto para as defesas e aguenta pancada pelos outros.',
    den: 2,
    space: 5,
    pay: 'sap',
    cost: 180,
    time: 18,
    hp: 430,
    damage: 26,
    every: 38,
    speed: 1.5,
    range: MELEE,
    splash: 0,
    target: 'defense',
    flying: false,
    hitsAir: false,
  },
  guaxinim: {
    name: 'Mão-Pelada',
    description: 'Ligeiro e larápio: dano dobrado em cofres e coletores.',
    den: 2,
    space: 1,
    pay: 'sap',
    cost: 30,
    time: 5,
    hp: 36,
    damage: 11,
    every: 18,
    speed: 3.8,
    range: MELEE,
    splash: 0,
    target: 'resource',
    flying: false,
    hitsAir: false,
  },
  caititu: {
    name: 'Caititu Arrombador',
    description: 'Investe contra a cerca viva e abre caminho num estouro só.',
    den: 3,
    space: 2,
    pay: 'sap',
    cost: 120,
    time: 12,
    hp: 45,
    damage: 14,
    every: 10,
    speed: 3.1,
    range: MELEE,
    splash: 1.6,
    target: 'wall',
    flying: false,
    hitsAir: false,
  },
  urubu: {
    name: 'Urubu Bombardeiro',
    description: 'Voa devagar e larga cabaças pesadas em cima das defesas.',
    den: 3,
    space: 5,
    pay: 'sap',
    cost: 320,
    time: 22,
    hp: 230,
    damage: 105,
    every: 58,
    speed: 1.3,
    range: 0.6,
    splash: 1.2,
    target: 'defense',
    flying: true,
    hitsAir: false,
  },
  sapo: {
    name: 'Sapo Feiticeiro',
    description: 'Cospe bolhas de brejo que estouram em área.',
    den: 4,
    space: 4,
    pay: 'sap',
    cost: 420,
    time: 22,
    hp: 105,
    damage: 58,
    every: 28,
    speed: 2,
    range: 3.4,
    splash: 0.9,
    target: 'any',
    flying: false,
    hitsAir: true,
  },
  beijaflor: {
    name: 'Beija-Flor Curandeiro',
    description: 'Não ataca: segue os guerreiros de terra curando em volta.',
    den: 5,
    space: 12,
    pay: 'sap',
    cost: 1400,
    time: 50,
    hp: 520,
    damage: 26,
    every: 14,
    speed: 2,
    range: 4,
    splash: 1.8,
    target: 'ally',
    flying: true,
    hitsAir: false,
  },
  lobo: {
    name: 'Lobo-Guará Saltador',
    description: 'Pernas compridas: salta a cerca e cai em cima das defesas.',
    den: 5,
    space: 5,
    pay: 'moon',
    cost: 12,
    time: 22,
    hp: 300,
    damage: 62,
    every: 20,
    speed: 3,
    range: MELEE,
    splash: 0,
    target: 'defense',
    flying: false,
    hitsAir: false,
  },
  arara: {
    name: 'Arara de Fogo',
    description: 'Realeza dos céus: resistente e com sopro que queima em área.',
    den: 6,
    space: 18,
    pay: 'sap',
    cost: 3200,
    time: 80,
    hp: 1750,
    damage: 165,
    every: 25,
    speed: 1.9,
    range: 2.4,
    splash: 0.8,
    target: 'any',
    flying: true,
    hitsAir: true,
  },
  onca: {
    name: 'Onça Couraçada',
    description: 'Lenta e blindada, derruba quase tudo com duas patadas.',
    den: 7,
    space: 22,
    pay: 'sap',
    cost: 4200,
    time: 100,
    hp: 2900,
    damage: 520,
    every: 36,
    speed: 1.9,
    range: MELEE,
    splash: 0,
    target: 'any',
    flying: false,
    hitsAir: false,
  },
  jabuti: {
    name: 'Jabuti Ancião',
    description: 'Muralha ambulante. Quando cai, vira dois jabutis menores.',
    den: 7,
    space: 25,
    pay: 'moon',
    cost: 90,
    time: 100,
    hp: 4300,
    damage: 45,
    every: 44,
    speed: 1.2,
    range: MELEE,
    splash: 0,
    target: 'defense',
    flying: false,
    hitsAir: false,
  },
  morcega: {
    name: 'Morcega Xamã',
    description: 'Fica atrás da linha chamando revoadas de morceguinhos.',
    den: 8,
    space: 12,
    pay: 'moon',
    cost: 60,
    time: 70,
    hp: 330,
    damage: 70,
    every: 16,
    speed: 1.7,
    range: 4,
    splash: 0.5,
    target: 'any',
    flying: false,
    hitsAir: true,
  },
};
export const REINOS_SPAWNS: Record<ReinosSpawnId, ReinosUnitSpec> = {
  morceguinho: {
    name: 'Morceguinho',
    description: 'Cria da xamã.',
    hp: 34,
    damage: 13,
    every: 18,
    speed: 3,
    range: 0.7,
    splash: 0,
    target: 'any',
    flying: true,
    hitsAir: true,
  },
  jabutinho: {
    name: 'Jabutinho',
    description: 'Metade de um ancião.',
    hp: 850,
    damage: 22,
    every: 44,
    speed: 1.4,
    range: MELEE,
    splash: 0,
    target: 'defense',
    flying: false,
    hitsAir: false,
  },
};
export const REINOS_TROOP_MAX_LEVEL = 6;
export const REINOS_TROOP_GROWTH = 1.16;
/** Custo e tempo da pesquisa que leva a tropa ao nível `to`; `lab` = nível exigido da oficina. */
export function reinosResearchCost(troop: ReinosTroopId, to: number) {
  const t = REINOS_TROOPS[troop];
  const step = to - 1;
  return {
    pay: t.pay,
    amount:
      t.pay === 'moon'
        ? pretty(reinosGrow(80 + t.space * 6, 1.55, step))
        : pretty(reinosGrow(350 + t.den * 250, 2.3, step)),
    seconds: Math.round(reinosGrow(45 + t.den * 45, 2.8, step)),
    lab: Math.max(to - 1, t.den - 2, 1),
  };
}

// ----- Encantos ------------------------------------------------------------

export const REINOS_SPELL_IDS = ['raio', 'chuva', 'tambor'] as const;
export type ReinosSpellId = (typeof REINOS_SPELL_IDS)[number];
export const REINOS_SPELLS: Record<
  ReinosSpellId,
  {
    name: string;
    description: string;
    lab: number;
    cost: number;
    time: number;
    radius: number;
    /** Ticks de duração (0 = instantâneo). */
    ticks: number;
    power: number;
  }
> = {
  raio: {
    name: 'Raio de Tupã',
    description: 'Descarga instantânea nas construções do alvo.',
    lab: 1,
    cost: 400,
    time: 45,
    radius: 2.2,
    ticks: 0,
    power: 260,
  },
  chuva: {
    name: 'Chuva Mansa',
    description: 'Cura quem estiver embaixo por 10 segundos.',
    lab: 2,
    cost: 550,
    time: 60,
    radius: 4,
    ticks: 200,
    power: 14,
  },
  tambor: {
    name: 'Tambor de Guerra',
    description: 'Mais velocidade e dano na área por 12 segundos.',
    lab: 4,
    cost: 900,
    time: 75,
    radius: 4,
    ticks: 240,
    power: 1.5,
  },
};
export const reinosSpellPower = (id: ReinosSpellId, level: number) =>
  id === 'tambor'
    ? REINOS_SPELLS.tambor.power
    : Math.round(reinosGrow(REINOS_SPELLS[id].power, 1.12, level));

// ----- Heróis --------------------------------------------------------------

export const REINOS_HERO_IDS = ['capivara', 'gaviao'] as const;
export type ReinosHeroId = (typeof REINOS_HERO_IDS)[number];
export const REINOS_HEROES: Record<
  ReinosHeroId,
  ReinosUnitSpec & {
    altar: number;
    ability: string;
    abilityText: string;
  }
> = {
  capivara: {
    name: 'Capitã Capivara',
    description: 'Calma até mexerem com a manada. Vai na frente e não recua.',
    altar: 1,
    ability: 'Calma de Rio',
    abilityText:
      'Por 6 s sofre só um terço do dano e atrai os tiros das defesas por perto.',
    hp: 1500,
    damage: 85,
    every: 24,
    speed: 2,
    range: MELEE,
    splash: 0,
    target: 'any',
    flying: false,
    hitsAir: false,
  },
  gaviao: {
    name: 'Gavião Real',
    description: 'Arqueiro de elite que acerta terra e ar de muito longe.',
    altar: 3,
    ability: 'Revoada de Penas',
    abilityText: 'Dispara penas certeiras nas 6 construções mais próximas.',
    hp: 620,
    damage: 105,
    every: 17,
    speed: 2.3,
    range: 5,
    splash: 0,
    target: 'any',
    flying: false,
    hitsAir: true,
  },
};
export const REINOS_HERO_MAX_LEVEL = 16;
export const REINOS_HERO_GROWTH = 1.08;
/** Custo para o herói chegar ao nível `to` (1 = despertar). Cada nível do altar libera 2. */
export function reinosHeroCost(hero: ReinosHeroId, to: number) {
  return {
    amount: pretty(reinosGrow(hero === 'capivara' ? 150 : 350, 1.38, to)),
    seconds: to === 1 ? 0 : Math.round(reinosGrow(300, 1.5, to - 1)),
    altar: Math.max(REINOS_HEROES[hero].altar, Math.ceil(to / 2)),
  };
}
/** Descanso de um herói que caiu; proporcional à vida perdida. */
export const REINOS_HERO_REST_MS = 10 * 60_000;

// ----- Economia auxiliar ---------------------------------------------------

/** Cristais para terminar algo na hora: barato no curto, caro no longo; últimos 30 s de graça. */
export function reinosRushCost(ms: number): number {
  const minutes = ms / 60_000;
  if (minutes <= 0.5) return 0;
  return Math.max(1, Math.ceil(Math.sqrt(minutes) * 2.2));
}

export const REINOS_THEMES = {
  clareira: { name: 'Clareira', price: 0 },
  ipe: { name: 'Ipê Amarelo', price: 120 },
  igarape: { name: 'Igarapé', price: 160 },
  noite: { name: 'Noite de Vaga-lumes', price: 220 },
} as const;
export type ReinosThemeId = keyof typeof REINOS_THEMES;
export const REINOS_THEME_IDS = Object.keys(REINOS_THEMES) as ReinosThemeId[];
export const REINOS_SHIELD_OFFER = { hours: 12, price: 60 } as const;

/** Nível do jogador a partir do XP acumulado. */
export function reinosPlayerLevel(xp: number): {
  level: number;
  into: number;
  need: number;
} {
  let level = 1;
  let rest = xp;
  while (rest >= level * 30) {
    rest -= level * 30;
    level++;
  }
  return { level, into: rest, need: level * 30 };
}
export const REINOS_CLAN_MAX = 30;
export const reinosClanLevel = (xp: number) =>
  Math.min(10, 1 + Math.floor(Math.sqrt(xp / 100)));

export const REINOS_LEAGUES = [
  { name: 'Semente', min: 0 },
  { name: 'Broto', min: 300 },
  { name: 'Cipó', min: 600 },
  { name: 'Jatobá', min: 1000 },
  { name: 'Sumaúma', min: 1500 },
  { name: 'Lenda da Mata', min: 2200 },
] as const;
export const reinosLeague = (trophies: number) =>
  REINOS_LEAGUES.findLast((l) => trophies >= l.min) ?? REINOS_LEAGUES[0];

// ----- Missões e conquistas -------------------------------------------------

export const REINOS_STATS = [
  'collected',
  'built',
  'trained',
  'attacks',
  'wins',
  'stars',
  'looted',
  'defended',
  'donated',
  'warStars',
  'hedges',
] as const;
export type ReinosStat = (typeof REINOS_STATS)[number];

export interface ReinosGoal {
  id: string;
  name: string;
  stat: ReinosStat;
  goal: number;
  crystals: number;
  xp: number;
}
const goal = (
  id: string,
  name: string,
  stat: ReinosStat,
  target: number,
  crystals: number,
  xp: number,
): ReinosGoal => ({ id, name, stat, goal: target, crystals, xp });

export const REINOS_DAILY: readonly ReinosGoal[] = [
  goal('d_collect', 'Recolha 1.000 de recursos', 'collected', 1000, 5, 10),
  goal('d_train', 'Treine 20 guerreiros', 'trained', 20, 5, 10),
  goal('d_attack', 'Faça 2 invasões', 'attacks', 2, 8, 15),
  goal('d_stars', 'Conquiste 3 estrelas', 'stars', 3, 10, 20),
];
export const REINOS_WEEKLY: readonly ReinosGoal[] = [
  goal('w_wins', 'Vença 10 invasões', 'wins', 10, 40, 80),
  goal('w_loot', 'Saqueie 20.000 de recursos', 'looted', 20000, 40, 80),
  goal('w_donate', 'Doe 20 guerreiros ao clã', 'donated', 20, 30, 60),
  goal('w_build', 'Conclua 10 obras', 'built', 10, 30, 60),
];
export const REINOS_ACHIEVEMENTS: readonly ReinosGoal[] = [
  goal('a_built1', 'Mestre de Obras I', 'built', 10, 20, 30),
  goal('a_built2', 'Mestre de Obras II', 'built', 60, 60, 120),
  goal('a_built3', 'Mestre de Obras III', 'built', 200, 150, 400),
  goal('a_wins1', 'Rei da Trilha I', 'wins', 5, 20, 40),
  goal('a_wins2', 'Rei da Trilha II', 'wins', 50, 80, 200),
  goal('a_wins3', 'Rei da Trilha III', 'wins', 250, 200, 600),
  goal('a_stars', 'Céu Estrelado', 'stars', 100, 80, 200),
  goal('a_loot1', 'Bolso Cheio I', 'looted', 10000, 25, 50),
  goal('a_loot2', 'Bolso Cheio II', 'looted', 500000, 120, 400),
  goal('a_def', 'Ninguém Passa', 'defended', 10, 60, 150),
  goal('a_donate', 'Mão Amiga', 'donated', 100, 80, 200),
  goal('a_war', 'Herói de Guerra', 'warStars', 25, 100, 300),
  goal('a_hedge', 'Jardineiro', 'hedges', 100, 40, 80),
];

// ----- Estado da vila ------------------------------------------------------

export interface ReinosBuilding {
  id: number;
  type: ReinosBuildingType;
  /** 0 = primeira obra ainda em andamento. */
  level: number;
  x: number;
  y: number;
  /** Fim da obra (ms); ausente = parada. */
  endsAt?: number;
  /** Coletores: última coleta (ms). */
  since?: number;
}
export type ReinosTrainable = ReinosTroopId | ReinosSpellId;
export interface ReinosHeroState {
  level: number;
  /** Fim da evolução. */
  endsAt?: number;
  /** Descansando até. */
  readyAt?: number;
}
export interface ReinosGoalProgress {
  key: string;
  counts: Partial<Record<ReinosStat, number>>;
  claimed: string[];
}
export interface ReinosVillageState {
  buildings: ReinosBuilding[];
  nextId: number;
  troops: Partial<Record<ReinosTroopId, number>>;
  research: { troop: ReinosTroopId; endsAt: number } | null;
  army: Partial<Record<ReinosTroopId, number>>;
  spells: Partial<Record<ReinosSpellId, number>>;
  /** Fila de treino; `headEndsAt` é o fim da unidade da vez. */
  queue: { unit: ReinosTrainable; count: number }[];
  headEndsAt: number | null;
  heroes: Partial<Record<ReinosHeroId, ReinosHeroState>>;
  garrison: { troop: ReinosTroopId; level: number }[];
  stats: Partial<Record<ReinosStat, number>>;
  achievements: string[];
  daily: ReinosGoalProgress;
  weekly: ReinosGoalProgress;
  themes: ReinosThemeId[];
  theme: ReinosThemeId;
  tutorialDone: boolean;
}
export const reinosIsSpell = (unit: ReinosTrainable): unit is ReinosSpellId =>
  (REINOS_SPELL_IDS as readonly string[]).includes(unit);
export function reinosLevelOf(
  buildings: readonly ReinosBuilding[],
  type: ReinosBuildingType,
): number {
  let best = 0;
  for (const b of buildings)
    if (b.type === type) best = Math.max(best, b.level);
  return best;
}
export function reinosArmySpace(
  army: Partial<Record<ReinosTroopId, number>>,
): number {
  let total = 0;
  for (const id of REINOS_TROOP_IDS)
    total += (army[id] ?? 0) * REINOS_TROOPS[id].space;
  return total;
}
/** Cabe em (x, y)? Ignora a própria construção `selfId` (mudança de lugar). */
export function reinosCanPlace(
  buildings: readonly ReinosBuilding[],
  type: ReinosBuildingType,
  x: number,
  y: number,
  selfId?: number,
): boolean {
  const size = REINOS_BUILDINGS[type].size;
  const max = REINOS_MAP - REINOS_BORDER - size;
  if (x < REINOS_BORDER || y < REINOS_BORDER || x > max || y > max)
    return false;
  return buildings.every((b) => {
    if (b.id === selfId) return true;
    const s = REINOS_BUILDINGS[b.type].size;
    return x + size <= b.x || b.x + s <= x || y + size <= b.y || b.y + s <= y;
  });
}

// ----- Batalha (dados) -----------------------------------------------------

export interface ReinosBattleSetup {
  buildings: {
    type: ReinosBuildingType;
    level: number;
    x: number;
    y: number;
    loot?: ReinosLoot;
  }[];
  army: Partial<Record<ReinosTroopId, number>>;
  spells: Partial<Record<ReinosSpellId, number>>;
  spellLevel: number;
  troopLevels: Partial<Record<ReinosTroopId, number>>;
  heroes: Partial<Record<ReinosHeroId, number>>;
  garrison: { troop: ReinosTroopId; level: number }[];
  defenders: Partial<Record<ReinosHeroId, number>>;
}
const tick = z.number().int().min(0).max(4000);
/** Posição em centésimos de casa (inteiro: igual dos dois lados). */
const pos = z
  .number()
  .int()
  .min(0)
  .max(REINOS_MAP * 100 - 1);
export const reinosCommandSchema = z.discriminatedUnion('k', [
  z
    .object({
      k: z.literal('troop'),
      t: tick,
      id: z.enum(REINOS_TROOP_IDS),
      x: pos,
      y: pos,
    })
    .strict(),
  z
    .object({
      k: z.literal('spell'),
      t: tick,
      id: z.enum(REINOS_SPELL_IDS),
      x: pos,
      y: pos,
    })
    .strict(),
  z
    .object({
      k: z.literal('hero'),
      t: tick,
      id: z.enum(REINOS_HERO_IDS),
      x: pos,
      y: pos,
    })
    .strict(),
  z
    .object({ k: z.literal('ability'), t: tick, id: z.enum(REINOS_HERO_IDS) })
    .strict(),
  z.object({ k: z.literal('end'), t: tick }).strict(),
]);
export type ReinosCommand = z.infer<typeof reinosCommandSchema>;

export type ReinosBattleKind = 'RAID' | 'WAR';
export interface ReinosOpponent {
  /** null = aldeia selvagem (CPU). */
  userId: string | null;
  name: string;
  trophies: number;
  tree: number;
  clan: string | null;
  theme: ReinosThemeId;
  setup: ReinosBattleSetup;
  loot: ReinosLoot;
  winTrophies: number;
  loseTrophies: number;
}
export interface ReinosLiveBattle {
  id: string;
  kind: ReinosBattleKind;
  opponent: ReinosOpponent;
  commands: ReinosCommand[];
  /** Ticks já passados no relógio do servidor. */
  elapsed: number;
}
export interface ReinosBattleResult {
  battleId: string;
  kind: ReinosBattleKind;
  stars: number;
  destruction: number;
  loot: ReinosLoot;
  bonus: ReinosLoot;
  trophies: number;
  used: Partial<Record<ReinosTroopId, number>>;
}
export interface ReinosBattleLog {
  id: string;
  kind: ReinosBattleKind;
  /** true = eu ataquei. */
  attack: boolean;
  rival: string;
  stars: number;
  destruction: number;
  loot: ReinosLoot;
  trophies: number;
  at: number;
}
export interface ReinosReplay {
  setup: ReinosBattleSetup;
  commands: ReinosCommand[];
  theme: ReinosThemeId;
  attacker: string;
  defender: string;
}

// ----- Clãs, chat, ranking --------------------------------------------------

export type ReinosRole = 'LEADER' | 'ELDER' | 'MEMBER';
export type ReinosClanAccess = 'OPEN' | 'REQUEST' | 'CLOSED';
export const REINOS_EMBLEMS = [
  'folha',
  'pata',
  'pena',
  'lua',
  'sol',
  'flor',
  'raiz',
  'gota',
] as const;
export const REINOS_EMBLEM_COLORS = [
  'verde',
  'ocre',
  'azul',
  'roxo',
  'coral',
  'noite',
] as const;
export interface ReinosEmblem {
  icon: (typeof REINOS_EMBLEMS)[number];
  color: (typeof REINOS_EMBLEM_COLORS)[number];
}
export interface ReinosClanSummary {
  id: string;
  name: string;
  description: string;
  emblem: ReinosEmblem;
  access: ReinosClanAccess;
  level: number;
  members: number;
  trophies: number;
  warWins: number;
}
export interface ReinosClanMember {
  userId: string;
  name: string;
  role: ReinosRole;
  trophies: number;
  tree: number;
  donated: number;
  received: number;
  online: boolean;
}
export interface ReinosDonationRequest {
  id: string;
  userId: string;
  name: string;
  filled: number;
  space: number;
  at: number;
}
export interface ReinosClanView extends ReinosClanSummary {
  xp: number;
  myRole: ReinosRole | null;
  roster: ReinosClanMember[];
  requests: { userId: string; name: string; trophies: number }[];
  donations: ReinosDonationRequest[];
}
export const REINOS_WAR_MIN = 1;
export const REINOS_WAR_MAX = 10;
export const REINOS_WAR_ATTACKS = 2;
export const REINOS_WAR_MS = 24 * 60 * 60_000;
/** Sem clã rival nesse tempo, um clã selvagem aceita o desafio. */
export const REINOS_WAR_WAIT_MS = 2 * 60_000;
export interface ReinosWarSlot {
  slot: number;
  userId: string | null;
  name: string;
  tree: number;
  stars: number;
  destruction: number;
  attacksLeft: number;
}
export interface ReinosWarSide {
  name: string;
  emblem: ReinosEmblem;
  stars: number;
  destruction: number;
  roster: ReinosWarSlot[];
}
export interface ReinosWarView {
  status: 'NONE' | 'SEARCHING' | 'BATTLE' | 'ENDED';
  searchingSince: number | null;
  warId: string | null;
  endsAt: number | null;
  us: ReinosWarSide | null;
  them: ReinosWarSide | null;
  result: 'WIN' | 'LOSS' | 'DRAW' | null;
  attacks: {
    attacker: string;
    defender: string;
    ours: boolean;
    stars: number;
    destruction: number;
    at: number;
  }[];
}
export type ReinosChatChannel = 'global' | 'clan';
export interface ReinosChatMessage {
  id: string;
  channel: ReinosChatChannel;
  userId: string;
  name: string;
  text: string;
  at: number;
}
export type ReinosNoticeKind =
  | 'ATTACKED'
  | 'DEFENDED'
  | 'BUILD_DONE'
  | 'RESEARCH_DONE'
  | 'CLAN'
  | 'WAR'
  | 'FRIEND'
  | 'SEASON'
  | 'DONATION';
export interface ReinosNotice {
  id: string;
  kind: ReinosNoticeKind;
  text: string;
  at: number;
  read: boolean;
}
export interface ReinosRankRow {
  rank: number;
  id: string;
  name: string;
  clan: string | null;
  tree: number;
  value: number;
}
export interface ReinosFriend {
  userId: string;
  name: string;
  tag: string;
  trophies: number;
  tree: number;
  online: boolean;
  status: 'FRIEND' | 'SENT' | 'RECEIVED';
}
export interface ReinosPublicProfile {
  userId: string;
  name: string;
  tag: string;
  xp: number;
  trophies: number;
  best: number;
  tree: number;
  clan: ReinosClanSummary | null;
  stats: Partial<Record<ReinosStat, number>>;
}
export interface ReinosVisit {
  profile: ReinosPublicProfile;
  buildings: ReinosBuilding[];
  theme: ReinosThemeId;
}

export interface ReinosSnapshot {
  /** Relógio do servidor (ms) para o cliente acertar os cronômetros. */
  now: number;
  userId: string;
  name: string;
  tag: string;
  wallet: ReinosWallet;
  caps: ReinosLoot;
  xp: number;
  trophies: number;
  best: number;
  season: { key: string; points: number; endsAt: number };
  shieldUntil: number | null;
  clanId: string | null;
  state: ReinosVillageState;
  unread: number;
  /** Batalha minha ainda aberta (reconexão). */
  battleId: string | null;
  /** Minha vila está sendo invadida até (ms). */
  lockedUntil: number | null;
}

// ----- Operações (cliente → servidor) ---------------------------------------

const empty = z.object({}).strict();
const uuid = z.uuid();
const cell = z
  .number()
  .int()
  .min(0)
  .max(REINOS_MAP - 1);
const bid = z.number().int().min(1);
const buildingType = z.enum(REINOS_BUILDING_TYPES);
const troopId = z.enum(REINOS_TROOP_IDS);
const heroId = z.enum(REINOS_HERO_IDS);
const text = (max: number, min = 1) =>
  z
    .string()
    .transform((v) => v.replace(/\p{Cc}/gu, ' ').trim())
    .pipe(z.string().min(min, 'Texto curto demais').max(max));
const emblem = z
  .object({
    icon: z.enum(REINOS_EMBLEMS),
    color: z.enum(REINOS_EMBLEM_COLORS),
  })
  .strict();
const clanFields = z
  .object({
    description: text(140, 0),
    emblem,
    access: z.enum(['OPEN', 'REQUEST', 'CLOSED']),
  })
  .strict();
const channel = z.enum(['global', 'clan']);

export const REINOS_CLAN_PRICE = 1000;
export const REINOS_OPS = {
  load: empty,
  build: z.object({ type: buildingType, x: cell, y: cell }).strict(),
  move: z.object({ id: bid, x: cell, y: cell }).strict(),
  upgrade: z.object({ id: bid }).strict(),
  cancel: z.object({ id: bid }).strict(),
  rush: z
    .object({
      what: z.enum(['building', 'research', 'training', 'hero']),
      id: bid.optional(),
      hero: heroId.optional(),
    })
    .strict(),
  collect: z.object({ id: bid.optional() }).strict(),
  train: z
    .object({
      unit: z.enum([...REINOS_TROOP_IDS, ...REINOS_SPELL_IDS]),
      count: z.number().int().min(1).max(50),
    })
    .strict(),
  untrain: z.object({ index: z.number().int().min(0).max(30) }).strict(),
  research: z.object({ troop: troopId }).strict(),
  hero: z.object({ hero: heroId }).strict(),
  buy_theme: z
    .object({ theme: z.enum(['clareira', 'ipe', 'igarape', 'noite']) })
    .strict(),
  buy_shield: empty,
  claim: z.object({ id: z.string().max(20) }).strict(),
  tutorial_done: empty,
  find: empty,
  battle_start: z.object({ warSlot: cell.optional() }).strict(),
  battle_commands: z
    .object({
      battleId: uuid,
      /** Quantos comandos o servidor já tinha confirmado (reenvio não duplica). */
      from: z.number().int().min(0).max(2000),
      commands: z.array(reinosCommandSchema).min(1).max(60),
    })
    .strict(),
  battle_finish: z.object({ battleId: uuid }).strict(),
  battle_resume: empty,
  history: empty,
  replay: z.object({ battleId: uuid }).strict(),
  war_scout: z.object({ slot: cell }).strict(),
  ranking: z
    .object({ scope: z.enum(['global', 'season', 'friends', 'clans']) })
    .strict(),
  visit: z.object({ userId: uuid }).strict(),
  friends: empty,
  friend_add: z
    .object({
      tag: z
        .string()
        .trim()
        .toUpperCase()
        .transform((v) => v.replace(/^#/, ''))
        .pipe(z.string().regex(/^[A-Z0-9]{7}$/, 'A etiqueta tem 7 caracteres')),
    })
    .strict(),
  friend_accept: z.object({ userId: uuid }).strict(),
  friend_remove: z.object({ userId: uuid }).strict(),
  chat_list: z.object({ channel }).strict(),
  chat_send: z.object({ channel, text: text(200) }).strict(),
  notices: empty,
  clan_create: clanFields.extend({ name: text(20, 3) }).strict(),
  clan_edit: clanFields,
  clan_search: z.object({ query: text(20, 0) }).strict(),
  clan_view: z.object({ clanId: uuid.optional() }).strict(),
  clan_join: z.object({ clanId: uuid }).strict(),
  clan_decide: z.object({ userId: uuid, accept: z.boolean() }).strict(),
  clan_leave: empty,
  clan_kick: z.object({ userId: uuid }).strict(),
  clan_role: z
    .object({ userId: uuid, role: z.enum(['LEADER', 'ELDER', 'MEMBER']) })
    .strict(),
  donate_ask: empty,
  donate: z.object({ requestId: uuid, troop: troopId }).strict(),
  war: empty,
  war_search: empty,
  war_cancel: empty,
} as const;
export type ReinosOp = keyof typeof REINOS_OPS;
export type ReinosInput<K extends ReinosOp> = z.input<(typeof REINOS_OPS)[K]>;
export type ReinosParsed<K extends ReinosOp> = z.output<(typeof REINOS_OPS)[K]>;

type Snap =
  | 'load'
  | 'build'
  | 'move'
  | 'upgrade'
  | 'cancel'
  | 'rush'
  | 'collect'
  | 'train'
  | 'untrain'
  | 'research'
  | 'hero'
  | 'buy_theme'
  | 'buy_shield'
  | 'claim'
  | 'tutorial_done';
type ClanOut =
  | 'clan_create'
  | 'clan_edit'
  | 'clan_decide'
  | 'clan_kick'
  | 'clan_role'
  | 'donate_ask'
  | 'donate';
export type ReinosOutput<K extends ReinosOp> = K extends Snap
  ? ReinosSnapshot
  : K extends ClanOut
    ? ReinosClanView
    : K extends 'clan_view'
      ? ReinosClanView | null
      : K extends 'clan_join'
        ? { joined: boolean }
        : K extends 'clan_search'
          ? ReinosClanSummary[]
          : K extends 'find' | 'war_scout'
            ? ReinosOpponent
            : K extends 'battle_start'
              ? ReinosLiveBattle
              : K extends 'battle_resume'
                ? ReinosLiveBattle | null
                : K extends 'battle_finish'
                  ? ReinosBattleResult
                  : K extends 'history'
                    ? ReinosBattleLog[]
                    : K extends 'replay'
                      ? ReinosReplay
                      : K extends 'ranking'
                        ? { rows: ReinosRankRow[]; me: ReinosRankRow | null }
                        : K extends 'visit'
                          ? ReinosVisit
                          : K extends
                                | 'friends'
                                | 'friend_add'
                                | 'friend_accept'
                                | 'friend_remove'
                            ? ReinosFriend[]
                            : K extends 'chat_list'
                              ? ReinosChatMessage[]
                              : K extends 'chat_send'
                                ? ReinosChatMessage
                                : K extends 'notices'
                                  ? ReinosNotice[]
                                  : K extends
                                        'war' | 'war_search' | 'war_cancel'
                                    ? ReinosWarView
                                    : null;

export const ReinosEvents = {
  /** cliente → servidor, com ack: `{ op, data }`. */
  CALL: 'reinos:call',
  /** servidor → cliente. */
  CHAT: 'reinos:chat',
  NOTICE: 'reinos:notice',
  /** Algo da vila mudou fora de um pedido meu (fui invadido, recebi doação). */
  VILLAGE: 'reinos:village',
  /** Clã ou guerra mudou. */
  CLAN: 'reinos:clan',
} as const;
export const reinosCallSchema = z
  .object({ op: z.string().max(24), data: z.unknown() })
  .strict();
