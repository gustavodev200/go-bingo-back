// Maré Brava: items, recipes, research and building costs. Pure data shared by server and client.

export type MareCategory =
  | 'recurso'
  | 'ferramenta'
  | 'arma'
  | 'municao'
  | 'construcao'
  | 'roupa'
  | 'comida'
  | 'remedio'
  | 'avancado';

export const MARE_CATEGORY_LABEL: Record<MareCategory, string> = {
  recurso: 'Recursos',
  ferramenta: 'Ferramentas',
  arma: 'Armas',
  municao: 'Munição',
  construcao: 'Construção',
  roupa: 'Roupas',
  comida: 'Alimentos',
  remedio: 'Remédios',
  avancado: 'Avançado',
};

export type MareEquipSlot = 'head' | 'body' | 'back';
export const MARE_EQUIP_SLOTS: readonly MareEquipSlot[] = [
  'head',
  'body',
  'back',
];

export interface MareMelee {
  damage: number;
  range: number;
  /** Seconds between swings. */
  cooldown: number;
  /** Node damage (nodes have 100 hp): how fast it harvests. */
  wood?: number;
  rock?: number;
  /** Damage to wooden pieces; other tiers take none. */
  structure?: number;
  bleed?: number;
}

export interface MareGun {
  damage: number;
  range: number;
  cooldown: number;
  ammo: string;
  /** 0 = shoots straight from the backpack (bow). */
  magazine: number;
  reload: number;
  pellets?: number;
  /** Radians. */
  spread: number;
  auto?: boolean;
  /** Flies in an arc at this speed instead of hitting instantly. */
  projectile?: number;
}

export interface MareRecipe {
  cost: Record<string, number>;
  yields?: number;
  /** Seconds. */
  time: number;
  /** Workbench level needed nearby (0 = by hand). */
  bench: 0 | 1 | 2 | 3;
}

export interface MareItem {
  name: string;
  desc: string;
  icon: string;
  cat: MareCategory;
  stack: number;
  recipe?: MareRecipe;
  /** Lumen to unlock at a workbench of the recipe level; absent = known from the start. */
  research?: number;
  /** Must be known before researching this one. */
  requires?: string;
  melee?: MareMelee;
  gun?: MareGun;
  /** Uses before breaking. */
  durability?: number;
  equip?: MareEquipSlot;
  /** Fraction of damage blocked, 0..1. */
  armor?: number;
  /** Degrees of protection against the cold. */
  warmth?: number;
  /** Fraction of contamination blocked, 0..1. */
  seal?: number;
  extraSlots?: number;
  use?: {
    food?: number;
    water?: number;
    hp?: number;
    /** Healed slowly over the next seconds. */
    regen?: number;
    stopBleed?: boolean;
    radiation?: number;
    poison?: number;
    /** Item handed back after using it. */
    leaves?: string;
  };
  /** Placed in the world as this deployable. */
  deploy?: MareDeployKind;
  door?: 0 | 1;
  explosive?: { damage: number; radius: number; fuse: number };
  /** Grows in a planter. */
  crop?: { gives: string; amount: number; minutes: number };
}

export type MareDeployKind =
  | 'campfire'
  | 'furnace'
  | 'chest'
  | 'bigchest'
  | 'cabinet'
  | 'bench1'
  | 'bench2'
  | 'bench3'
  | 'study'
  | 'bed'
  | 'planter'
  | 'rain'
  | 'palisade'
  | 'gate';

const m = (
  cost: Record<string, number>,
  time: number,
  bench: MareRecipe['bench'] = 0,
  yields = 1,
): MareRecipe => ({ cost, time, bench, yields });

