import {
  PELEJA_STARTERS,
  PELEJA_CARD_IDS,
  PELEJA_CARDS,
  PELEJA_CROSSINGS,
  PELEJA_FIELD,
  PELEJA_TIME,
  pelejaBody,
  PelejaSim,
  type PelejaCardId,
  type PelejaSide,
} from '../contracts';

const drop = (
  s: PelejaSim,
  side: PelejaSide,
  card: PelejaCardId,
  x: number,
  y: number,
  t = s.tick + 1,
) => s.add({ t, side, card, level: 1, x, y });
const run = (s: PelejaSim, ticks: number) => {
  for (let i = 0; i < ticks; i++) s.step();
  return s;
};
const of = (s: PelejaSim, body: string, side?: number) =>
  s.units.filter(
    (u) => u.body === body && (side === undefined || u.side === side),
  );

describe('motor da Peleja', () => {
  it('é determinístico e aceita a mesma lista de jogadas fora de ordem', () => {
    const moves = PELEJA_CARD_IDS.map((card, i) => ({
      t: 40 + i * 45,
      side: (i % 2) as PelejaSide,
      card,
      level: 3,
      x: 300 + (i % 5) * 300,
      y: i % 2 ? 900 : 1900,
    }));
    const a = new PelejaSim([3, 3]);
    const b = new PelejaSim([3, 3]);
    moves.forEach((m) => a.add(m));
    [...moves].reverse().forEach((m) => b.add(m));
    for (let i = 0; i < 1600; i++) {
      a.step();
      b.step();
      expect(a.hash()).toBe(b.hash());
    }
  });

  it('todas as cartas entram e ninguém que anda por terra pisa na água', () => {
    for (const card of PELEJA_CARD_IDS) {
      const s = new PelejaSim([1, 1]);
      drop(s, 0, card, 560, 1700);
      for (let i = 0; i < 900; i++) {
        s.step();
        for (const u of s.units) {
          const def = pelejaBody(u.body);
          expect(Number.isFinite(u.x + u.y + u.hp)).toBe(true);
          if (def.air || def.swims || !def.speed) continue;
          const wet =
            u.y > PELEJA_FIELD.bankTop &&
            u.y < PELEJA_FIELD.bankBottom &&
            !PELEJA_CROSSINGS.some(([l, r]) => u.x >= l && u.x <= r);
          expect(wet).toBe(false);
        }
      }
    }
  });

  it('toda tropa sozinha chega e machuca uma torre', () => {
    for (const card of PELEJA_CARD_IDS) {
      if (PELEJA_CARDS[card].kind !== 'troop') continue;
      for (const x of [200, 560, 900, 1250, 1650]) {
        const s = new PelejaSim([1, 1]);
        // Torres mudas: aqui só interessa o caminho.
        for (const u of s.units) if (u.side === 1) u.dmg = 0;
        drop(s, 0, card, x, 1700);
        run(s, 900);
        const hurt = s.units.some((u) => u.side === 1 && u.hp < u.max);
        expect([
          card,
          x,
          hurt || s.units.filter((u) => u.tower).length < 6,
        ]).toEqual([card, x, true]);
      }
    }
  });

  it('gasta o mana, recarrega e dobra no fim', () => {
    const s = new PelejaSim([1, 1]);
    drop(s, 0, 'coveiro', 900, 2000, 3);
    expect(s.spare(0)).toBe(-1000);
    run(s, 10);
    expect(s.breath[0]).toBeLessThan(300);
    expect(s.regen(0)).toBe(18);
    s.tick = PELEJA_TIME.double;
    expect(s.regen(0)).toBe(36);
  });

  it('círculo de runas dominado por um lado só acelera o mana dele', () => {
    const s = new PelejaSim([1, 1]);
    s.add({ t: 1, side: 0, card: 'guindaste', level: 1, x: 900, y: 1600 });
    run(s, 110);
    expect(s.yard.side).toBe(0);
    expect(s.regen(0)).toBeGreaterThan(s.regen(1));
  });

  it('só solta no próprio lado, até a torre rival cair', () => {
    const s = new PelejaSim([1, 1]);
    expect(s.canDrop(0, 'recrutas', 300, 1700)).toBe(true);
    expect(s.canDrop(0, 'recrutas', 300, 1000)).toBe(false);
    expect(s.canDrop(0, 'ninguem', 300, 700)).toBe(true);
    expect(s.canDrop(0, 'ninguem', 560, 1400)).toBe(false);
    expect(s.canDrop(0, 'fumaca', 560, 1400)).toBe(true);
    expect(s.canDrop(1, 'recrutas', 300, 1000)).toBe(true);
    expect(s.canDrop(0, 'holofote', 350, 2230)).toBe(false);
    expect(s.canDrop(0, 'recrutas', NaN, 1700)).toBe(false);
    s.tower(1, 1)!.hp = 0;
    s.step();
    expect(s.crowns()).toEqual([1, 0]);
    expect(s.canDrop(0, 'recrutas', 300, 1000)).toBe(true);
    expect(s.canDrop(0, 'recrutas', 1500, 1000)).toBe(false);
  });

  it('poderes: Condutor levanta, Jade deixa Louva, Pausa prende, Monção deixa lento', () => {
    const s = new PelejaSim([1, 1]);
    drop(s, 0, 'coveiro', 900, 2000);
    drop(s, 0, 'jurema', 300, 2000);
    s.breath[0] = 10_000;
    run(s, 30);
    of(s, 'coveiro')[0].hp = 0;
    of(s, 'jurema')[0].hp = 0;
    s.step();
    expect(of(s, 'coveiro')[0].hp).toBeGreaterThan(1000);
    expect(of(s, 'onca')).toHaveLength(1);
    of(s, 'coveiro')[0].hp = 0;
    s.step();
    expect(of(s, 'coveiro')).toHaveLength(0);
    const pig = of(s, 'onca')[0];
    drop(s, 1, 'toque', pig.x, pig.y);
    run(s, 14);
    const at = pig.y;
    run(s, 30);
    expect(pig.y).toBe(at);
    drop(s, 1, 'garua', pig.x, 1100);
    run(s, 80);
    expect(pig.slow).toBeGreaterThan(0);
  });

  it('castelo no chão encerra com três; empate vai ao desempate e fecha no limite', () => {
    const s = new PelejaSim([1, 1]);
    s.tower(1, 3)!.hp = 0;
    s.step();
    expect(s.verdict).toMatchObject({ winner: 0, crowns: [3, 0] });

    const quiet = new PelejaSim([1, 1]);
    run(quiet, PELEJA_TIME.regular);
    expect(quiet.verdict).toBeNull();
    quiet.tower(0, 1)!.hp -= 5;
    run(quiet, PELEJA_TIME.end);
    expect(quiet.verdict).toMatchObject({ winner: 1, tick: PELEJA_TIME.end });

    const lead = new PelejaSim([1, 1]);
    lead.tower(1, 2)!.hp = 0;
    run(lead, PELEJA_TIME.regular);
    expect(lead.verdict).toMatchObject({
      winner: 0,
      tick: PELEJA_TIME.regular,
    });
  });

  it('escudo apanha antes, corrente salta, puxão junta, queda explode', () => {
    const s = new PelejaSim([1, 1]);
    drop(s, 0, 'represa', 900, 2000);
    drop(s, 0, 'mudas', 900, 2300);
    run(s, 2);
    const g = of(s, 'represa')[0];
    expect(g.guard).toBeGreaterThan(0);
    drop(s, 1, 'fumaca', 900, 2000);
    run(s, 16);
    expect(g.hp).toBe(g.max);
    expect(g.guard).toBeLessThan(g.shell);

    const c = new PelejaSim([1, 1]);
    drop(c, 1, 'mudas', 500, 1000);
    drop(c, 1, 'vortice', 500, 1900);
    drop(c, 0, 'recrutas', 700, 1900);
    run(c, 2);
    const before = of(c, 'recrutas').map((u) => u.x);
    run(c, 14);
    const after = of(c, 'recrutas').map((u) => u.x);
    after.forEach((x, i) => expect(Math.abs(x - 500)).toBeLessThan(before[i] - 500)); // prettier-ignore

    const t = new PelejaSim([1, 1]);
    drop(t, 0, 'pararraio', 900, 1900);
    drop(t, 1, 'recrutas', 900, 1200);
    let jumps = 0;
    for (let i = 0; i < 200; i++) {
      t.step();
      jumps += t.fx.filter((f) => f.k === 'chain').length;
      t.fx.length = 0;
    }
    expect(jumps).toBeGreaterThan(0);

    const b = new PelejaSim([1, 1]);
    drop(b, 0, 'capangas', 900, 1900);
    drop(b, 1, 'ninguem', 900, 1900);
    run(b, 3);
    const foe = of(b, 'ninguem')[0];
    for (const u of of(b, 'capangas')) {
      u.x = foe.x;
      u.y = foe.y;
      u.hp = 0;
    }
    b.step();
    expect(foe.hp).toBeLessThan(foe.max);
  });

  it('Zênite é o mais forte, e o mais caro', () => {
    const troops = PELEJA_CARD_IDS.filter(
      (c) => PELEJA_CARDS[c].kind === 'troop' && c !== 'zenite',
    );
    const z = PELEJA_CARDS.zenite;
    for (const card of troops) {
      const c = PELEJA_CARDS[card];
      expect(c.cost).toBeLessThan(z.cost);
      expect(c.body!.hp).toBeLessThan(z.body!.hp);
      expect(c.body!.dmg).toBeLessThan(z.body!.dmg);
      // Frente a frente, só com quem consegue atingir o outro.
      const s = new PelejaSim([1, 1]);
      for (const u of s.units) u.dmg = 0;
      s.add({ t: 1, side: 0, card: 'zenite', level: 1, x: 900, y: 1600 });
      s.add({ t: 1, side: 1, card, level: 1, x: 900, y: 1200 });
      const alive = (side: number) => s.units.some((u) => u.side === side && !u.tower); // prettier-ignore
      for (let i = 0; i < 700 && (i < 5 || (alive(0) && alive(1))); i++)
        s.step();
      expect([card, alive(0)]).toEqual([card, true]);
    }
  });

  it('duplas: quatro manas separadas, torres mais fortes e o mesmo resultado sempre', () => {
    const run = () => {
      const sim = new PelejaSim([3, 3], true);
      const card = PELEJA_STARTERS[0];
      const cost = PELEJA_CARDS[card].cost * 1000;
      sim.add({ t: 5, side: 0, seat: 2, card, level: 3, x: 400, y: 1800 });
      expect(sim.spare(2)).toBe(sim.breath[2] - cost);
      expect(sim.spare(0)).toBe(sim.breath[0]);
      for (let i = 0; i < 5; i++) sim.step();
      expect(sim.breath[0] - sim.breath[2]).toBe(cost);
      expect(sim.units.find((u) => !u.tower)!.side).toBe(0);
      for (let i = 0; i < 900; i++) sim.step();
      return sim.hash();
    };
    expect(run()).toBe(run());
    const hp = (duo: boolean) => new PelejaSim([3, 3], duo).tower(0, 1)!.max;
    expect(hp(true)).toBeGreaterThan(hp(false) * 1.5);
  });
});
