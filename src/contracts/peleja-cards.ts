/**
 * Cartas da Peleja: a única tabela de balanceamento, lida pelo servidor, pela
 * simulação e pela interface. Distâncias em centésimos de passo (100 = 1 passo);
 * tempos em tiques de 50 ms.
 */
export const PELEJA_RARITIES = [
  'folheto',
  'xilo',
  'reliquia',
  'lenda',
] as const;
export type PelejaRarity = (typeof PELEJA_RARITIES)[number];
export const PELEJA_RARITY_NAMES: Record<PelejaRarity, string> = {
  folheto: 'Folheto',
  xilo: 'Xilogravura',
  reliquia: 'Relíquia',
  lenda: 'Lenda',
};

export interface PelejaBody {
  hp: number;
  dmg: number;
  /** Tiques entre golpes. */
  hit: number;
  /** Alcance medido de borda a borda. */
  range: number;
  /** Passo por tique; 0 = construção. */
  speed: number;
  radius: number;
  /** O que consegue atingir. */
  hits: 'all' | 'ground' | 'build';
  air?: boolean;
  /** Raio do dano em área no alvo. */
  splash?: number;
  /** O dano em área sai em volta do próprio corpo. */
  around?: boolean;
  /** Dispara algo que viaja até o alvo. */
  shot?: boolean;
  /** Atravessa a água. */
  swims?: boolean;
  /** Embala na corrida: golpe seguinte em dobro. */
  charge?: boolean;
  /** Cura este percentual do dano causado. */
  drain?: number;
  /** Empurra o alvo. */
  knock?: number;
  /** Deixa o alvo lento por tantos tiques. */
  slow?: number;
  /** Deixa brasas por onde passa ou bate. */
  embers?: 'trail' | 'hit';
  /** Invisível até chegar perto ou bater. */
  sneaky?: boolean;
  /** Enfurece com menos da metade da vida. */
  fury?: boolean;
  /** Levanta de novo uma vez, com este percentual da vida. */
  rises?: number;
  /** Quem entra em cena quando ele cai. */
  leaves?: PelejaBodyId;
  /** Solta crias de tempos em tempos. */
  spawns?: { body: PelejaBodyId; every: number; count: number };
  /** Queima em volta sem parar (dano a cada 10 tiques). */
  aura?: number;
  /** Tiques de vida de uma construção. */
  life?: number;
}

export interface PelejaSpell {
  radius: number;
  /** Tiques até acontecer. */
  delay: number;
  dmg?: number;
  pulses?: number;
  root?: number;
  /** Tiques de festa: aliados mais rápidos e curados. */
  party?: number;
  heal?: number;
  knock?: number;
}

export interface PelejaCard {
  name: string;
  cost: number;
  rarity: PelejaRarity;
  kind: 'troop' | 'building' | 'spell';
  text: string;
  tip: string;
  body?: PelejaBody;
  count?: number;
  /** Pode entrar em qualquer ponto do campo. */
  anywhere?: boolean;
  spell?: PelejaSpell;
}

export const PELEJA_CARD_IDS = [
  'barro', 'rendeira', 'calangos', 'urubus', 'bode', 'zabumba', 'buscape',
  'vaqueiro', 'corposeco', 'carranca', 'forno', 'rede', 'caju', 'boto', 'fulozinha',
  'curupira', 'lobisomem', 'caipora', 'frevo', 'fogueira', 'perna',
  'boitata', 'mula', 'saci', 'iara', 'boi',
] as const; // prettier-ignore
export type PelejaCardId = (typeof PELEJA_CARD_IDS)[number];
export type PelejaBodyId = PelejaCardId | 'caititu' | 'violeiro' | 'coreto';

