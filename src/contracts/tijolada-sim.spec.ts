import {
  TIJO_BOXES,
  TIJO_FREE_SPAWNS,
  TIJO_ITEM_IDS,
  TIJO_SPAWNS,
  TIJO_WEAPONS,
  TIJO_WEAPON_INDEX,
  TijoBit,
  tijoArm,
  tijoBuy,
  tijoBuyProblem,
  tijoDamage,
  tijoDir,
  tijoFly,
  tijoItemName,
  tijoMove,
  tijoNewBody,
  tijoPack,
  tijoPrice,
  tijoPunch,
  tijoRayBody,
  tijoRayWorld,
  tijoSees,
  tijoShotDirs,
  tijoSpread,
  tijoUnpack,
  type TijoBody,
  type TijoCommand,
} from './index';

const cmd = (over: Partial<TijoCommand> = {}): TijoCommand => ({
  s: 1,
  mx: 0,
  mz: 0,
  yaw: 0,
  pitch: 0,
  b: 0,
  w: 1,
  ...over,
});
const run = (p: TijoBody, ticks: number, c: Partial<TijoCommand>) => {
  for (let i = 0; i < ticks; i++) tijoMove(p, cmd({ ...c, s: i + 1 }));
};
/** Para +X. */
const EAST = -Math.PI / 2;

describe('mapa', () => {
  it('é simétrico: girar 180° devolve as mesmas caixas', () => {
    const key = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      y0: number,
      y1: number,
    ) =>
      // prettier-ignore
      [x0, z0, x1, z1, y0, y1].map((v) => (v + 0).toFixed(3)).join();
    const all = new Set(TIJO_BOXES.map((b) => key(b.x0, b.z0, b.x1, b.z1, b.y0, b.y1))); // prettier-ignore
    for (const b of TIJO_BOXES)
      expect(all).toContain(key(0 - b.x1, 0 - b.z1, 0 - b.x0, 0 - b.z0, b.y0, b.y1)); // prettier-ignore
  });

  it('ninguém nasce dentro de uma caixa', () => {
    for (const [x, z] of [...TIJO_SPAWNS.flat(), ...TIJO_FREE_SPAWNS]) {
      const p = tijoNewBody(x, z);
      run(p, 5, {});
      expect([p.x, p.y, p.z]).toEqual([x, 0, z]);
    }
  });

  it('de uma base não se vê a outra', () => {
    for (const [ax, az] of TIJO_SPAWNS[0])
      for (const [bx, bz] of TIJO_SPAWNS[1])
        expect([ax, az, bx, bz, tijoSees([ax, 1.6, az], [bx, 1.6, bz])]).toEqual([ax, az, bx, bz, false]); // prettier-ignore
  });
});

describe('movimento', () => {
  it('anda para onde olha e para na parede', () => {
    const p = tijoNewBody(0, -9);
    run(p, 20, { mz: 1 });
    expect(p.z).toBeLessThan(-11);
    expect(p.x).toBeCloseTo(0);
    run(p, 200, { mz: 1 });
    expect(p.z).toBeGreaterThanOrEqual(-15 + 0.319);
  });

  it('pula caixote baixo, mas não o alto', () => {
    const low = tijoNewBody(-11.5, -0.4);
    run(low, 25, { mz: 1, yaw: EAST, b: TijoBit.JUMP });
    expect(low.y).toBeGreaterThan(0.7);
    const high = tijoNewBody(-5.8, 1);
    run(high, 60, { mz: 1, yaw: Math.PI, b: TijoBit.JUMP });
    expect(high.z).toBeLessThan(2.6);
  });

  it('sobe e desce escada andando, sem pular', () => {
    const p = tijoNewBody(-10, 13.4);
    run(p, 45, { mz: 1, yaw: EAST });
    expect(p.y).toBeCloseTo(2.4);
    for (let i = 0; i < 50 && p.x > -9.2; i++) {
      tijoMove(p, cmd({ mz: 1, yaw: -EAST }));
      expect(p.ground).toBe(1);
    }
    expect(p.y).toBe(0);
  });

  it('agachar e andar devagar reduzem a velocidade; congelado não sai do lugar', () => {
    const dist = (b: number, frozen = false) => {
      const p = tijoNewBody(-20, 0);
      for (let i = 0; i < 20; i++) tijoMove(p, cmd({ mz: 1, yaw: Math.PI, b }), frozen); // prettier-ignore
      return p.z;
    };
    expect(dist(TijoBit.CROUCH)).toBeLessThan(dist(0) * 0.7);
    expect(dist(TijoBit.WALK)).toBeLessThan(dist(0) * 0.7);
    expect(dist(0, true)).toBe(0);
  });

  it('repetir os comandos sobre o estado empacotado chega ao mesmo lugar', () => {
    const a = tijoNewBody(-20, 6);
    const c = (i: number) => cmd({ s: i, mz: 1, mx: 0.3, yaw: EAST + i * 0.02, b: i % 20 ? 0 : TijoBit.JUMP }); // prettier-ignore
    for (let i = 0; i < 40; i++) tijoMove(a, c(i));
    const b = tijoUnpack(tijoPack(a));
    for (let i = 40; i < 80; i++) {
      tijoMove(a, c(i));
      tijoMove(b, c(i));
    }
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.01);
  });
});

