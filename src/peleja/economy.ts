import {
  PELEJA_BIG_LEVEL,
  PELEJA_CARD_IDS,
  PELEJA_CARDS,
  PELEJA_DECKS,
  PELEJA_FIRST_DECK,
  PELEJA_MAX_LEVEL,
  PELEJA_NEW_CARD_EVERY,
  PELEJA_ODDS,
  PELEJA_OFFER_PRICE,
  PELEJA_OLD_CARDS,
  PELEJA_PACKS,
  PELEJA_PRIZES,
  PELEJA_RARITIES,
  PELEJA_STARTERS,
  PELEJA_XP,
  pelejaLevel,
  pelejaRank,
  pelejaTrophies,
  pelejaUnlocked,
  pelejaUpgrade,
  type PelejaCardId,
  type PelejaLoot,
  type PelejaMode,
  type PelejaOffer,
  type PelejaPack,
  type PelejaPlayerState,
  type PelejaRarity,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import type { RandomInt } from '../core/random';

/** Regras puras da coleção e dos prêmios: recebem o jogador, mudam ou recusam. */
export interface Purse {
  coins: number;
  trophies: number;
  best: number;
  xp: number;
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  seasonKey: string;
  seasonPoints: number;
  state: PelejaPlayerState;
}

/** Dia e mês viram à meia-noite de Brasília (UTC-3, sem horário de verão). */
const local = (now: number) => new Date(now - 3 * 3_600_000).toISOString();
export const dayKey = (now: number) => local(now).slice(0, 10);
export const seasonKey = (now: number) => local(now).slice(0, 7);
export function seasonEnd(key: string): number {
  const [y, m] = key.split('-').map(Number);
  return Date.UTC(y, m, 1, 3);
}

const newDay = (key: string): PelejaPlayerState['day'] => ({
  key,
  daily: false,
  ranked: 0,
  cpuPacks: 0,
  cpuPaid: 0,
  friendly: 0,
  bought: [],
});
export function newPlayer(now: number): Purse {
  return {
    coins: 100,
    trophies: 0,
    best: 0,
    xp: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    streak: 0,
    seasonKey: seasonKey(now),
    seasonPoints: 0,
    state: {
      cards: Object.fromEntries(
        PELEJA_STARTERS.map((id) => [id, { l: 1, n: 0 }]),
      ),
      decks: Array.from({ length: PELEJA_DECKS }, () => [...PELEJA_FIRST_DECK]),
      deck: 0,
      packs: { feira: 1, diario: 0, patente: 0 },
      dry: PELEJA_NEW_CARD_EVERY - 1,
      day: newDay(dayKey(now)),
      tutorial: false,
    },
  };
}

/** Coleção salva com os nomes antigos das cartas passa para os atuais; repetir não muda nada. */
export function modernize(state: PelejaPlayerState): PelejaPlayerState {
  const now = (id: string) => PELEJA_OLD_CARDS[id] ?? (id as PelejaCardId);
  state.cards = Object.fromEntries(
    Object.entries(state.cards).map(([id, own]) => [now(id), own]),
  );
  state.decks = state.decks.map((deck) => deck.map(now));
  return state;
}

/** Vira o dia e a temporada quando preciso. */
export function settle(p: Purse, now: number): void {
  if (p.state.day.key !== dayKey(now)) p.state.day = newDay(dayKey(now));
  if (p.seasonKey !== seasonKey(now)) {
    p.seasonKey = seasonKey(now);
    p.seasonPoints = 0;
  }
}

export function saveDeck(p: Purse, index: number, cards: PelejaCardId[]): void {
  if (cards.some((c) => !p.state.cards[c]))
    throw new DomainError('INVALID_STATE', 'Você ainda não tem essa carta');
  p.state.decks[index] = cards;
  p.state.deck = index;
}

export function upgrade(p: Purse, card: PelejaCardId): void {
  const own = p.state.cards[card];
  if (!own)
    throw new DomainError('INVALID_STATE', 'Você ainda não tem essa carta');
  const price = pelejaUpgrade(card, own.l);
  if (!price)
    throw new DomainError('INVALID_STATE', 'Carta já está no nível máximo');
  if (own.n < price.copies)
    throw new DomainError('INVALID_STATE', 'Faltam cópias desta carta');
  pay(p, price.coins);
  own.n -= price.copies;
  own.l++;
}

function pay(p: Purse, coins: number): void {
  if (p.coins < coins)
    throw new DomainError('INSUFFICIENT_COINS', 'Faltam florins');
  p.coins -= coins;
}

/** Entrega cópias; o que passar do nível máximo volta como florins. */
export function give(
  p: Purse,
  card: PelejaCardId,
  copies: number,
): { fresh: boolean; refund: number } {
  const own = p.state.cards[card];
  if (!own) {
    p.state.cards[card] = { l: 1, n: copies - 1 };
    return { fresh: true, refund: 0 };
  }
  let need = 0;
  for (let l = own.l; l < PELEJA_MAX_LEVEL; l++)
    need += pelejaUpgrade(card, l)!.copies;
  const kept = Math.min(copies, Math.max(0, need - own.n));
  own.n += kept;
  const refund =
    (copies - kept) *
    Math.ceil(PELEJA_OFFER_PRICE[PELEJA_CARDS[card].rarity] / 2);
  p.coins += refund;
  return { fresh: false, refund };
}

/** Cartas da raridade que a melhor patente do jogador já libera. */
const of = (p: Purse, rarity: PelejaRarity) => {
  const { tier } = pelejaRank(p.best);
  return PELEJA_CARD_IDS.filter(
    (id) => PELEJA_CARDS[id].rarity === rarity && pelejaUnlocked(id, tier),
  );
};
/** Raridades já liberadas pela melhor patente alcançada. */
const unlocked = (p: Purse) => {
  const { tier } = pelejaRank(p.best);
  return PELEJA_RARITIES.filter((r) => PELEJA_ODDS[r].tier <= tier);
};
function drawRarity(open: PelejaRarity[], random: RandomInt): PelejaRarity {
  let roll = random(
    0,
    open.reduce((sum, r) => sum + PELEJA_ODDS[r].weight, 0),
  );
  for (const r of open) {
    roll -= PELEJA_ODDS[r].weight;
    if (roll < 0) return r;
  }
  return open[0];
}

export function openPack(
  p: Purse,
  pack: PelejaPack,
  random: RandomInt,
): PelejaLoot {
  if (p.state.packs[pack] <= 0)
    throw new DomainError('INVALID_STATE', 'Nenhuma cápsula dessa para abrir');
  p.state.packs[pack]--;
  const def = PELEJA_PACKS[pack];
  const open = unlocked(p);
  const picked = new Map<PelejaCardId, number>();
  const take = (card: PelejaCardId) => {
    const [min, max] = PELEJA_ODDS[PELEJA_CARDS[card].rarity].copies;
    picked.set(card, random(min, max + 1));
  };
  p.state.dry++;
  if (p.state.dry >= PELEJA_NEW_CARD_EVERY) {
    const missing = open.map((r) => of(p, r).filter((c) => !p.state.cards[c]));
    const any = open.filter((_, i) => missing[i].length > 0);
    if (any.length) {
      const pool = missing[open.indexOf(drawRarity(any, random))];
      take(pool[random(0, pool.length)]);
    }
  }
  while (picked.size < def.draws) {
    const pool = of(p, drawRarity(open, random)).filter((c) => !picked.has(c));
    if (pool.length) take(pool[random(0, pool.length)]);
  }
  const loot: PelejaLoot = {
    coins: random(def.coins[0], def.coins[1] + 1),
    cards: [],
    refund: 0,
  };
  p.coins += loot.coins;
  for (const [card, copies] of picked) {
    const { fresh, refund } = give(p, card, copies);
    loot.cards.push({ card, copies, fresh });
    loot.refund += refund;
  }
  if (loot.cards.some((c) => c.fresh)) p.state.dry = 0;
  return loot;
}

export function claimDaily(p: Purse): void {
  if (p.state.day.daily)
    throw new DomainError('INVALID_STATE', 'A cápsula de hoje já foi sua');
  p.state.day.daily = true;
  p.state.packs.diario++;
}

/** Barraca do dia: quatro ofertas fixas por jogador e dia, sem guardar nada no banco. */
export function offers(userId: string, p: Purse): PelejaOffer[] {
  let seed = 7;
  for (const ch of userId + p.state.day.key)
    seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0;
  const roll = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * max);
  };
  const open = unlocked(p);
  const plan: PelejaRarity[] = ['ferro', 'ferro', 'prata', open.at(-1)!];
  const used = new Set<PelejaCardId>();
  return plan.map((rarity, slot) => {
    const pool = of(p, rarity).filter((c) => !used.has(c));
    const card = pool[roll(pool.length)];
    used.add(card);
    const copies = { ferro: 10, prata: 5, ouro: 2, coroa: 1 }[rarity];
    return {
      card,
      copies,
      price: copies * PELEJA_OFFER_PRICE[rarity],
      sold: p.state.day.bought.includes(slot),
    };
  });
}
export function buy(userId: string, p: Purse, slot: number): void {
  const offer = offers(userId, p)[slot];
  if (!offer || offer.sold)
    throw new DomainError('INVALID_STATE', 'Oferta já vendida');
  pay(p, offer.price);
  give(p, offer.card, offer.copies);
  p.state.day.bought.push(slot);
}