export const PELEJA_CARDS: Record<PelejaCardId, PelejaCard> = {
  barro: {
    name: 'Turma de Barro',
    cost: 3,
    rarity: 'folheto',
    kind: 'troop',
    count: 3,
    text: 'Três bonecos de cerâmica que saíram do forno prontos para a briga.',
    tip: 'Boa para cercar quem anda sozinho.',
    body: {
      hp: 300,
      dmg: 62,
      hit: 22,
      range: 40,
      speed: 5,
      radius: 34,
      hits: 'ground',
    },
  },
  rendeira: {
    name: 'Rendeira',
    cost: 3,
    rarity: 'folheto',
    kind: 'troop',
    count: 2,
    text: 'A dupla atira bilros de longe, sem errar o ponto.',
    tip: 'Acerta terra e ar. Deixe sempre atrás de alguém resistente.',
    body: {
      hp: 170,
      dmg: 48,
      hit: 20,
      range: 480,
      speed: 5,
      radius: 32,
      hits: 'all',
      shot: true,
    },
  },
  calangos: {
    name: 'Calangos Ligeiros',
    cost: 2,
    rarity: 'folheto',
    kind: 'troop',
    count: 4,
    text: 'Quatro lagartos com pressa. Mordem e somem.',
    tip: 'Baratos: distraem gigantes e fazem a mão girar.',
    body: {
      hp: 85,
      dmg: 48,
      hit: 20,
      range: 35,
      speed: 8,
      radius: 24,
      hits: 'ground',
    },
  },
  urubus: {
    name: 'Trio de Urubus',
    cost: 3,
    rarity: 'folheto',
    kind: 'troop',
    count: 3,
    text: 'Voam em roda e descem no que estiver dando bobeira.',
    tip: 'Muita gente não alcança o céu. Aproveite.',
    body: {
      hp: 165,
      dmg: 58,
      hit: 21,
      range: 70,
      speed: 7,
      radius: 30,
      hits: 'all',
      air: true,
    },
  },
  bode: {
    name: 'Bode Cabeçudo',
    cost: 4,
    rarity: 'folheto',
    kind: 'troop',
    text: 'Só pensa em dar marrada em parede.',
    tip: 'Ignora tropas e corre direto para as torres.',
    body: {
      hp: 1150,
      dmg: 165,
      hit: 32,
      range: 35,
      speed: 7,
      radius: 46,
      hits: 'build',
    },
  },
  zabumba: {
    name: 'Zabumbeiro',
    cost: 5,
    rarity: 'folheto',
    kind: 'troop',
    text: 'Cada batida da zabumba sacode tudo em volta.',
    tip: 'Aguenta muito e limpa turmas inteiras.',
    body: {
      hp: 1550,
      dmg: 125,
      hit: 32,
      range: 60,
      speed: 3.6,
      radius: 56,
      hits: 'ground',
      splash: 190,
      around: true,
    },
  },
  buscape: {
    name: 'Busca-pé',
    cost: 2,
    rarity: 'folheto',
    kind: 'spell',
    text: 'Fogo de São João solto no meio da turma.',
    tip: 'Limpa calangos e empurra quem estiver leve.',
    spell: { radius: 210, delay: 12, dmg: 170, knock: 90 },
  },
  vaqueiro: {
    name: 'Vaqueiro Encourado',
    cost: 4,
    rarity: 'xilo',
    kind: 'troop',
    text: 'No embalo da vaquejada, a primeira pancada vale por duas.',
    tip: 'Solte de longe para dar tempo de embalar.',
    body: {
      hp: 900,
      dmg: 150,
      hit: 28,
      range: 60,
      speed: 5.4,
      radius: 46,
      hits: 'ground',
      charge: true,
    },
  },
  corposeco: {
    name: 'Corpo-Seco',
    cost: 4,
    rarity: 'xilo',
    kind: 'troop',
    text: 'Nem a terra quis. Suga a força de quem apanha dele.',
    tip: 'Quase imbatível no um contra um; sofre contra turmas.',
    body: {
      hp: 820,
      dmg: 135,
      hit: 24,
      range: 45,
      speed: 4.6,
      radius: 38,
      hits: 'ground',
      drain: 60,
    },
  },
  carranca: {
    name: 'Carranca',
    cost: 3,
    rarity: 'xilo',
    kind: 'building',
    text: 'Cara feia de proa de barco: o grito empurra quem chega perto.',
    tip: 'Plante no meio do seu lado para atrair o Bode e o Boi.',
    body: {
      hp: 720,
      dmg: 70,
      hit: 22,
      range: 520,
      speed: 0,
      radius: 55,
      hits: 'ground',
      shot: true,
      knock: 45,
      life: 600,
    },
  },
  forno: {
    name: 'Forno de Barro',
    cost: 5,
    rarity: 'xilo',
    kind: 'building',
    text: 'Assa calango sem parar.',
    tip: 'Deixe no fundo: a pressão nunca acaba.',
    body: {
      hp: 900,
      dmg: 0,
      hit: 20,
      range: 0,
      speed: 0,
      radius: 60,
      hits: 'ground',
      life: 700,
      spawns: { body: 'calangos', every: 110, count: 2 },
    },
  },
  rede: {
    name: 'Rede de Pesca',
    cost: 3,
    rarity: 'xilo',
    kind: 'spell',
    text: 'Quem cai na rede não anda nem bate.',
    tip: 'Prenda o ataque debaixo das suas torres.',
    spell: { radius: 260, delay: 10, dmg: 90, root: 90 },
  },
  caju: {
    name: 'Chuva de Caju',
    cost: 4,
    rarity: 'xilo',
    kind: 'spell',
    text: 'Quatro rajadas de caju maduro, com castanha e tudo.',
    tip: 'Some com a Rede: ninguém sai de baixo.',
    spell: { radius: 290, delay: 14, dmg: 105, pulses: 4 },
  },
  boto: {
    name: 'Boto Galante',
    cost: 4,
    rarity: 'xilo',
    kind: 'troop',
    text: 'Chega pelo rio, de chapéu branco, direto para o baile.',
    tip: 'Nada pelo riacho e aparece onde ninguém defendeu.',
    body: {
      hp: 860,
      dmg: 175,
      hit: 26,
      range: 50,
      speed: 6.4,
      radius: 38,
      hits: 'ground',
      swims: true,
    },
  },
  fulozinha: {
    name: 'Comadre Fulozinha',
    cost: 4,
    rarity: 'xilo',
    kind: 'troop',
    text: 'O cabelo comprido estala feito chicote para todo lado.',
    tip: 'Acerta terra e ar em volta. Pesadelo de turma pequena.',
    body: {
      hp: 800,
      dmg: 92,
      hit: 24,
      range: 110,
      speed: 5.4,
      radius: 36,
      hits: 'all',
      splash: 200,
      around: true,
    },
  },
  curupira: {
    name: 'Curupira',
    cost: 4,
    rarity: 'reliquia',
    kind: 'troop',
    text: 'Os rastros apontam para trás: só é visto quando já é tarde.',
    tip: 'Fica escondido até chegar perto ou atirar.',
    body: {
      hp: 430,
      dmg: 132,
      hit: 24,
      range: 420,
      speed: 5.4,
      radius: 34,
      hits: 'all',
      shot: true,
      sneaky: true,
    },
  },
  lobisomem: {
    name: 'Lobisomem',
    cost: 4,
    rarity: 'reliquia',
    kind: 'troop',
    text: 'Apanhou, virou bicho. Com pouca vida, bate e corre muito mais.',
    tip: 'Junte com Frevo na hora da fúria.',
    body: {
      hp: 940,
      dmg: 128,
      hit: 22,
      range: 45,
      speed: 5.4,
      radius: 42,
      hits: 'ground',
      fury: true,
    },
  },
  caipora: {
    name: 'Caipora Montada',
    cost: 5,
    rarity: 'reliquia',
    kind: 'troop',
    text: 'Atira montada num caititu. Se ela cai, o bicho segue bravo.',
    tip: 'São duas tropas numa carta só.',
    body: {
      hp: 640,
      dmg: 104,
      hit: 22,
      range: 380,
      speed: 5.4,
      radius: 46,
      hits: 'all',
      shot: true,
      leaves: 'caititu',
    },
  },
  frevo: {
    name: 'Passo de Frevo',
    cost: 3,
    rarity: 'reliquia',
    kind: 'spell',
    text: 'Sombrinha aberta: sua turma acelera e recupera o corpo.',
    tip: 'Solte em cima do ataque que já chegou na torre.',
    spell: { radius: 320, delay: 6, party: 110, heal: 22 },
  },
  fogueira: {
    name: 'Fogueira de São João',
    cost: 4,
    rarity: 'reliquia',
    kind: 'building',
    text: 'Queima quem tenta pular, no chão ou voando baixo.',
    tip: 'Derrete turmas. Ponha no caminho, não atrás da torre.',
    body: {
      hp: 820,
      dmg: 0,
      hit: 20,
      range: 0,
      speed: 0,
      radius: 55,
      hits: 'all',
      life: 520,
      aura: 60,
      splash: 270,
    },
  },
  perna: {
    name: 'Perna Cabeluda',
    cost: 3,
    rarity: 'reliquia',
    kind: 'troop',
    text: 'Assombração do Recife: uma perna só, pulando e dando rasteira.',
    tip: 'Salta o riacho e empurra quem acerta.',
    body: {
      hp: 700,
      dmg: 130,
      hit: 24,
      range: 45,
      speed: 7,
      radius: 32,
      hits: 'ground',
      swims: true,
      knock: 120,
    },
  },
  boitata: {
    name: 'Boitatá',
    cost: 6,
    rarity: 'lenda',
    kind: 'troop',
    text: 'Cobra de fogo. O chão continua queimando depois que ela passa.',
    tip: 'Quem a persegue anda em cima das brasas.',
    body: {
      hp: 1750,
      dmg: 170,
      hit: 28,
      range: 90,
      speed: 4.6,
      radius: 54,
      hits: 'all',
      embers: 'trail',
    },
  },
  mula: {
    name: 'Mula sem Cabeça',
    cost: 5,
    rarity: 'lenda',
    kind: 'troop',
    text: 'Labareda no lugar da cabeça, galope de assustar vila inteira.',
    tip: 'O fogo atinge em área e deixa o chão em brasa.',
    body: {
      hp: 1040,
      dmg: 86,
      hit: 30,
      range: 230,
      speed: 6.4,
      radius: 50,
      hits: 'ground',
      shot: true,
      splash: 120,
      embers: 'hit',
    },
  },
  saci: {
    name: 'Saci',
    cost: 3,
    rarity: 'lenda',
    kind: 'troop',
    anywhere: true,
    text: 'Vem no redemoinho e brota em qualquer canto do campo.',
    tip: 'O redemoinho empurra quem estiver perto na chegada.',
    body: {
      hp: 580,
      dmg: 128,
      hit: 22,
      range: 45,
      speed: 6.4,
      radius: 32,
      hits: 'ground',
    },
  },
  iara: {
    name: 'Iara',
    cost: 4,
    rarity: 'lenda',
    kind: 'troop',
    text: 'O canto amolece as pernas: quem ouve anda e bate devagar.',
    tip: 'Atrás do Boi, ela segura a defesa inteira.',
    body: {
      hp: 510,
      dmg: 52,
      hit: 26,
      range: 520,
      speed: 4.6,
      radius: 36,
      hits: 'all',
      shot: true,
      splash: 130,
      slow: 50,
      swims: true,
    },
  },
  boi: {
    name: 'Boi de Festa',
    cost: 7,
    rarity: 'lenda',
    kind: 'troop',
    text: 'Morre no meio do folguedo e levanta para dançar de novo.',
    tip: 'Só ataca construções. Levanta uma vez, com 45% da vida.',
    body: {
      hp: 2500,
      dmg: 230,
      hit: 34,
      range: 45,
      speed: 3.6,
      radius: 66,
      hits: 'build',
      rises: 45,
    },
  },
};

