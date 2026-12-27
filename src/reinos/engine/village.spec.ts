import {
  REINOS_BUILDING_TYPES,
  REINOS_BUILDINGS,
  REINOS_MAX_TREE,
  reinosBuildCost,
  reinosCaps,
  reinosTreeNeeded,
  type ReinosBuildingType,
} from '../../contracts';
import * as rules from './village';

const NOW = Date.UTC(2026, 11, 27, 15);
const HOUR = 3_600_000;
const fresh = () => rules.newVillage(NOW);
/** Vila com a Árvore-Mãe no nível 2, onde já dá para melhorar o resto. */
const grown = () => {
  const v = fresh();
  v.state.buildings[0].level = 2;
  return v;
};
const byType = (v: rules.Village, type: ReinosBuildingType) =>
  v.state.buildings.find((b) => b.type === type)!;

/** Vila com tudo que a Árvore-Mãe `tree` permite, no nível `tree`. */
function capsAt(tree: number) {
  const all = REINOS_BUILDING_TYPES.flatMap((type) =>
    Array.from({ length: REINOS_BUILDINGS[type].counts[tree - 1] }, () => ({
      type,
      level: tree,
    })),
  );
  return reinosCaps(all);
}

describe('balanceamento', () => {
  it('toda melhoria cabe nos depósitos da Árvore-Mãe que a libera', () => {
    for (const type of REINOS_BUILDING_TYPES)
      for (let level = 1; level <= REINOS_BUILDINGS[type].maxLevel; level++) {
        const cost = reinosBuildCost(type, level);
        if (cost.pay === 'crystals') continue;
        const tree = Math.max(1, reinosTreeNeeded(type, level));
        expect({
          type,
          level,
          fits: cost.amount <= capsAt(tree)[cost.pay],
        }).toEqual({ type, level, fits: true });
      }
  });
  it('a vila inicial é válida: nada sobreposto nem fora do limite', () => {
    const v = fresh();
    for (const b of v.state.buildings)
      expect(() => rules.move(v, b.id, b.x, b.y)).not.toThrow();
    for (const b of v.state.buildings)
      expect(
        v.state.buildings.filter((o) => o.type === b.type).length,
      ).toBeLessThanOrEqual(REINOS_BUILDINGS[b.type].counts[0]);
    expect(REINOS_BUILDINGS.tree.maxLevel).toBe(REINOS_MAX_TREE);
  });
});

describe('obras', () => {
  it('cobra, ocupa um construtor e conclui só quando o tempo passa', () => {
    const v = grown();
    rules.upgrade(v, byType(v, 'sling').id, NOW);
    const { amount, seconds } = reinosBuildCost('sling', 2);
    expect(v.wallet.amber).toBe(1200 - amount);
    expect(rules.settle(v, NOW + seconds * 1000 - 1)).toEqual([]);
    expect(rules.builders(v).busy).toBe(1);
    expect(rules.settle(v, NOW + seconds * 1000)).toHaveLength(1);
    expect(byType(v, 'sling').level).toBe(2);
    expect(v.state.stats.built).toBe(1);
  });
  it('respeita nível da árvore, construtores, saldo, limite e lugar', () => {
    const v = grown();
    v.wallet = { amber: 9e6, sap: 9e6, moon: 0, crystals: 0 };
    expect(() => rules.build(v, 'totem', 5, 5, NOW)).toThrow(/Árvore-Mãe/);
    expect(() => rules.build(v, 'hedge', 19, 19, NOW)).toThrow(/Não cabe/);
    expect(() => rules.build(v, 'hedge', 1, 1, NOW)).toThrow(/Não cabe/);
    rules.upgrade(v, byType(v, 'tree').id, NOW);
    rules.upgrade(v, byType(v, 'camp').id, NOW);
    expect(() => rules.upgrade(v, byType(v, 'den').id, NOW)).toThrow(
      /ocupados/,
    );
    const poor = grown();
    poor.wallet.amber = 0;
    const before = JSON.stringify(poor);
    expect(() => rules.upgrade(poor, byType(poor, 'sling').id, NOW)).toThrow();
    expect(JSON.stringify(poor)).toBe(before);
  });
  it('cancelar devolve metade e some com obra nova', () => {
    const v = grown();
    rules.upgrade(v, byType(v, 'sling').id, NOW);
    const paid = 1200 - v.wallet.amber;
    rules.cancel(v, byType(v, 'sling').id);
    expect(v.wallet.amber).toBe(1200 - paid + Math.floor(paid / 2));
    expect(byType(v, 'sling').level).toBe(1);
  });
  it('acelerar custa cristais e termina na hora', () => {
    const v = grown();
    const tree = byType(v, 'tree');
    v.wallet.amber = 5000;
    rules.upgrade(v, tree.id, NOW);
    rules.rush(v, { what: 'building', id: tree.id }, NOW);
    expect(tree.level).toBe(3);
    expect(v.wallet.crystals).toBeLessThan(100);
  });
});

