import { z } from 'zod';
import {
  PELEJA_CARD_IDS,
  PELEJA_CARDS,
  type PelejaCardId,
  type PelejaRarity,
} from './peleja-cards';
import type { PelejaMove, PelejaSide, PelejaVerdict } from './peleja-sim';

export const PELEJA_NAMESPACE = '/peleja';
export const PelejaEvents = {
  CALL: 'peleja:call',
  /** Partida começou (ou recomeçou, depois de uma queda). */
  MATCH: 'peleja:match',
  MOVE: 'peleja:move',
  TICK: 'peleja:tick',
  HAND: 'peleja:hand',
  EMOTE: 'peleja:emote',
  LINK: 'peleja:link',
  /** Alguém da dupla quer se render. */
  QUIT: 'peleja:quit',
  /** Equipe das duplas mudou (ou acabou). */
  PARTY: 'peleja:party',
  END: 'peleja:end',
  CHALLENGE: 'peleja:challenge',
  ROOM: 'peleja:room',
  /** Algo mudou fora da partida (amizade): recarregue. */
  CHANGED: 'peleja:changed',
} as const;

// ----- Patentes --------------------------------------------------------------

export const PELEJA_RANKS = [
  { name: 'Novato', from: 0 },
  { name: 'Aprendiz', from: 150 },
  { name: 'Duelista', from: 350 },
  { name: 'Veterano', from: 600 },
  { name: 'Elite', from: 900 },
  { name: 'Mestre', from: 1300 },
  { name: 'Campeão', from: 1800 },
  { name: 'Lenda das Capas', from: 2400 },
] as const;
export interface PelejaRankInfo {
  tier: number;
  name: string;
  /** III, II, I; vazio na última patente. */
  division: string;
  from: number;
  next: number | null;
}
export function pelejaRank(trophies: number): PelejaRankInfo {
  let tier = 0;
  while (
    tier + 1 < PELEJA_RANKS.length &&
    trophies >= PELEJA_RANKS[tier + 1].from
  )
    tier++;
  const { name, from } = PELEJA_RANKS[tier];
  const next = PELEJA_RANKS[tier + 1]?.from ?? null;
  if (next === null) return { tier, name, division: '', from, next };
  const step = Math.min(2, Math.floor(((trophies - from) * 3) / (next - from)));
  return { tier, name, division: ['III', 'II', 'I'][step], from, next };
}
/** Troféus em jogo: vale mais vencer quem está acima. Patente alcançada nunca se perde. */
export function pelejaTrophies(
  mine: number,
  theirs: number,
  result: 'win' | 'loss' | 'draw',
): number {
  if (result === 'draw') return 0;
  const gap = Math.max(-10, Math.min(10, Math.round((theirs - mine) / 25)));
  if (result === 'win') return 30 + gap;
  return Math.max(pelejaRank(mine).from, mine - (20 - gap)) - mine;
}

// ----- Nível do jogador ------------------------------------------------------

/** XP para sair do nível: 100, 140, 180… */
export const pelejaXpFor = (level: number): number => 100 + 40 * (level - 1);
export interface PelejaLevelInfo {
  level: number;
  /** XP já feito dentro do nível e quanto ele pede. */
  into: number;
  need: number;
}
/** Nível é conquista e prêmio; não muda a força das cartas. */
export function pelejaLevel(xp: number): PelejaLevelInfo {
  let level = 1;
  let into = Math.max(0, Math.floor(xp));
  while (into >= pelejaXpFor(level)) into -= pelejaXpFor(level++);
  return { level, into, need: pelejaXpFor(level) };
}
/** A cada tantos níveis a cápsula é Suprema; nos outros, de Batalha. */
export const PELEJA_BIG_LEVEL = 5;

// ----- Baús, prêmios e feira -------------------------------------------

export const PELEJA_PACKS = {
  feira: { name: 'Cápsula de Batalha', draws: 3, coins: [20, 45] },
  diario: { name: 'Cápsula do Dia', draws: 4, coins: [40, 80] },
  patente: { name: 'Cápsula Suprema', draws: 6, coins: [100, 180] },
} as const;
export type PelejaPack = keyof typeof PELEJA_PACKS;
/** Chance de cada raridade por sorteio (em mil). Épica e Lendária saem a partir da patente indicada. */
export const PELEJA_ODDS: Record<
  PelejaRarity,
  { weight: number; tier: number; copies: readonly [number, number] }
> = {
  ferro: { weight: 600, tier: 0, copies: [4, 9] },
  prata: { weight: 270, tier: 0, copies: [2, 5] },
  ouro: { weight: 100, tier: 1, copies: [1, 3] },
  coroa: { weight: 30, tier: 2, copies: [1, 2] },
};
/** A cada tantos baús, um traz carta inédita garantida (se ainda faltar alguma liberada). */
export const PELEJA_NEW_CARD_EVERY = 3;
export const PELEJA_PRIZES = {
  /** Contra gente, participar vale o mesmo para quem ganha e para quem perde. */
  ranked: { coins: 30, packsPerDay: 6 },
  /** Amistosos pagam igual, até este número por dia. */
  friend: { coins: 30, paidPerDay: 10 },
  cpu: { win: 12, draw: 5, loss: 5, packsPerDay: 2, paidPerDay: 15 },
} as const;
export const PELEJA_XP: Record<
  PelejaMode,
  Record<'win' | 'draw' | 'loss', number>
