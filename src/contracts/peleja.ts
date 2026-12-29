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
  { name: 'Lenda dos Mundos', from: 2400 },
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
  ranked: { win: 30, draw: 15, loss: 10, packsPerDay: 6 },
  cpu: { win: 12, draw: 5, loss: 5, packsPerDay: 2, paidPerDay: 15 },
} as const;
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
  'faiscas', 'ponteiros', 'goteiras', 'cuco', 'bolinho', 'forcudo', 'confete', 'garoa', 'torreta',
]; // prettier-ignore
export const PELEJA_FIRST_DECK: readonly PelejaCardId[] = [
  'faiscas', 'ponteiros', 'goteiras', 'cuco', 'bolinho', 'confete', 'garoa', 'torreta',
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
}
export interface PelejaLive {
  id: string;
  mode: PelejaMode;
  side: PelejaSide;
  players: [PelejaRival, PelejaRival];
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
  rival: PelejaRival;
  trophies: number;
  coins: number;
  pack: PelejaPack | null;
  /** Patente nova alcançada agora. */
  promoted: string | null;
}
export interface PelejaFriend {
  userId: string;
  name: string;
  tag: string;
  trophies: number;
  online: boolean;
  busy: boolean;
  status: 'FRIEND' | 'SENT' | 'RECEIVED';
}
export interface PelejaRankRow {
  rank: number;
  userId: string;
  name: string;
  trophies: number;
  value: number;
}
export interface PelejaHistoryRow {
  id: string;
  at: number;
  mode: PelejaMode;
  rival: string;
  crowns: [number, number];
  result: 'win' | 'loss' | 'draw';
  trophies: number;
}
export interface PelejaChallenge {
  from: string;
  name: string;
  trophies: number;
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
  queued: boolean;
  room: string | null;
}

// ----- Operações -------------------------------------------------------------

const none = z.object({});
const card = z.enum(PELEJA_CARD_IDS);
const user = z.object({ userId: z.uuid() });
const slot = z.number().int().min(0);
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
  room_join: z.object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .pipe(z.string().regex(/^[A-Z2-9]{5}$/, 'Código inválido')),
  }),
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
}
type MeOps =
  'tutorial_done' | 'deck_save' | 'deck_use' | 'upgrade' | 'daily' | 'buy';
export type PelejaOutput<K extends PelejaOp> = K extends keyof Outputs
  ? Outputs[K]
  : K extends MeOps
    ? PelejaMe
    : null;