describe('armas', () => {
  const fire = (p: TijoBody, ticks: number, held = true) => {
    let shots = 0;
    for (let i = 0; i < ticks; i++)
      for (const a of tijoArm(
        p,
        cmd({ s: i, w: p.slot, b: held || i % 2 ? TijoBit.FIRE : 0 }),
      ))
        // prettier-ignore
        if (a.k === 'shot') shots++;
    return shots;
  };
  const withGun = (id: string) => {
    const w = { body: tijoNewBody(), money: 9999, armor: 0, helmet: false };
    expect(tijoBuy(w, id)).toBeNull();
    w.body.cd = 0;
    return w.body;
  };

  it('automática respeita a cadência; semi só atira por clique', () => {
    const auto = withGun('tijolao');
    expect(fire(auto, 60)).toBeGreaterThanOrEqual(19);
    expect(auto.ammo0).toBeLessThanOrEqual(11);
    expect(fire(tijoNewBody(), 60)).toBe(1);
    expect(fire(tijoNewBody(), 60, false)).toBeGreaterThan(8);
  });

  it('pente vazio recarrega sozinho e gasta a reserva', () => {
    const p = withGun('gaviao');
    p.ammo0 = 1;
    fire(p, 60);
    expect(p.reload).toBeGreaterThan(0);
    for (let i = 0; i < 110; i++) tijoArm(p, cmd({ w: 0 }));
    expect([p.ammo0, p.res0]).toEqual([5, 20]);
  });

  it('sem munição nenhuma só faz clique', () => {
    const p = tijoNewBody();
    p.ammo1 = p.res1 = 0;
    expect(tijoArm(p, cmd({ b: TijoBit.FIRE }))).toEqual([{ k: 'empty' }]);
  });

  it('trocar de arma leva um tempo e só vale para o que se tem', () => {
    const p = withGun('vespa');
    tijoArm(p, cmd({ w: 3 }));
    expect(p.slot).toBe(0);
    tijoArm(p, cmd({ w: 2, b: TijoBit.FIRE }));
    expect(p.slot).toBe(2);
    expect(p.cd).toBeGreaterThan(0.3);
  });

  it('granada sai da mão e volta para a arma', () => {
    const p = withGun('he');
    tijoArm(p, cmd({ w: 3 }));
    p.cd = 0;
    expect(tijoArm(p, cmd({ w: 3, b: TijoBit.FIRE }))).toEqual([
      { k: 'throw', grenade: 'he' },
    ]);
    expect([p.he, p.slot]).toEqual([0, 1]);
  });

  it('correr, pular e atirar sem parar abrem a mira; luneta e agachar fecham', () => {
    const p = withGun('falcao');
    const still = tijoSpread(p);
    p.vx = 5;
    expect(tijoSpread(p)).toBeGreaterThan(still * 4);
    p.vx = 0;
    p.ground = 0;
    expect(tijoSpread(p)).toBeGreaterThan(still * 4);
    p.ground = 1;
    expect(tijoSpread(p, 10)).toBeGreaterThan(still);
    p.crouch = 1;
    expect(tijoSpread(p)).toBeLessThan(still);
    const sniper = withGun('gaviao');
    const hip = tijoSpread(sniper);
    sniper.zoom = 1;
    expect(tijoSpread(sniper)).toBeLessThan(hip / 10);
    expect(tijoPunch(TIJO_WEAPONS[TIJO_WEAPON_INDEX.falcao], 5)[1]).toBeGreaterThan(0.05); // prettier-ignore
  });

  it('o mesmo tiro abre igual no servidor e no front', () => {
    const p = withGun('rolha');
    const dirs = () => tijoShotDirs(p, cmd({ s: 42 }), TIJO_WEAPON_INDEX.rolha, 0, 3); // prettier-ignore
    expect(dirs()).toEqual(dirs());
    expect(dirs()).toHaveLength(9);
    expect(new Set(dirs().map((d) => d.join())).size).toBe(9);
  });
});