> = {
  ranked: { win: 100, draw: 60, loss: 40 },
  friend: { win: 60, draw: 40, loss: 30 },
  cpu: { win: 25, draw: 12, loss: 10 },
};
/** Partida encerrada por desistência antes disto (1 minuto) não paga quem desistiu. */
export const PELEJA_SHORT_TICKS = 1200;
export const PELEJA_OFFER_PRICE: Record<PelejaRarity, number> = {
  ferro: 6,
  prata: 18,
  ouro: 60,
  coroa: 220,
};

/** A carta já pode aparecer para quem chegou a esta patente? */
export const pelejaUnlocked = (card: PelejaCardId, tier: number): boolean => {
  const def = PELEJA_CARDS[card];
  return tier >= Math.max(PELEJA_ODDS[def.rarity].tier, def.unlock ?? 0);
};

export const PELEJA_DECK_SIZE = 8;
export const PELEJA_DECKS = 3;
export const PELEJA_STARTERS: readonly PelejaCardId[] = [
  'recrutas', 'vigias', 'respingos', 'corujas', 'ariete', 'guindaste', 'fumaca', 'represa', 'torreta',
]; // prettier-ignore
export const PELEJA_FIRST_DECK: readonly PelejaCardId[] = [
  'recrutas', 'vigias', 'respingos', 'corujas', 'ariete', 'fumaca', 'represa', 'torreta',
]; // prettier-ignore
export const PELEJA_EMOTES = [
  'Bora!',
  'Que golpe!',
  'Segura essa!',
  'Quase!',
  'Boa luta!',
  'Mandou bem!',
] as const;
export const pelejaDeckCost = (deck: readonly PelejaCardId[]) =>
  deck.reduce((sum, id) => sum + PELEJA_CARDS[id].cost, 0) /
  Math.max(1, deck.length);

// ----- Retratos --------------------------------------------------------------

export interface PelejaOwned {
  /** Nível e cópias guardadas para a próxima melhoria. */
  l: number;
  n: number;
}
export interface PelejaOffer {
  card: PelejaCardId;
  copies: number;
  price: number;
  sold: boolean;
}
export interface PelejaPlayerState {
  cards: Partial<Record<PelejaCardId, PelejaOwned>>;
  decks: PelejaCardId[][];
  deck: number;
  packs: Record<PelejaPack, number>;
  /** Cápsulas abertas desde a última carta inédita. */
  dry: number;
  /** Contadores do dia (AAAA-MM-DD, horário de Brasília). */
  day: {
    key: string;
    daily: boolean;
    ranked: number;
    cpuPacks: number;
    cpuPaid: number;
    /** Amistosos pagos hoje; ausente em dias salvos antes das duplas. */
    friendly?: number;
    bought: number[];
  };
  tutorial: boolean;
}
export interface PelejaMe {
  now: number;
  userId: string;
  name: string;
  tag: string;
  coins: number;
  trophies: number;
  best: number;
  xp: number;
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  season: { key: string; points: number; endsAt: number };
  state: PelejaPlayerState;
  offers: PelejaOffer[];
  /** Pedidos de amizade esperando resposta. */
  requests: number;
}
export type PelejaMode = 'ranked' | 'friend' | 'cpu';
export interface PelejaRival {
  /** null = máquina. */
  userId: string | null;
  name: string;
  trophies: number;
  towers: number;
  level: number;
}
export interface PelejaLive {
  id: string;
  mode: PelejaMode;
  duo: boolean;
  side: PelejaSide;
  /** Meu lugar em `players`; nas duplas, meu par é o lugar (seat + 2) % 4. */
  seat: number;
  /** Dois no um contra um, quatro nas duplas; lugar par = lado 0. */
  players: PelejaRival[];
  /** Tique atual do servidor; negativo = contagem regressiva. */
  tick: number;
  log: PelejaMove[];
  hand: PelejaHand;
}
export interface PelejaHand {
  cards: PelejaCardId[];
  next: PelejaCardId;
}
export interface PelejaEnd {
  id: string;
  mode: PelejaMode;
  side: PelejaSide;
  verdict: PelejaVerdict;
  /** Alguém entregou a partida. */
  gaveUp: boolean;
  duo: boolean;
  rivals: PelejaRival[];
  mate: PelejaRival | null;
  trophies: number;
  coins: number;
  xp: number;
  /** XP total depois da partida. */
  xpTotal: number;
  /** Nível novo alcançado agora. */
  leveled: number | null;
  pack: PelejaPack | null;
  /** Patente nova alcançada agora. */
  promoted: string | null;
}
/** Equipe das duplas: os dois primeiros são o time Azul; os outros dois, o Vermelho. */
export interface PelejaParty {
  code: string;
  host: string;
  members: { userId: string; name: string; trophies: number; level: number }[];
  searching: boolean;
}
export interface PelejaFriend {
  userId: string;
  name: string;
  tag: string;
  trophies: number;
  level: number;
  online: boolean;
  busy: boolean;
  status: 'FRIEND' | 'SENT' | 'RECEIVED';
}
export interface PelejaRankRow {
  rank: number;
  userId: string;
  name: string;
  trophies: number;
  level: number;
  value: number;
}
export interface PelejaHistoryRow {
  id: string;
  at: number;
  mode: PelejaMode;
  duo: boolean;
  rival: string;
  mate: string | null;
  crowns: [number, number];
  result: 'win' | 'loss' | 'draw';
  trophies: number;
}
export interface PelejaChallenge {
  from: string;
  name: string;
  trophies: number;
  /** Convite para equipe de duplas, em vez de duelo. */
  party?: boolean;
}
export interface PelejaLoot {
  coins: number;
  cards: { card: PelejaCardId; copies: number; fresh: boolean }[];
  /** Cópias além do nível máximo viram florins. */
  refund: number;
}
/** O que o aparelho encontra ao conectar. */
export interface PelejaHello {
  me: PelejaMe;
  live: PelejaLive | null;
  queued: 'solo' | 'duo' | null;
  room: string | null;
  party: PelejaParty | null;
}