/** Corpos que não são carta. */
export const PELEJA_EXTRAS: Record<
  'caititu' | 'violeiro' | 'coreto',
  PelejaBody
> = {
  caititu: {
    hp: 520,
    dmg: 88,
    hit: 20,
    range: 35,
    speed: 7,
    radius: 38,
    hits: 'ground',
  },
  violeiro: {
    hp: 1450,
    dmg: 50,
    hit: 17,
    range: 620,
    speed: 0,
    radius: 95,
    hits: 'all',
    shot: true,
  },
  coreto: {
    hp: 2300,
    dmg: 62,
    hit: 20,
    range: 580,
    speed: 0,
    radius: 130,
    hits: 'all',
    shot: true,
  },
};
export const pelejaBody = (id: PelejaBodyId): PelejaBody =>
  id === 'caititu' || id === 'violeiro' || id === 'coreto'
    ? PELEJA_EXTRAS[id]
    : PELEJA_CARDS[id].body!;

// ----- Evolução das cartas ---------------------------------------------------

export const PELEJA_MAX_LEVEL = 10;
/** Amistosos e treino em pé de igualdade usam este nível para todos. */
export const PELEJA_FRIENDLY_LEVEL = 5;
/** Vida e dano por nível: +8% do valor base a cada um. */
export const pelejaScale = (value: number, level: number): number =>
  Math.round((value * (100 + 8 * (level - 1))) / 100);

const COPIES = [4, 8, 16, 30, 50, 80, 120, 170, 240];
const COINS = [30, 70, 150, 300, 550, 900, 1400, 2100, 3000];
const COPY_SHARE: Record<PelejaRarity, number> = {
  folheto: 1,
  xilo: 2,
  reliquia: 5,
  lenda: 12,
};
/** Preço para sair de `level`; null no nível máximo. */
export function pelejaUpgrade(
  card: PelejaCardId,
  level: number,
): { copies: number; coins: number } | null {
  if (level >= PELEJA_MAX_LEVEL) return null;
  return {
    copies: Math.ceil(
      COPIES[level - 1] / COPY_SHARE[PELEJA_CARDS[card].rarity],
    ),
    coins: COINS[level - 1],
  };
}
