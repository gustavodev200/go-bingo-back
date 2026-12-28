/**
 * Cartas do Coroa de Cinzas (código interno "peleja"): a única tabela de balanceamento, lida pelo servidor, pela
 * simulação e pela interface. Distâncias em centésimos de passo (100 = 1 passo);
 * tempos em tiques de 50 ms.
 */
export const PELEJA_RARITIES = ['ferro', 'prata', 'ouro', 'coroa'] as const;
export type PelejaRarity = (typeof PELEJA_RARITIES)[number];
export const PELEJA_RARITY_NAMES: Record<PelejaRarity, string> = {
  ferro: 'Ferro',
  prata: 'Prata',
  ouro: 'Ouro',
  coroa: 'Coroa',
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
  /** Tiques de bênção: aliados mais rápidos e curados. */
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
  'lanceiros', 'cacadoras', 'ladroes', 'corvos', 'javali', 'carrasco', 'frasco',
  'cavaleiro', 'conde', 'balista', 'taverna', 'raizes', 'estrelas', 'corsaria', 'dancarina',
  'reiladrao', 'lobisomem', 'princesa', 'bencao', 'braseiro', 'gargula',
  'dragao', 'piromante', 'arquimago', 'bruxa', 'rei',
] as const; // prettier-ignore
export type PelejaCardId = (typeof PELEJA_CARD_IDS)[number];
export type PelejaBodyId = PelejaCardId | 'cervo' | 'torre' | 'castelo';