// ----- Operações -------------------------------------------------------------

const none = z.object({});
const card = z.enum(PELEJA_CARD_IDS);
const user = z.object({ userId: z.uuid() });
const slot = z.number().int().min(0);
const code = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(z.string().regex(/^[A-Z2-9]{5}$/, 'Código inválido')),
});
export const pelejaCallSchema = z.object({
  op: z.string().max(24),
  data: z.unknown().optional(),
});
export const PELEJA_OPS = {
  hello: none,
  tutorial_done: none,
  deck_save: z.object({
    index: slot.max(PELEJA_DECKS - 1),
    cards: z
      .array(card)
      .length(
        PELEJA_DECK_SIZE,
        `O baralho precisa de ${PELEJA_DECK_SIZE} cartas`,
      )
      .refine((c) => new Set(c).size === c.length, 'Carta repetida no baralho'),
  }),
  deck_use: z.object({ index: slot.max(PELEJA_DECKS - 1) }),
  upgrade: z.object({ card }),
  open: z.object({ pack: z.enum(['feira', 'diario', 'patente']) }),
  daily: none,
  buy: z.object({ slot: slot.max(3) }),
  ranking: z.object({ scope: z.enum(['global', 'season', 'friends']) }),
  history: none,
  friends: none,
  friend_add: z.object({
    tag: z
      .string()
      .trim()
      .toUpperCase()
      .transform((t) => t.replace(/^#/, ''))
      .pipe(z.string().regex(/^[A-Z2-9]{7}$/, 'Selo inválido')),
  }),
  friend_accept: user,
  friend_remove: user,
  queue: none,
  leave: none,
  train: none,
  room_create: none,
  room_join: code,
  /** Duplas: sozinho ou com a equipe montada. */
  duo_queue: none,
  /** Duplas com robôs nos lugares vazios. */
  duo_bots: none,
  party_create: none,
  party_join: code,
  party_invite: user,
  /** Troca os times da equipe de quatro. */
  party_mix: none,
  /** Amistoso de duplas, com a equipe de quatro. */
  party_start: none,
  challenge: user,
  challenge_answer: z.object({ from: z.uuid(), accept: z.boolean() }),
  play: z.object({ card, x: z.number().finite(), y: z.number().finite() }),
  emote: z.object({ id: slot.max(PELEJA_EMOTES.length - 1) }),
  surrender: none,
} as const;
export type PelejaOp = keyof typeof PELEJA_OPS;
export type PelejaInput<K extends PelejaOp> = z.input<(typeof PELEJA_OPS)[K]>;
export type PelejaParsed<K extends PelejaOp> = z.output<(typeof PELEJA_OPS)[K]>;
interface Outputs {
  hello: PelejaHello;
  open: { loot: PelejaLoot; me: PelejaMe };
  ranking: { rows: PelejaRankRow[]; me: PelejaRankRow | null };
  history: PelejaHistoryRow[];
  friends: PelejaFriend[];
  friend_add: PelejaFriend[];
  friend_accept: PelejaFriend[];
  friend_remove: PelejaFriend[];
  room_create: { code: string };
  party_create: PelejaParty;
}
type MeOps =
  'tutorial_done' | 'deck_save' | 'deck_use' | 'upgrade' | 'daily' | 'buy';
export type PelejaOutput<K extends PelejaOp> = K extends keyof Outputs
  ? Outputs[K]
  : K extends MeOps
    ? PelejaMe
    : null;