export const MARE_ITEMS: Record<string, MareItem> = {
  // --- Resources ----------------------------------------------------------
  wood: {
    name: 'Madeira',
    desc: 'Sai das árvores. Base de tudo.',
    icon: '🪵',
    cat: 'recurso',
    stack: 1000,
  },
  stone: {
    name: 'Pedra',
    desc: 'Sai das rochas cinzentas.',
    icon: '🪨',
    cat: 'recurso',
    stack: 1000,
  },
  fiber: {
    name: 'Fibra vegetal',
    desc: 'Colhida nas touceiras de sisal.',
    icon: '🌾',
    cat: 'recurso',
    stack: 500,
  },
  cloth: {
    name: 'Tecido',
    desc: 'De sisal, algodão e caixas.',
    icon: '🧵',
    cat: 'recurso',
    stack: 500,
  },
  hide: {
    name: 'Couro',
    desc: 'Cace animais com lâmina ou lança.',
    icon: '🟫',
    cat: 'recurso',
    stack: 500,
  },
  iron_ore: {
    name: 'Minério de ferro',
    desc: 'Funda na fornalha.',
    icon: '🟠',
    cat: 'recurso',
    stack: 1000,
  },
  metal: {
    name: 'Fragmentos de metal',
    desc: 'Ferro fundido na fornalha.',
    icon: '🔩',
    cat: 'recurso',
    stack: 1000,
  },
  sulfur: {
    name: 'Enxofre',
    desc: 'Rochas amareladas da serra e do sertão.',
    icon: '🟡',
    cat: 'recurso',
    stack: 1000,
  },
  coal: {
    name: 'Carvão',
    desc: 'Sobra da lenha queimada.',
    icon: '⚫',
    cat: 'recurso',
    stack: 1000,
  },
  powder: {
    name: 'Pólvora',
    desc: 'Vira munição e cargas.',
    icon: '🧂',
    cat: 'recurso',
    stack: 500,
    recipe: m({ sulfur: 20, coal: 30 }, 2, 1, 20),
  },
  parts: {
    name: 'Componentes',
    desc: 'Molas, engrenagens e fios das instalações.',
    icon: '⚙️',
    cat: 'recurso',
    stack: 200,
  },
  circuit: {
    name: 'Circuito',
    desc: 'Eletrônica rara do Forte Albatroz.',
    icon: '📟',
    cat: 'recurso',
    stack: 50,
  },
  plate: {
    name: 'Placa metálica',
    desc: 'Metal prensado para blindagem.',
    icon: '⬜',
    cat: 'recurso',
    stack: 100,
    recipe: m({ metal: 50, coal: 10 }, 5, 2),
  },
  lumen: {
    name: 'Lúmen',
    desc: 'Cristal do Projeto Farol. Paga pesquisas e trocas.',
    icon: '💠',
    cat: 'recurso',
    stack: 1000,
  },

  // --- Tools --------------------------------------------------------------
  shard: {
    name: 'Lasca de pedra',
    desc: 'Você acordou com ela na mão. Corta e quebra, devagar.',
    icon: '🪨',
    cat: 'ferramenta',
    stack: 1,
    durability: 200,
    melee: { damage: 10, range: 2.1, cooldown: 0.8, wood: 7, rock: 7 },
    recipe: m({ stone: 10 }, 3),
  },
  torch: {
    name: 'Tocha',
    desc: 'Ilumina a noite e aquece um pouco.',
    icon: '🔦',
    cat: 'ferramenta',
    stack: 1,
    durability: 300,
    warmth: 4,
    melee: { damage: 8, range: 2, cooldown: 0.8 },
    recipe: m({ wood: 50, cloth: 5 }, 4),
  },
  axe_stone: {
    name: 'Machado primitivo',
    desc: 'Coleta madeira.',
    icon: '🪓',
    cat: 'ferramenta',
    stack: 1,
    durability: 160,
    melee: {
      damage: 18,
      range: 2.2,
      cooldown: 0.8,
      wood: 14,
      rock: 3,
      structure: 3,
    },
    recipe: m({ wood: 100, stone: 50, fiber: 10 }, 8),
  },
  pick_stone: {
    name: 'Picareta de pedra',
    desc: 'Minera pedra e minérios.',
    icon: '⛏️',
    cat: 'ferramenta',
    stack: 1,
    durability: 160,
    melee: {
      damage: 16,
      range: 2.2,
      cooldown: 0.9,
      wood: 3,
      rock: 14,
      structure: 2,
    },
    recipe: m({ wood: 100, stone: 80, fiber: 15 }, 8),
  },
  axe_metal: {
    name: 'Machado de metal',
    desc: 'Derruba árvores em poucos golpes.',
    icon: '🪓',
    cat: 'ferramenta',
    stack: 1,
    durability: 400,
    melee: {
      damage: 28,
      range: 2.2,
      cooldown: 0.75,
      wood: 25,
      rock: 4,
      structure: 6,
    },
    recipe: m({ wood: 100, metal: 100 }, 12, 1),
    research: 20,
  },
  pick_metal: {
    name: 'Picareta de metal',
    desc: 'Minera rápido.',
    icon: '⛏️',
    cat: 'ferramenta',
    stack: 1,
    durability: 400,
    melee: {
      damage: 24,
      range: 2.2,
      cooldown: 0.85,
      wood: 4,
      rock: 25,
      structure: 4,
    },
    recipe: m({ wood: 100, metal: 125 }, 12, 1),
    research: 20,
  },
  hammer: {
    name: 'Martelo de obra',
    desc: 'Constrói, melhora, conserta e desmonta.',
    icon: '🔨',
    cat: 'ferramenta',
    stack: 1,
    recipe: m({ wood: 100 }, 5),
  },

  // --- Weapons ------------------------------------------------------------
  spear: {
    name: 'Lança de madeira',
    desc: 'Primeira arma de caça. Alcance longo.',
    icon: '🔱',
    cat: 'arma',
    stack: 1,
    durability: 90,
    melee: { damage: 32, range: 3, cooldown: 1, bleed: 2 },
    recipe: m({ wood: 150, fiber: 20 }, 8),
  },
  sword: {
    name: 'Espada improvisada',
    desc: 'Lâmina de chapa. Rápida e faz sangrar.',
    icon: '🗡️',
    cat: 'arma',
    stack: 1,
    durability: 160,
    melee: { damage: 42, range: 2.4, cooldown: 0.75, bleed: 4 },
    recipe: m({ metal: 150, wood: 50 }, 14, 1),
    research: 25,
  },
  bow: {
    name: 'Arco simples',
    desc: 'Silencioso. A flecha cai com a distância.',
    icon: '🏹',
    cat: 'arma',
    stack: 1,
    durability: 150,
    gun: {
      damage: 45,
      range: 90,
      cooldown: 1.1,
      ammo: 'arrow',
      magazine: 0,
      reload: 0,
      spread: 0.004,
      projectile: 48,
    },
    recipe: m({ wood: 200, fiber: 50 }, 10),
  },
  revolver: {
    name: 'Revólver improvisado',
    desc: 'Seis tiros, confiável de perto.',
    icon: '🔫',
    cat: 'arma',
    stack: 1,
    durability: 260,
    gun: {
      damage: 34,
      range: 70,
      cooldown: 0.35,
      ammo: 'bullet',
      magazine: 6,
      reload: 2.6,
      spread: 0.018,
    },
    recipe: m({ metal: 200, parts: 50 }, 25, 1),
    research: 60,
    requires: 'bullet',
  },
  shotgun: {
    name: 'Espingarda de cano duplo',
    desc: 'Devastadora a poucos passos.',
    icon: '💥',
    cat: 'arma',
    stack: 1,
    durability: 160,
    gun: {
      damage: 13,
      pellets: 9,
      range: 28,
      cooldown: 0.6,
      ammo: 'shell',
      magazine: 2,
      reload: 2.8,
      spread: 0.075,
    },
    recipe: m({ metal: 300, parts: 60, wood: 100 }, 30, 2),
    research: 120,
    requires: 'shell',
  },
  rifle: {
    name: 'Fuzil Albatroz',
    desc: 'Automático do arsenal do forte.',
    icon: '🔫',
    cat: 'arma',
    stack: 1,
    durability: 500,
    gun: {
      damage: 30,
      range: 140,
      cooldown: 0.13,
      ammo: 'bullet',
      magazine: 24,
      reload: 3,
      spread: 0.014,
      auto: true,
    },
    recipe: m({ plate: 12, parts: 120, circuit: 2, wood: 100 }, 45, 3),
    research: 300,
    requires: 'plate_vest',
  },

  // --- Ammo and explosives ------------------------------------------------
  arrow: {
    name: 'Flecha',
    desc: 'Para o arco.',
    icon: '➶',
    cat: 'municao',
    stack: 64,
    recipe: m({ wood: 50, stone: 20 }, 4, 0, 10),
  },
  bullet: {
    name: 'Munição básica',
    desc: 'Para revólver e fuzil.',
    icon: '🔸',
    cat: 'municao',
    stack: 128,
    recipe: m({ metal: 50, powder: 20 }, 6, 1, 10),
    research: 30,
  },
  shell: {
    name: 'Cartucho',
    desc: 'Para a espingarda.',
    icon: '🟥',
    cat: 'municao',
    stack: 64,
    recipe: m({ metal: 40, powder: 25 }, 6, 2, 8),
    research: 40,
  },
  keg: {
    name: 'Barril-trovão',
    desc: 'Encoste na parede e corra. Bom contra madeira e pedra.',
    icon: '🛢️',
    cat: 'municao',
    stack: 5,
    recipe: m({ powder: 120, metal: 80, wood: 100 }, 20, 2),
    research: 90,
    explosive: { damage: 280, radius: 3.5, fuse: 6 },
  },
  charge: {
    name: 'Carga de impacto',
    desc: 'Abre até porta de metal.',
    icon: '🧨',
    cat: 'municao',
    stack: 5,
    recipe: m({ powder: 400, plate: 3, circuit: 1 }, 40, 3),
    research: 280,
    requires: 'keg',
    explosive: { damage: 850, radius: 4, fuse: 8 },
  },

  // --- Clothes ------------------------------------------------------------
  poncho: {
    name: 'Poncho',
    desc: 'Segura o frio da noite e da serra.',
    icon: '🧣',
    cat: 'roupa',
    stack: 1,
    equip: 'body',
    armor: 0.05,
    warmth: 12,
    recipe: m({ cloth: 40 }, 8),
  },
  leather: {
    name: 'Armadura de couro',
    desc: 'Proteção leve e quentinha.',
    icon: '🦺',
    cat: 'roupa',
    stack: 1,
    equip: 'body',
    armor: 0.22,
    warmth: 9,
    recipe: m({ hide: 150, cloth: 50 }, 15),
  },
  helmet: {
    name: 'Capacete improvisado',
    desc: 'Panela batida: salva a cabeça.',
    icon: '🪖',
    cat: 'roupa',
    stack: 1,
    equip: 'head',
    armor: 0.35,
    warmth: 2,
    recipe: m({ metal: 100 }, 12, 1),
  },
  suit: {
    name: 'Traje de mergulho selado',
    desc: 'Barra a contaminação do forte.',
    icon: '🤿',
    cat: 'roupa',
    stack: 1,
    equip: 'body',
    armor: 0.15,
    warmth: 8,
    seal: 0.95,
    recipe: m({ cloth: 120, hide: 80, parts: 20 }, 25, 2),
    research: 75,
  },
  plate_vest: {
    name: 'Couraça de placas',
    desc: 'A melhor proteção da ilha.',
    icon: '🛡️',
    cat: 'roupa',
    stack: 1,
    equip: 'body',
    armor: 0.45,
    warmth: 4,
    seal: 0.3,
    recipe: m({ plate: 10, hide: 100, cloth: 50 }, 40, 3),
    research: 200,
  },
  satchel: {
    name: 'Bolsa de couro',
    desc: '+6 espaços na mochila.',
    icon: '🎒',
    cat: 'roupa',
    stack: 1,
    equip: 'back',
    extraSlots: 6,
    recipe: m({ hide: 100, cloth: 30 }, 15),
  },

  // --- Food and medicine --------------------------------------------------
  raw_meat: {
    name: 'Carne crua',
    desc: 'Asse na fogueira. Crua faz mal.',
    icon: '🥩',
    cat: 'comida',
    stack: 20,
    use: { food: 10, poison: 15 },
  },
  meat: {
    name: 'Carne assada',
    desc: 'Sustenta de verdade.',
    icon: '🍖',
    cat: 'comida',
    stack: 20,
    use: { food: 45, regen: 10 },
  },
  pitanga: {
    name: 'Pitanga',
    desc: 'Azedinha. Mata um pouco da sede.',
    icon: '🍒',
    cat: 'comida',
    stack: 30,
    use: { food: 8, water: 6 },
  },
  coco: {
    name: 'Coco',
    desc: 'Água e polpa.',
    icon: '🥥',
    cat: 'comida',
    stack: 10,
    use: { food: 10, water: 28 },
  },
  manioc: {
    name: 'Mandioca assada',
    desc: 'Da sua própria roça.',
    icon: '🍠',
    cat: 'comida',
    stack: 20,
    use: { food: 38, regen: 6 },
  },
  bottle: {
    name: 'Garrafa vazia',
    desc: 'Encha no lago ou no coletor de chuva.',
    icon: '🫙',
    cat: 'comida',
    stack: 5,
    recipe: m({ metal: 30, cloth: 10 }, 6),
  },
  bottle_full: {
    name: 'Garrafa de água',
    desc: 'Beba ou regue o canteiro.',
    icon: '💧',
    cat: 'comida',
    stack: 5,
    use: { water: 60, leaves: 'bottle' },
  },
  bandage: {
    name: 'Bandagem',
    desc: 'Estanca o sangramento.',
    icon: '🩹',
    cat: 'remedio',
    stack: 10,
    use: { hp: 8, regen: 10, stopBleed: true },
    recipe: m({ cloth: 20 }, 4),
  },
  medkit: {
    name: 'Kit médico',
    desc: 'Cura rápida para a briga.',
    icon: '⛑️',
    cat: 'remedio',
    stack: 3,
    use: { hp: 35, regen: 50, stopBleed: true },
    recipe: m({ cloth: 50, parts: 20 }, 12, 1),
    research: 40,
  },
  iodine: {
    name: 'Gotas de iodo',
    desc: 'Reduz contaminação e veneno.',
    icon: '🧪',
    cat: 'remedio',
    stack: 10,
    use: { radiation: -60, poison: -40 },
    recipe: m({ sulfur: 30, bottle_full: 1 }, 8, 1, 2),
    research: 30,
  },

  // --- Seeds --------------------------------------------------------------
  seed_manioc: {
    name: 'Muda de mandioca',
    desc: 'Plante no canteiro.',
    icon: '🌱',
    cat: 'comida',
    stack: 30,
    crop: { gives: 'manioc', amount: 6, minutes: 12 },
  },
  seed_cotton: {
    name: 'Semente de algodão',
    desc: 'Plante no canteiro para ter tecido.',
    icon: '☁️',
    cat: 'comida',
    stack: 30,
    crop: { gives: 'cloth', amount: 30, minutes: 15 },
  },

  // --- Placeables ---------------------------------------------------------
  campfire: {
    name: 'Fogueira',
    desc: 'Assa, aquece e ilumina. Queima madeira.',
    icon: '🔥',
    cat: 'construcao',
    stack: 3,
    deploy: 'campfire',
    recipe: m({ wood: 100, stone: 50 }, 5),
  },
  furnace: {
    name: 'Fornalha',
    desc: 'Funde minério e faz carvão.',
    icon: '🏭',
    cat: 'construcao',
    stack: 1,
    deploy: 'furnace',
    recipe: m({ stone: 200, wood: 50 }, 12),
  },
  chest: {
    name: 'Baú pequeno',
    desc: '12 espaços.',
    icon: '📦',
    cat: 'construcao',
    stack: 3,
    deploy: 'chest',
    recipe: m({ wood: 250 }, 6),
  },
  bigchest: {
    name: 'Baú grande',
    desc: '30 espaços.',
    icon: '🗄️',
    cat: 'construcao',
    stack: 1,
    deploy: 'bigchest',
    recipe: m({ wood: 500, metal: 50 }, 12, 1),
  },
  cabinet: {
    name: 'Armário de ferramentas',
    desc: 'Protege o terreno e paga a manutenção da base.',
    icon: '🧰',
    cat: 'construcao',
    stack: 1,
    deploy: 'cabinet',
    recipe: m({ wood: 500, metal: 100 }, 12),
  },
  bed: {
    name: 'Esteira',
    desc: 'Renasça aqui.',
    icon: '🛏️',
    cat: 'construcao',
    stack: 1,
    deploy: 'bed',
    recipe: m({ cloth: 30, fiber: 20 }, 8),
  },
  bench1: {
    name: 'Bancada nível 1',
    desc: 'Oficina básica: metal e armas simples.',
    icon: '🛠️',
    cat: 'construcao',
    stack: 1,
    deploy: 'bench1',
    recipe: m({ wood: 500, stone: 100, metal: 50 }, 15),
  },
  bench2: {
    name: 'Bancada nível 2',
    desc: 'Prensa: blindagem e barril-trovão.',
    icon: '🛠️',
    cat: 'construcao',
    stack: 1,
    deploy: 'bench2',
    recipe: m({ wood: 500, metal: 500, parts: 40, lumen: 100 }, 30, 1),
  },
  bench3: {
    name: 'Bancada nível 3',
    desc: 'Eletrônica do Projeto Farol.',
    icon: '🛠️',
    cat: 'construcao',
    stack: 1,
    deploy: 'bench3',
    recipe: m({ metal: 1000, plate: 20, circuit: 4, lumen: 250 }, 45, 2),
  },
  study: {
    name: 'Mesa de estudo',
    desc: 'Desmonta um item para aprender a receita.',
    icon: '🔬',
    cat: 'construcao',
    stack: 1,
    deploy: 'study',
    recipe: m({ wood: 200, metal: 200, lumen: 20 }, 15, 1),
  },
  planter: {
    name: 'Canteiro',
    desc: 'Plante, regue e colha.',
    icon: '🪴',
    cat: 'construcao',
    stack: 3,
    deploy: 'planter',
    recipe: m({ wood: 200, stone: 50, fiber: 20 }, 8),
  },
  rain: {
    name: 'Coletor de chuva',
    desc: 'Junta água doce com o tempo.',
    icon: '🌧️',
    cat: 'construcao',
    stack: 1,
    deploy: 'rain',
    recipe: m({ wood: 200, metal: 50, cloth: 20 }, 10),
  },
  palisade: {
    name: 'Paliçada',
    desc: 'Muro alto de toras.',
    icon: '🪵',
    cat: 'construcao',
    stack: 10,
    deploy: 'palisade',
    recipe: m({ wood: 400 }, 10, 1),
  },
  gate: {
    name: 'Portão de toras',
    desc: 'Abre para quem é da base.',
    icon: '⛩️',
    cat: 'construcao',
    stack: 2,
    deploy: 'gate',
    recipe: m({ wood: 600, metal: 50 }, 15, 1),
  },
  door_wood: {
    name: 'Porta de madeira',
    desc: 'Encaixe no vão de porta.',
    icon: '🚪',
    cat: 'construcao',
    stack: 3,
    door: 0,
    recipe: m({ wood: 150 }, 6),
  },
  door_metal: {
    name: 'Porta de metal',
    desc: 'Aguenta muito mais.',
    icon: '🚪',
    cat: 'construcao',
    stack: 3,
    door: 1,
    recipe: m({ metal: 200 }, 12, 1),
    research: 35,
  },
};