export interface Prize {
  trophies: number;
  coins: number;
  xp: number;
  pack: PelejaPack | null;
  promoted: string | null;
  leveled: number | null;
}
export interface Outcome {
  mode: PelejaMode;
  result: 'win' | 'loss' | 'draw';
  /** Troféus do rival (média, nas duplas). */
  rival: number;
  /** Já jogaram demais entre si hoje: conta como amistoso, sem troféu. */
  farmed?: boolean;
  /** Largou a partida: perde o que há para perder e não recebe nada. */
  unpaid?: boolean;
}
/** Fecha a partida para um jogador: moedas por participar; troféu e mais XP por vencer. */
export function reward(p: Purse, o: Outcome): Prize {
  const { result } = o;
  const prize: Prize = {
    trophies: 0,
    coins: 0,
    xp: 0,
    pack: null,
    promoted: null,
    leveled: null,
  };
  const day = p.state.day;
  if (o.mode === 'ranked') {
    p[result === 'win' ? 'wins' : result === 'loss' ? 'losses' : 'draws']++;
    if (result !== 'draw') p.streak = result === 'win' ? p.streak + 1 : 0;
  }
  const mode = o.mode === 'ranked' && o.farmed ? 'friend' : o.mode;
  if (mode === 'ranked') {
    const rule = PELEJA_PRIZES.ranked;
    if (!o.unpaid) prize.coins = rule.coins;
    prize.trophies = pelejaTrophies(p.trophies, o.rival, result);
    const before = pelejaRank(p.best).tier;
    p.trophies += prize.trophies;
    p.best = Math.max(p.best, p.trophies);
    p.seasonPoints += Math.max(0, prize.trophies);
    const now = pelejaRank(p.best);
    if (now.tier > before) {
      prize.promoted = now.name;
      p.state.packs.patente++;
    }
    if (result === 'win' && !o.unpaid && day.ranked < rule.packsPerDay) {
      day.ranked++;
      prize.pack = 'feira';
    }
  }
  if (o.unpaid) return prize;
  let paid = true;
  if (mode === 'friend') {
    const rule = PELEJA_PRIZES.friend;
    const used = day.friendly ?? 0;
    paid = used < rule.paidPerDay;
    if (paid) {
      day.friendly = used + 1;
      prize.coins = rule.coins;
    }
  }
  if (mode === 'cpu') {
    const rule = PELEJA_PRIZES.cpu;
    paid = day.cpuPaid < rule.paidPerDay;
    if (paid) {
      day.cpuPaid++;
      prize.coins = rule[result];
    }
    if (result === 'win' && day.cpuPacks < rule.packsPerDay) {
      day.cpuPacks++;
      prize.pack = 'feira';
    }
  }
  if (paid) prize.xp = PELEJA_XP[mode][result];
  p.coins += prize.coins;
  if (prize.pack) p.state.packs[prize.pack]++;
  const old = pelejaLevel(p.xp).level;
  p.xp += prize.xp;
  const { level } = pelejaLevel(p.xp);
  for (let l = old + 1; l <= level; l++)
    p.state.packs[l % PELEJA_BIG_LEVEL ? 'feira' : 'patente']++;
  if (level > old) prize.leveled = level;
  return prize;
}
