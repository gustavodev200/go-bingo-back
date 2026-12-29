import {
  PELEJA_CARD_IDS,
  PELEJA_CARDS,
  PELEJA_OLD_CARDS,
  PELEJA_PRIZES,
  pelejaLevel,
  PELEJA_RANKS,
  pelejaRank,
  pelejaTrophies,
  pelejaUnlocked,
} from '../contracts';
import * as eco from './economy';

const NOW = Date.UTC(2026, 11, 28, 15);
const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a));

describe('economia da Peleja', () => {
  it('patentes: divisões, piso e troféus por diferença', () => {
    expect(pelejaRank(0)).toMatchObject({ name: 'Novato', division: 'III' });
    expect(pelejaRank(149).division).toBe('I');
    expect(pelejaRank(99_999)).toMatchObject({ next: null, division: '' });
    expect(pelejaTrophies(500, 500, 'win')).toBe(30);
    expect(pelejaTrophies(500, 900, 'win')).toBe(40);
    expect(pelejaTrophies(500, 500, 'loss')).toBe(-20);
    // Não cai abaixo do piso da patente.
    expect(pelejaTrophies(605, 600, 'loss')).toBe(-5);
    expect(pelejaTrophies(0, 600, 'loss')).toBe(0);
  });

  it('baú: garante carta inédita e respeita a raridade da patente', () => {
    const p = eco.newPlayer(NOW);
    const first = eco.openPack(p, 'feira', rnd);
    expect(first.cards).toHaveLength(3);
    expect(first.cards.some((c) => c.fresh)).toBe(true);
    expect(() => eco.openPack(p, 'feira', rnd)).toThrow('Nenhuma cápsula');
    for (let i = 0; i < 200; i++) {
      p.state.packs.patente = 1;
      for (const { card } of eco.openPack(p, 'patente', rnd).cards)
        expect(['ferro', 'prata']).toContain(PELEJA_CARDS[card].rarity);
    }
    p.best = 2400;
    for (let i = 0; i < 260; i++) {
      p.state.packs.patente = 1;
      eco.openPack(p, 'patente', rnd);
    }
    expect(Object.keys(p.state.cards)).toHaveLength(PELEJA_CARD_IDS.length);
  });

  it('melhoria cobra cópias e florins; no máximo, cópias viram florins', () => {
    const p = eco.newPlayer(NOW);
    expect(() => eco.upgrade(p, 'recrutas')).toThrow('Faltam cópias');
    eco.give(p, 'recrutas', 5);
    eco.upgrade(p, 'recrutas');
    expect(p.state.cards.recrutas).toEqual({ l: 2, n: 1 });
    expect(p.coins).toBe(70);
    eco.give(p, 'recrutas', 50);
    p.coins = 0;
    expect(() => eco.upgrade(p, 'recrutas')).toThrow('Faltam florins');
    p.state.cards.recrutas = { l: 10, n: 0 };
    expect(eco.give(p, 'recrutas', 4).refund).toBeGreaterThan(0);
    expect(p.state.cards.recrutas.n).toBe(0);
    expect(() => eco.upgrade(p, 'recrutas')).toThrow('nível máximo');
    expect(() => eco.upgrade(p, 'ninguem')).toThrow('ainda não tem');
  });

  it('prêmios: ranqueada sobe patente, amistoso paga presença, tudo tem teto', () => {
    const p = eco.newPlayer(NOW);
    p.trophies = p.best = PELEJA_RANKS[1].from - 10;
    const win = eco.reward(p, {
      mode: 'ranked',
      result: 'win',
      rival: p.trophies,
    });
    expect(win).toMatchObject({
      trophies: 30,
      pack: 'feira',
      promoted: 'Aprendiz',
    });
    expect(p.state.packs).toMatchObject({ feira: 3, patente: 1 });
    expect(
      eco.reward(p, { mode: 'ranked', result: 'win', rival: 0, farmed: true }),
    ).toMatchObject({ trophies: 0, coins: 30, xp: 60, pack: null });
    let paid = 1;
    for (let i = 0; i < 20; i++)
      if (eco.reward(p, { mode: 'friend', result: 'loss', rival: 0 }).coins)
        paid++;
    expect(paid).toBe(PELEJA_PRIZES.friend.paidPerDay);
    const coins = p.coins;
    for (let i = 0; i < 40; i++)
      eco.reward(p, { mode: 'cpu', result: 'win', rival: 0 });
    const { win: each, paidPerDay } = PELEJA_PRIZES.cpu;
    expect(p.coins).toBe(coins + each * paidPerDay);
    expect(p.trophies).toBe(PELEJA_RANKS[1].from + 20);
  });

  it('ganhar e perder pagam as mesmas 30 moedas; vencer dá troféu e mais XP', () => {
    const [a, b] = [eco.newPlayer(NOW), eco.newPlayer(NOW)];
    a.trophies = a.best = b.trophies = b.best = 100;
    const won = eco.reward(a, { mode: 'ranked', result: 'win', rival: 100 });
    const lost = eco.reward(b, { mode: 'ranked', result: 'loss', rival: 100 });
    expect([won.coins, lost.coins]).toEqual([30, 30]);
    expect(won.trophies).toBeGreaterThan(0);
    expect(lost.trophies).toBeLessThan(0);
    expect(won.xp).toBeGreaterThan(lost.xp);
    // 100 XP fecham o nível 1 e rendem uma cápsula, além da cápsula da vitória.
    expect(won.leveled).toBe(2);
    expect(a.state.packs.feira).toBe(3);
    const quit = eco.reward(b, {
      mode: 'ranked',
      result: 'loss',
      rival: 100,
      unpaid: true,
    });
    expect(quit).toMatchObject({ coins: 0, xp: 0 });
    expect(quit.trophies).toBeLessThan(0);
  });

  it('nível cresce sem fim e nunca pula XP', () => {
    expect(pelejaLevel(0)).toEqual({ level: 1, into: 0, need: 100 });
    expect(pelejaLevel(239)).toEqual({ level: 2, into: 139, need: 140 });
    expect(pelejaLevel(240)).toEqual({ level: 3, into: 0, need: 180 });
  });

  it('dia vira à meia-noite de Brasília; feira é fixa no dia e vende uma vez', () => {
    const p = eco.newPlayer(NOW);
    eco.claimDaily(p);
    expect(() => eco.claimDaily(p)).toThrow();
    const today = eco.offers('u1', p);
    expect(new Set(today.map((o) => o.card)).size).toBe(4);
    expect(eco.offers('u1', p)).toEqual(today);
    p.coins = 1000;
    eco.buy('u1', p, 0);
    expect(p.coins).toBe(1000 - today[0].price);
    expect(() => eco.buy('u1', p, 0)).toThrow('já vendida');
    eco.settle(p, Date.UTC(2026, 11, 29, 2, 59));
    expect(p.state.day.daily).toBe(true);
    eco.settle(p, Date.UTC(2026, 11, 29, 3));
    expect(p.state.day).toMatchObject({ daily: false, bought: [] });
    p.seasonPoints = 50;
    eco.settle(p, Date.UTC(2027, 0, 1, 3));
    expect([p.seasonKey, p.seasonPoints]).toEqual(['2027-01', 0]);
  });

  it('baralho só aceita carta que o jogador tem', () => {
    const p = eco.newPlayer(NOW);
    expect(() => eco.saveDeck(p, 0, ['ninguem'])).toThrow('ainda não tem');
  });

  it('converte coleção salva com os nomes antigos, sem perder nada', () => {
    const p = eco.newPlayer(NOW);
    const old = {
      ...p.state,
      cards: { barro: { l: 3, n: 2 }, saci: { l: 2, n: 1 }, lobisomem: { l: 1, n: 0 } },
      decks: [['barro', 'saci', 'lobisomem']],
    } as unknown as typeof p.state; // prettier-ignore
    const state = eco.modernize(eco.modernize(old));
    expect(state.cards).toEqual({
      recrutas: { l: 3, n: 2 },
      ninguem: { l: 2, n: 1 },
      estopim: { l: 1, n: 0 },
    });
    expect(state.decks).toEqual([['recrutas', 'ninguem', 'estopim']]);
  });

  it('oitenta cartas, sete por equipe e um chefe travado por patente', () => {
    const bosses = PELEJA_CARD_IDS.filter((c) => PELEJA_CARDS[c].unlock);
    expect(PELEJA_CARD_IDS.length - bosses.length).toBe(70);
    expect(new Set(bosses.map((c) => PELEJA_CARDS[c].world)).size).toBe(10);
    // Patente 2 já sorteia Lendária, mas chefe de patente maior não aparece.
    const p = eco.newPlayer(NOW);
    p.best = PELEJA_RANKS[2].from;
    for (let i = 0; i < 400; i++) {
      p.state.packs.patente = 1;
      for (const { card } of eco.openPack(p, 'patente', rnd).cards)
        expect(pelejaUnlocked(card, 2)).toBe(true);
      p.state.day.key = `d${i}`;
      for (const { card } of eco.offers('u1', p))
        expect(pelejaUnlocked(card, 2)).toBe(true);
    }
    expect(p.state.cards.zenite).toBeUndefined();
    expect(p.state.cards.furacao).toBeDefined();
  });

  it('toda carta antiga vira uma atual, sem juntar duas da mesma versão', () => {
    const now = Object.entries(PELEJA_OLD_CARDS);
    for (const [old, card] of now) {
      expect(PELEJA_CARDS[card]).toBeDefined();
      expect(old in PELEJA_CARDS).toBe(false);
    }
    // Três versões anteriores: 26, 25 e 77 cartas com nome trocado.
    expect(now).toHaveLength(128);
    for (const [from, to] of [
      [0, 26],
      [26, 51],
      [51, 128],
    ]) {
      const cards = now.slice(from, to).map(([, c]) => c);
      expect(new Set(cards).size).toBe(to - from);
      // Só quem já tinha um chefe (última versão) recebe um chefe.
      if (to <= 51)
        for (const c of cards) expect(PELEJA_CARDS[c].unlock).toBeUndefined();
    }
  });
});