export type MareItemId = string;

/** Bench n speeds up lower recipes: 50% one level above, 75% two or more. */
export function mareCraftTime(recipe: MareRecipe, bench: number): number {
  const over = recipe.bench === 0 ? 0 : bench - recipe.bench;
  return recipe.time * (over >= 2 ? 0.25 : over === 1 ? 0.5 : 1);
}

export function mareKnows(id: string, learned: readonly string[]): boolean {
  return MARE_ITEMS[id]?.research === undefined || learned.includes(id);
}

// ---------------------------------------------------------------------------
// Deployables
// ---------------------------------------------------------------------------

export interface MareDeployDef {
  item: string;
  /** Half extents and height, metres. */
  hx: number;
  hz: number;
  h: number;
  hp: number;
  slots: number;
  solid: boolean;
}

const d = (
  item: string,
  hx: number,
  h: number,
  hz: number,
  hp: number,
  slots = 0,
  solid = true,
): MareDeployDef => ({ item, hx, hz, h, hp, slots, solid });

export const MARE_DEPLOYS: Record<MareDeployKind, MareDeployDef> = {
  campfire: d('campfire', 0.5, 0.35, 0.5, 80, 6, false),
  furnace: d('furnace', 0.65, 1.7, 0.65, 300, 8),
  chest: d('chest', 0.5, 0.6, 0.35, 150, 12),
  bigchest: d('bigchest', 0.9, 0.9, 0.45, 300, 30),
  cabinet: d('cabinet', 0.6, 1.9, 0.35, 250, 12),
  bench1: d('bench1', 1, 1, 0.5, 300),
  bench2: d('bench2', 1.1, 1.3, 0.6, 500),
  bench3: d('bench3', 1.2, 1.6, 0.65, 700),
  study: d('study', 0.7, 1, 0.5, 250),
  bed: d('bed', 0.5, 0.15, 1, 80, 0, false),
  planter: d('planter', 1.3, 0.45, 1.3, 200),
  rain: d('rain', 0.7, 1.6, 0.7, 150),
  palisade: d('palisade', 1.6, 3.6, 0.22, 500),
  gate: d('gate', 1.8, 3.4, 0.22, 600),
};

