import {
  DEFAULT_TIJO_RULES,
  TIJO_COUNTDOWN,
  TIJO_TICK_RATE,
  TIJO_WEAPON_INDEX,
  TijoBit,
  TijoFlag,
  tijoTeamOf,
  tijoUnpack,
  type TijoBody,
  type TijoInput,
  type TijoRules,
} from '../../contracts';
import { fieldTo, nextPoint } from './nav';
import { TijoMatch } from './match';

function seeded(seed = 7) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}
type Inner = {
  players: Map<number, { body: TijoBody; hp: number; armor: number; money: number; protectUntil: number; yaw: number; kills: number }>;
  clock: number;
}; // prettier-ignore
const inner = (m: TijoMatch) => m as unknown as Inner;
const input = (s: number, over: Partial<TijoInput> = {}): TijoInput => ({ s, mx: 0, mz: 0, yaw: 0, pitch: 0, b: 0, w: 1, t: 1e8, ...over }); // prettier-ignore

function start(
  rules: Partial<TijoRules> = {},
  seats = [0, 5],
  bots: number[] = [],
) {
  // prettier-ignore
  const m = new TijoMatch(
    [...seats.map((seat) => ({ seat, bot: false })), ...bots.map((seat) => ({ seat, bot: true }))],
    { ...DEFAULT_TIJO_RULES, ...rules },
    seeded(),
  ); // prettier-ignore
  return m;
}
const skipCountdown = (m: TijoMatch) => {
  while (m.frame().phase === 'countdown') m.tick();
  for (const p of inner(m).players.values()) p.protectUntil = 0;
};
/** Frente a frente na base vermelha, a 6 m (um tick para o histórico de posições acompanhar). */
const faceOff = (m: TijoMatch, a = 0, b = 5) => {
  const { players } = inner(m);
  Object.assign(players.get(a)!.body, { x: -20, y: 0, z: 8, cd: 0 });
  Object.assign(players.get(b)!.body, { x: -20, y: 0, z: 2 });
  m.tick();
};

