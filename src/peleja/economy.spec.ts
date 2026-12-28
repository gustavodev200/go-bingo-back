import {
  PELEJA_CARDS,
  PELEJA_PRIZES,
  PELEJA_RANKS,
  pelejaRank,
  pelejaTrophies,
} from '../contracts';
import * as eco from './economy';

const NOW = Date.UTC(2026, 11, 28, 15);
const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a));

describe('economia da Peleja', () => {
  it('patentes: divisões, piso e troféus por diferença', () => {
    expect(pelejaRank(0)).toMatchObject({ name: 'Escudeiro', division: 'III' });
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
    expect(() => eco.openPack(p, 'feira', rnd)).toThrow('Nenhum baú');
    for (let i = 0; i < 200; i++) {
      p.state.packs.patente = 1;
      for (const { card } of eco.openPack(p, 'patente', rnd).cards)
        expect(['ferro', 'prata']).toContain(PELEJA_CARDS[card].rarity);
    }
    p.best = 2400;
    for (let i = 0; i < 60; i++) {
      p.state.packs.patente = 1;
      eco.openPack(p, 'patente', rnd);
    }
    expect(Object.keys(p.state.cards)).toHaveLength(26);
  });

  it('melhoria cobra cópias e florins; no máximo, cópias viram florins', () => {
    const p = eco.newPlayer(NOW);
    expect(() => eco.upgrade(p, 'lanceiros')).toThrow('Faltam cópias');
    eco.give(p, 'lanceiros', 5);
    eco.upgrade(p, 'lanceiros');
    expect(p.state.cards.lanceiros).toEqual({ l: 2, n: 1 });
    expect(p.coins).toBe(70);
    eco.give(p, 'lanceiros', 50);
    p.coins = 0;
    expect(() => eco.upgrade(p, 'lanceiros')).toThrow('Faltam florins');
    p.state.cards.lanceiros = { l: 10, n: 0 };
    expect(eco.give(p, 'lanceiros', 4).refund).toBeGreaterThan(0);
    expect(p.state.cards.lanceiros.n).toBe(0);
    expect(() => eco.upgrade(p, 'lanceiros')).toThrow('nível máximo');
    expect(() => eco.upgrade(p, 'arquimago')).toThrow('ainda não tem');
  });

  it('prêmios: ranqueada sobe patente, amistoso não paga, treino tem teto', () => {
    const p = eco.newPlayer(NOW);
    p.trophies = p.best = PELEJA_RANKS[1].from - 10;
    const win = eco.reward(p, 'ranked', 'win', p.trophies);
    expect(win).toMatchObject({
      trophies: 30,
      pack: 'feira',
      promoted: 'Sentinela',
    });
    expect(p.state.packs).toMatchObject({ feira: 2, patente: 1 });
    expect(eco.reward(p, 'ranked', 'win', 0, true)).toMatchObject({
      trophies: 0,
      coins: 0,
      pack: null,
    });
    const coins = p.coins;
    expect(eco.reward(p, 'friend', 'win', 0).coins).toBe(0);
    expect(p.coins).toBe(coins);
    for (let i = 0; i < 40; i++) eco.reward(p, 'cpu', 'win', 0);
    const { win: each, paidPerDay } = PELEJA_PRIZES.cpu;
    expect(p.coins).toBe(coins + each * paidPerDay);
    expect(p.trophies).toBe(PELEJA_RANKS[1].from + 20);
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
    expect(() => eco.saveDeck(p, 0, ['arquimago'])).toThrow('ainda não tem');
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
      lanceiros: { l: 3, n: 2 },
      arquimago: { l: 2, n: 1 },
      lobisomem: { l: 1, n: 0 },
    });
    expect(state.decks).toEqual([['lanceiros', 'arquimago', 'lobisomem']]);
  });
});