// ---------------------------------------------------------------------------
// Building pieces
// ---------------------------------------------------------------------------

export const MARE_PIECES = [
  'foundation',
  'wall',
  'doorway',
  'window',
  'half',
  'floor',
  'stairs',
  'ramp',
] as const;
export type MarePieceKind = (typeof MARE_PIECES)[number];

export const MARE_PIECE_INFO: Record<
  MarePieceKind,
  { name: string; icon: string; cost: number }
> = {
  foundation: { name: 'Fundação', icon: '⬛', cost: 300 },
  wall: { name: 'Parede', icon: '🧱', cost: 200 },
  doorway: { name: 'Vão de porta', icon: '🚪', cost: 150 },
  window: { name: 'Janela', icon: '🪟', cost: 150 },
  half: { name: 'Mureta', icon: '➖', cost: 100 },
  floor: { name: 'Teto / piso', icon: '⬜', cost: 150 },
  stairs: { name: 'Escada', icon: '🪜', cost: 150 },
  ramp: { name: 'Rampa', icon: '📐', cost: 100 },
};

export interface MareTier {
  name: string;
  item: string;
  /** Multiplies the piece cost. */
  factor: number;
  hp: number;
}
export const MARE_TIERS: readonly MareTier[] = [
  { name: 'Madeira', item: 'wood', factor: 1, hp: 250 },
  { name: 'Pedra', item: 'stone', factor: 1, hp: 500 },
  { name: 'Metal', item: 'metal', factor: 0.7, hp: 1000 },
  { name: 'Reforçado', item: 'plate', factor: 0.06, hp: 2000 },
];
export const MARE_DOORS = [
  { item: 'door_wood', name: 'Porta de madeira', hp: 200 },
  { item: 'door_metal', name: 'Porta de metal', hp: 800 },
] as const;