describe('TijoMatch', () => {
  it('na contagem ninguém anda nem atira, mas compra', () => {
    const m = start();
    const at = tijoUnpack(m.me(0)!.b);
    for (let s = 1; s < 20; s++) {
      m.pushInput(0, input(s, { mz: 1, b: TijoBit.FIRE }));
      m.tick();
    }
    const me = m.me(0)!;
    expect(tijoUnpack(me.b)).toMatchObject({ x: at.x, z: at.z, ammo1: 15 });
    expect(me.seq).toBe(19);
    expect(m.buy(0, ['trovao'])).toBeNull();
    expect(m.me(0)!.money).toBe(100);
    expect(m.buy(0, ['tijolao'])).toBe('Falta dinheiro');
    for (let i = 0; i < TIJO_COUNTDOWN * TIJO_TICK_RATE; i++) m.tick();
    expect(m.frame().phase).toBe('play');
  });

  it('eliminar rende ponto, dinheiro e anúncio; quem morreu renasce', () => {
    const m = start();
    skipCountdown(m);
    faceOff(m);
    inner(m).players.get(5)!.hp = 20;
    m.me(5);
    m.pushInput(0, input(1, { b: TijoBit.FIRE }));
    m.tick();
    expect(m.score).toEqual([1, 0]);
    expect(m.drainKills()).toEqual([expect.objectContaining({ killer: 0, victim: 5, head: true, weapon: 1 })]); // prettier-ignore
    expect(m.drainKills()).toEqual([]);
    const me = m.me(0)!;
    expect(me.money).toBe(1100);
    expect(me.ev).toContainEqual(expect.objectContaining({ k: 'hit', kill: true })); // prettier-ignore
    const dead = m.me(5)!;
    expect(dead.dead).toBeGreaterThan(3);
    expect(dead.money).toBe(1300);
    expect(m.buy(5, ['vespa'])).toBeNull();
    for (let i = 0; i < 110; i++) m.tick();
    const back = m.me(5)!;
    expect(back.dead).toBe(0);
    expect(back.ev).toContainEqual(expect.objectContaining({ k: 'spawn' }));
    expect(tijoUnpack(back.b)).toMatchObject({ primary: TIJO_WEAPON_INDEX.vespa, slot: 0 }); // prettier-ignore
  });

  it('não machuca companheiro nem quem acabou de nascer', () => {
    const m = start({}, [0, 1, 5]);
    skipCountdown(m);
    faceOff(m, 0, 1);
    m.pushInput(0, input(1, { b: TijoBit.FIRE }));
    m.tick();
    expect(inner(m).players.get(1)!.hp).toBe(100);
    faceOff(m, 0, 5);
    inner(m).players.get(1)!.body.x = -16.5;
    inner(m).players.get(5)!.protectUntil = 1e9;
    m.pushInput(0, input(2));
    m.tick();
    m.pushInput(0, input(3, { b: TijoBit.FIRE }));
    m.tick();
    expect(inner(m).players.get(5)!.hp).toBe(100);
    expect(m.frame().p.find((p) => p[0] === 5)![7] & TijoFlag.PROTECTED).toBeTruthy(); // prettier-ignore
  });

  it('confere o tiro onde o atirador via o alvo', () => {
    const shoot = (seenAgo: number) => {
      const m = start();
      skipCountdown(m);
      faceOff(m);
      m.tick();
      const then = m.frame().tick;
      inner(m).players.get(5)!.body.x = -17;
      for (let i = 0; i < 4; i++) m.tick();
      m.pushInput(0, input(1, { b: TijoBit.FIRE, t: seenAgo ? then : 1e8 }));
      m.tick();
      return inner(m).players.get(5)!.hp;
    };
    expect(shoot(4)).toBeLessThan(100);
    expect(shoot(0)).toBe(100);
  });

  it('facada pelas costas derruba de uma vez', () => {
    const m = start();
    skipCountdown(m);
    faceOff(m);
    const foe = inner(m).players.get(5)!;
    foe.body.z = 6.8;
    foe.yaw = 0;
    m.pushInput(0, input(1, { w: 2 }));
    m.tick();
    inner(m).players.get(0)!.body.cd = 0;
    m.pushInput(0, input(2, { w: 2, b: TijoBit.FIRE }));
    m.tick();
    expect(m.score).toEqual([1, 0]);
  });

  it('granada machuca, clarão cega e fumaça fica no ar', () => {
    const m = start();
    skipCountdown(m);
    const { players } = inner(m);
    players.get(0)!.money = 9000;
    expect(m.buy(0, ['he', 'flash', 'smoke'])).toBeNull();
    let s = 0;
    for (const w of [3, 4, 5]) {
      faceOff(m);
      players.get(5)!.yaw = Math.PI;
      m.pushInput(0, input(++s, { w }));
      m.tick();
      players.get(0)!.body.cd = 0;
      m.pushInput(0, input(++s, { w, b: TijoBit.FIRE, pitch: -0.5 }));
      m.tick();
      expect(m.frame().g).toHaveLength(1);
      for (let i = 0; i < 60; i++) {
        Object.assign(players.get(5)!.body, { x: -20, z: 2 });
        m.tick();
        if (w === 4 && m.me(5)!.blind > 0) break;
      }
      if (w === 3) expect(players.get(5)!.hp).toBeLessThan(100);
      if (w === 4) expect(m.me(5)!.blind).toBeGreaterThan(0);
      if (w === 5) expect(m.frame().sm).toHaveLength(1);
      while (m.frame().g.length) m.tick();
    }
  });

  it('comando demais não acelera ninguém; sequência velha é ignorada', () => {
    const run = (perTick: number) => {
      const m = start();
      skipCountdown(m);
      Object.assign(inner(m).players.get(0)!.body, { x: -20, z: 0 });
      let s = 0;
      for (let i = 0; i < 30; i++) {
        for (let n = 0; n < perTick; n++) m.pushInput(0, input(++s, { mz: 1, yaw: Math.PI })); // prettier-ignore
        m.tick();
      }
      m.pushInput(0, input(1));
      return inner(m).players.get(0)!.body.z;
    };
    expect(run(3)).toBeLessThan(run(1) * 1.35);
  });

  it('empate no fim do tempo vai para a prorrogação e o próximo ponto decide', () => {
    const m = start();
    skipCountdown(m);
    inner(m).clock = 0.02;
    m.tick();
    m.tick();
    expect(m.frame()).toMatchObject({ overtime: true, phase: 'play' });
    faceOff(m);
    inner(m).players.get(5)!.hp = 1;
    m.pushInput(0, input(1, { b: TijoBit.FIRE }));
    m.tick();
    expect(m.frame().phase).toBe('ending');
    for (let i = 0; i < 120 && !m.result; i++) m.tick();
    expect(m.result).toEqual({ winner: 0, walkover: false });
    expect(m.buy(0, ['he'])).toBe('A partida acabou');
  });

  it('prorrogação sem ponto termina por dano', () => {
    const m = start({ mode: 'ffa' }, [0, 1]);
    skipCountdown(m);
    inner(m).clock = 0;
    (inner(m).players.get(1) as unknown as { damage: number }).damage = 50;
    for (let i = 0; i < 70 * TIJO_TICK_RATE && !m.result; i++) m.tick();
    expect(m.result).toEqual({ winner: 1, walkover: false });
  });

  it('lado vazio perde por W.O.; trocar CPU por gente não conta como saída', () => {
    const m = start({}, [0], [5]);
    m.replace(5);
    expect(m.result).toBeNull();
    m.remove(5);
    expect(m.result).toEqual({ winner: 0, walkover: true });
    const ffa = start({ mode: 'ffa' }, [0, 1, 2]);
    ffa.remove(0);
    expect(ffa.result).toBeNull();
    ffa.remove(2);
    expect(ffa.result).toEqual({ winner: 1, walkover: true });
  });
});