describe('acertos', () => {
  const target = { x: 0, y: 0, z: -10, crouch: 0 };
  it('separa cabeça, corpo e pernas', () => {
    const at = (y: number) => tijoRayBody([0, y, 0], [0, 0, -1], target)?.part;
    expect(at(1.6)).toBe('head');
    expect(at(1.1)).toBe('body');
    expect(at(0.3)).toBe('legs');
    expect(at(2)).toBeUndefined();
    expect(tijoRayBody([0, 1.6, 0], [0, 0, 1], target)).toBeNull();
  });

  it('paredes seguram o tiro', () => {
    const r = tijoRayWorld([-20, 1, 0], tijoDir(EAST, 0), 80);
    expect(r.t).toBeCloseTo(4);
    expect(r.axis).toBe(0);
  });

  it('colete e distância reduzem o dano; fuzil na cabeça sem capacete derruba', () => {
    const w = TIJO_WEAPON_INDEX.tijolao;
    expect(tijoDamage(w, 0, 'head', 100, false).hp).toBeGreaterThan(100);
    const bare = tijoDamage(w, 5, 'body', 0, false).hp;
    const vest = tijoDamage(w, 5, 'body', 100, false);
    expect(vest.hp).toBeLessThan(bare);
    expect(vest.armor).toBeGreaterThan(0);
    const shotgun = TIJO_WEAPON_INDEX.rolha;
    expect(tijoDamage(shotgun, 20, 'body', 0, false).hp).toBeLessThan(6);
  });

  it('granada quica e fica dentro do mapa', () => {
    const g = { x: -20, y: 1.6, z: 0, vx: -15, vy: 5, vz: 3 };
    for (let i = 0; i < 120; i++) tijoFly(g);
    expect(g.x).toBeGreaterThan(-22);
    expect(g.y).toBeGreaterThanOrEqual(0);
    expect(g.y).toBeLessThan(0.4);
  });
});

describe('loja', () => {
  const wallet = (money: number) => ({ body: tijoNewBody(), money, armor: 0, helmet: false }); // prettier-ignore
  it('todo item tem nome e preço, e dá para comprar', () => {
    for (const id of TIJO_ITEM_IDS) {
      expect(tijoItemName(id)).not.toBe(id);
      const w = wallet(20_000);
      expect(tijoBuy(w, id)).toBeNull();
      expect(w.money).toBe(20_000 - tijoPrice(id));
      expect(tijoBuyProblem(w, id)).toBe('Você já tem');
    }
  });
  it('recusa sem dinheiro, item estranho e a faca', () => {
    expect(tijoBuy(wallet(100), 'tijolao')).toBe('Falta dinheiro');
    expect(tijoBuy(wallet(9000), 'bazuca')).toBe('Item desconhecido');
    expect(tijoBuy(wallet(9000), 'faca')).toBe('Item desconhecido');
  });
});