export function marePieceCost(kind: MarePieceKind, tier: number): number {
  return Math.ceil(MARE_PIECE_INFO[kind].cost * MARE_TIERS[tier].factor);
}

/** Share of a piece's cost the cabinet pays per real day. */
export const MARE_UPKEEP_PER_DAY = 0.1;

// ---------------------------------------------------------------------------
// Trade and loot
// ---------------------------------------------------------------------------

export const MARE_TRADES: readonly {
  give: [string, number];
  get: [string, number];
}[] = [
  { give: ['lumen', 15], get: ['bandage', 3] },
  { give: ['lumen', 10], get: ['seed_manioc', 3] },
  { give: ['lumen', 10], get: ['seed_cotton', 3] },
  { give: ['lumen', 25], get: ['parts', 10] },
  { give: ['hide', 60], get: ['lumen', 12] },
  { give: ['metal', 200], get: ['lumen', 15] },
  { give: ['meat', 5], get: ['lumen', 8] },
  { give: ['lumen', 120], get: ['suit', 1] },
];

/** [item, min, max, weight] */
export type MareLootEntry = readonly [string, number, number, number];
export const MARE_LOOT: Record<
  1 | 2 | 3,
  { rolls: number; lumen: [number, number]; table: readonly MareLootEntry[] }