describe('recursos', () => {
  it('coleta uma vez, respeita o depósito e deixa a sobra no coletor', () => {
    const v = fresh();
    const mine = byType(v, 'amber_mine');
    rules.collect(v, mine.id, NOW);
    expect(v.wallet.amber).toBe(1550);
    rules.collect(v, mine.id, NOW);
    expect(v.wallet.amber).toBe(1550);
    v.wallet.amber = reinosCaps(v.state.buildings).amber - 100;
    rules.collect(v, mine.id, NOW + HOUR);
    expect(v.wallet.amber).toBe(reinosCaps(v.state.buildings).amber);
    v.wallet.amber = 0;
    rules.collect(v, mine.id, NOW + HOUR);
    expect(v.wallet.amber).toBeGreaterThanOrEqual(599);
    expect(v.wallet.amber).toBeLessThanOrEqual(600);
  });
  it('o saque nunca passa do que existe', () => {
    const v = fresh();
    v.wallet.amber = 100;
    const taken = { amber: 300, sap: 50, moon: 40 };
    rules.rob(v, taken, NOW);
    expect(taken).toEqual({ amber: 300, sap: 50, moon: 0 });
    expect(v.wallet).toMatchObject({ amber: 0, sap: 1150, moon: 0 });
    const more = { amber: 9999, sap: 0, moon: 0 };
    rules.rob(v, more, NOW);
    expect(more.amber).toBeLessThanOrEqual(151);
  });
});

describe('exército', () => {
  it('treina em fila, respeita vagas e devolve ao cancelar', () => {
    const v = fresh();
    rules.train(v, 'quati', 5, NOW);
    rules.train(v, 'sagui', 5, NOW);
    expect(() => rules.train(v, 'quati', 1, NOW)).toThrow(/cheio/);
    rules.settle(v, NOW + 5 * 4000 + 2 * 5000);
    expect(v.state.army).toEqual({ quati: 15, sagui: 2 });
    const sap = v.wallet.sap;
    rules.untrain(v, 0, NOW);
    expect(v.wallet.sap).toBe(sap + 3 * 35);
    expect(v.state.headEndsAt).toBeNull();
  });
  it('acelerar o treino termina a fila inteira', () => {
    const v = fresh();
    rules.train(v, 'quati', 4, NOW);
    rules.train(v, 'sagui', 6, NOW);
    rules.rush(v, { what: 'training' }, NOW);
    expect(v.state.army).toEqual({ quati: 14, sagui: 6 });
    expect(v.state.queue).toEqual([]);
  });
  it('tropa, encanto, pesquisa e herói exigem suas construções', () => {
    const v = fresh();
    expect(() => rules.train(v, 'onca', 1, NOW)).toThrow(/Toca/);
    expect(() => rules.train(v, 'raio', 1, NOW)).toThrow(/Oficina/);
    expect(() => rules.research(v, 'quati', NOW)).toThrow(/Oficina/);
    expect(() => rules.raiseHero(v, 'capivara', NOW)).toThrow(/Altar/);
  });
});

describe('missões', () => {
  it('paga uma vez só e zera no dia seguinte', () => {
    const v = fresh();
    rules.settle(v, NOW);
    expect(() => rules.claimGoal(v, 'd_train')).toThrow(/falta/);
    rules.bump(v, 'trained', 20);
    rules.claimGoal(v, 'd_train');
    expect(v.wallet.crystals).toBe(105);
    expect(() => rules.claimGoal(v, 'd_train')).toThrow(/resgatada/);
    rules.settle(v, NOW + 24 * HOUR);
    expect(v.state.daily.counts).toEqual({});
    expect(v.state.stats.trained).toBe(20);
  });
  it('temporada fecha na virada do mês em São Paulo', () => {
    expect(rules.seasonKey(Date.UTC(2027, 0, 1, 2, 59))).toBe('2026-12');
    expect(rules.seasonEnd('2026-12')).toBe(Date.UTC(2027, 0, 1, 3));
  });
});