export const PELEJA_CARDS: Record<PelejaCardId, PelejaCard> = {
  lanceiros: {
    name: 'Lanceiros do Portão',
    cost: 3,
    rarity: 'ferro',
    kind: 'troop',
    count: 3,
    text: 'Três recrutas, três lanças e nenhuma vontade de recuar.',
    tip: 'Bons para cercar quem anda sozinho.',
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
  cacadoras: {
    name: 'Caçadoras do Bosque',
    cost: 3,
    rarity: 'ferro',
    kind: 'troop',
    count: 2,
    text: 'A dupla solta flechas de longe e quase nunca erra.',
    tip: 'Acertam terra e ar. Deixe sempre atrás de alguém resistente.',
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
  ladroes: {
    name: 'Ladrões de Beco',
    cost: 2,
    rarity: 'ferro',
    kind: 'troop',
    count: 4,
    text: 'Quatro capuzes com pressa. Furam, roubam e somem.',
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
  corvos: {
    name: 'Corvos da Forca',
    cost: 3,
    rarity: 'ferro',
    kind: 'troop',
    count: 3,
    text: 'Trazem más notícias no bico e garras nas patas.',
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
  javali: {
    name: 'Javali de Cerco',
    cost: 4,
    rarity: 'ferro',
    kind: 'troop',
    text: 'Blindado de ferro, só sabe derrubar portão.',
    tip: 'Ignora tropas e corre direto para as torres.',
    body: {
      hp: 1230,
      dmg: 165,
      hit: 32,
      range: 35,
      speed: 7,
      radius: 46,
      hits: 'build',
    },
  },
  carrasco: {
    name: 'Carrasco Real',
    cost: 5,
    rarity: 'ferro',
    kind: 'troop',
    text: 'Um giro do machado e a fila inteira cai.',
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
  frasco: {
    name: 'Fogo de Alquimista',
    cost: 2,
    rarity: 'ferro',
    kind: 'spell',
    text: 'O frasco quebra, o chão explode.',
    tip: 'Limpa ladrões e empurra quem estiver leve.',
    spell: { radius: 210, delay: 12, dmg: 170, knock: 90 },
  },
  cavaleiro: {
    name: 'Cavaleiro de Torneio',
    cost: 4,
    rarity: 'prata',
    kind: 'troop',
    text: 'Lança baixa, galope solto: a primeira pancada vale por duas.',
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
  conde: {
    name: 'Conde Pálido',
    cost: 4,
    rarity: 'prata',
    kind: 'troop',
    text: 'Janta à meia-noite. Suga a vida de quem ele fere.',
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
  balista: {
    name: 'Balista',
    cost: 3,
    rarity: 'prata',
    kind: 'building',
    text: 'Cada virote atravessa o escudo e joga o dono para trás.',
    tip: 'Plante no meio do seu lado para atrair o Javali e o Rei.',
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
  taverna: {
    name: 'Taverna dos Ladrões',
    cost: 5,
    rarity: 'prata',
    kind: 'building',
    text: 'Tem sempre mais gente saindo pela porta dos fundos.',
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
      spawns: { body: 'ladroes', every: 110, count: 2 },
    },
  },
  raizes: {
    name: 'Raízes da Bruxa',
    cost: 3,
    rarity: 'prata',
    kind: 'spell',
    text: 'A terra agarra os pés: ninguém anda nem bate.',
    tip: 'Prenda o ataque debaixo das suas torres.',
    spell: { radius: 260, delay: 10, dmg: 90, root: 90 },
  },
  estrelas: {
    name: 'Queda das Estrelas',
    cost: 4,
    rarity: 'prata',
    kind: 'spell',
    text: 'O céu desaba em quatro levas de pedra em chamas.',
    tip: 'Some com as Raízes: ninguém sai de baixo.',
    spell: { radius: 290, delay: 14, dmg: 105, pulses: 4 },
  },
  corsaria: {
    name: 'Corsária do Rio Negro',
    cost: 4,
    rarity: 'prata',
    kind: 'troop',
    text: 'Não paga pedágio de ponte: chega pela água, de sabre na mão.',
    tip: 'Cruza o rio e aparece onde ninguém defendeu.',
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
  dancarina: {
    name: 'Dançarina de Lâminas',
    cost: 4,
    rarity: 'prata',
    kind: 'troop',
    text: 'Gira com duas espadas e corta para todo lado.',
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
  reiladrao: {
    name: 'Rei dos Ladrões',
    cost: 4,
    rarity: 'ouro',
    kind: 'troop',
    text: 'Ninguém vê o capuz. Só ouve o clique da besta.',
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
    name: 'Lobo Amaldiçoado',
    cost: 4,
    rarity: 'ouro',
    kind: 'troop',
    text: 'Quanto mais apanha, menos homem sobra.',
    tip: 'Com pouca vida, bate e corre muito mais. Junte com a Bênção.',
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
  princesa: {
    name: 'Princesa do Cervo Branco',
    cost: 5,
    rarity: 'ouro',
    kind: 'troop',
    text: 'Trocou a coroa pelo arco. Se ela cai, o cervo luta sozinho.',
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
      leaves: 'cervo',
    },
  },
  bencao: {
    name: 'Bênção da Rainha',
    cost: 3,
    rarity: 'ouro',
    kind: 'spell',
    text: 'Luz dourada: seu exército acelera e fecha as feridas.',
    tip: 'Solte em cima do ataque que já chegou na torre.',
    spell: { radius: 320, delay: 6, party: 110, heal: 22 },
  },
  braseiro: {
    name: 'Braseiro Rúnico',
    cost: 4,
    rarity: 'ouro',
    kind: 'building',
    text: 'As runas acendem e o ar em volta queima.',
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
  gargula: {
    name: 'Gárgula do Campanário',
    cost: 3,
    rarity: 'ouro',
    kind: 'troop',
    text: 'Pedra que acorda, salta o rio e cai com tudo.',
    tip: 'Passa por cima da água e empurra quem acerta.',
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
  dragao: {
    name: 'Dragão de Cinzas',
    cost: 6,
    rarity: 'coroa',
    kind: 'troop',
    text: 'Velho demais para voar, quente demais para encarar.',
    tip: 'O chão continua queimando por onde ele passa.',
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
  piromante: {
    name: 'Piromante',
    cost: 5,
    rarity: 'coroa',
    kind: 'troop',
    text: 'Aprendeu magia para acender velas. Exagerou.',
    tip: 'A bola de fogo atinge em área e deixa brasas no chão.',
    body: {
      hp: 960,
      dmg: 80,
      hit: 30,
      range: 230,
      speed: 5.8,
      radius: 50,
      hits: 'ground',
      shot: true,
      splash: 120,
      embers: 'hit',
    },
  },
  arquimago: {
    name: 'Arquimago Errante',
    cost: 3,
    rarity: 'coroa',
    kind: 'troop',
    anywhere: true,
    text: 'Abre um portal e pisa em qualquer canto do campo.',
    tip: 'A chegada empurra quem estiver perto.',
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
  bruxa: {
    name: 'Bruxa da Geada',
    cost: 4,
    rarity: 'coroa',
    kind: 'troop',
    text: 'O sopro dela congela as juntas: quem sente anda e bate devagar.',
    tip: 'Atrás do Rei Caveira, ela segura a defesa inteira.',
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
  rei: {
    name: 'Rei Caveira',
    cost: 7,
    rarity: 'coroa',
    kind: 'troop',
    text: 'Morreu coroado. Levanta para reinar de novo.',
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
export const PELEJA_EXTRAS: Record<'cervo' | 'torre' | 'castelo', PelejaBody> =
  {
    cervo: {
      hp: 520,
      dmg: 88,
      hit: 20,
      range: 35,
      speed: 7,
      radius: 38,
      hits: 'ground',
    },
    torre: {
      hp: 1450,
      dmg: 50,
      hit: 17,
      range: 620,
      speed: 0,
      radius: 95,
      hits: 'all',
      shot: true,
    },
    castelo: {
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
  id === 'cervo' || id === 'torre' || id === 'castelo'
    ? PELEJA_EXTRAS[id]
    : PELEJA_CARDS[id].body!;

/** Nome das cartas na primeira versão do jogo, para converter coleções salvas. */
export const PELEJA_OLD_CARDS: Readonly<Record<string, PelejaCardId>> = {
  barro: 'lanceiros',
  rendeira: 'cacadoras',
  calangos: 'ladroes',
  urubus: 'corvos',
  bode: 'javali',
  zabumba: 'carrasco',
  buscape: 'frasco',
  vaqueiro: 'cavaleiro',
  corposeco: 'conde',
  carranca: 'balista',
  forno: 'taverna',
  rede: 'raizes',
  caju: 'estrelas',
  boto: 'corsaria',
  fulozinha: 'dancarina',
  curupira: 'reiladrao',
  caipora: 'princesa',
  frevo: 'bencao',
  fogueira: 'braseiro',
  perna: 'gargula',
  boitata: 'dragao',
  mula: 'piromante',
  saci: 'arquimago',
  iara: 'bruxa',
  boi: 'rei',
};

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
  ferro: 1,
  prata: 2,
  ouro: 5,
  coroa: 12,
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