describe('CPU', () => {
  it('as bases e todos os cantos do mapa se ligam', () => {
    const field = fieldTo(20, 0);
    for (const [x, z] of [
      [-20, 0],
      [0, 10],
      [0, -10],
      [-3, 13],
      [3, -13],
      [0, 2],
    ])
      // prettier-ignore
      expect(nextPoint(field, x, z)!.left).toBeGreaterThan(0);
  });

  it.each(['team', 'ffa'] as const)(
    'joga uma partida inteira sozinha (%s)',
    (mode) => {
      // prettier-ignore
      const seats = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
      const m = start({ mode, kills: 0, minutes: 3 }, [], seats);
      const walked = new Map<number, number>();
      const last = new Map<number, [number, number]>();
      const began = Date.now();
      let ticks = 0;
      let frameBytes = 0;
      while (!m.result && ticks < 300 * TIJO_TICK_RATE) {
        m.tick();
        ticks++;
        const f = m.frame();
        frameBytes += JSON.stringify(f).length;
        for (const [seat, x, y, z] of f.p) {
          expect(Math.abs(x)).toBeLessThanOrEqual(2200);
          expect(Math.abs(z)).toBeLessThanOrEqual(1500);
          expect(y).toBeGreaterThanOrEqual(0);
          const p = last.get(seat);
          if (p) walked.set(seat, (walked.get(seat) ?? 0) + Math.hypot(x - p[0], z - p[1])); // prettier-ignore
          last.set(seat, [x, z]);
        }
      }
      expect(m.result).not.toBeNull();
      const table = m.table();
      if (process.env.TIJO_STATS)
      console.log(mode, m.score, table, 'ms/tick', (Date.now() - began) / ticks, 'bytes', frameBytes / ticks); // prettier-ignore
      const kills = table.reduce((n, r) => n + r.kills, 0);
      expect(kills).toBeGreaterThan(25);
      // Ninguém passou a partida preso num canto.
      for (const seat of seats)
        expect(walked.get(seat)).toBeGreaterThan(15_000);
      if (mode === 'team') expect(m.score[0] + m.score[1]).toBe(kills);
      expect(tijoTeamOf(4)).toBe(0);
    },
  );
});