> = {
  1: {
    rolls: 2,
    lumen: [4, 9],
    table: [
      ['parts', 3, 8, 10],
      ['cloth', 10, 25, 9],
      ['metal', 20, 50, 9],
      ['bandage', 1, 2, 6],
      ['coco', 1, 2, 6],
      ['seed_manioc', 1, 2, 4],
      ['seed_cotton', 1, 2, 4],
      ['bottle', 1, 1, 4],
      ['arrow', 5, 12, 5],
      ['axe_metal', 1, 1, 1],
    ],
  },
  2: {
    rolls: 3,
    lumen: [12, 24],
    table: [
      ['parts', 8, 20, 10],
      ['metal', 60, 140, 8],
      ['powder', 15, 40, 6],
      ['bullet', 8, 20, 6],
      ['medkit', 1, 1, 3],
      ['pick_metal', 1, 1, 2],
      ['sword', 1, 1, 2],
      ['helmet', 1, 1, 2],
      ['iodine', 1, 2, 4],
      ['revolver', 1, 1, 1],
      ['plate', 1, 2, 3],
    ],
  },
  3: {
    rolls: 4,
    lumen: [35, 60],
    table: [
      ['circuit', 1, 2, 8],
      ['plate', 2, 6, 8],
      ['parts', 20, 40, 8],
      ['bullet', 20, 48, 7],
      ['shell', 8, 16, 5],
      ['medkit', 1, 2, 5],
      ['revolver', 1, 1, 3],
      ['shotgun', 1, 1, 2],
      ['keg', 1, 1, 2],
      ['rifle', 1, 1, 1],
      ['plate_vest', 1, 1, 1],
    ],
  },
};
