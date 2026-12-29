import {
  PELEJA_CARDS,
  pelejaBody,
  pelejaScale,
  type PelejaBlast,
  type PelejaBody,
  type PelejaBodyId,
  type PelejaCardId,
} from './peleja-cards';

/**
 * Simulação determinística do duelo, a mesma no servidor e nos aparelhos.
 * Só usa soma, produto, divisão e raiz quadrada (idênticos em todo motor JS):
 * nada de sorteio, seno, potência ou relógio aqui dentro.
 *
 * O servidor carimba cada jogada com o tique em que ela vale e manda para os
 * dois; quem roda a mesma lista de jogadas chega ao mesmo resultado.
 */
export const PELEJA_TICK_MS = 50;
export const PELEJA_FIELD = {
  w: 1800,
  h: 2800,
  bankTop: 1250,
  bankBottom: 1550,
} as const;
/** Passagens do rio: uma ponte de cada lado e o portal no centro. */
export const PELEJA_CROSSINGS = [
  [150, 450],
  [680, 1120],
  [1350, 1650],
] as const;
export const PELEJA_YARD = { x: 900, y: 1400, r: 230 } as const;
export const PELEJA_TIME = { double: 2400, regular: 3600, end: 4800 } as const;
/** Mana em milésimos. */
export const PELEJA_BREATH = {
  max: 10_000,
  start: 5_000,
  regen: 18,
  yardBonus: 5,
} as const;
/** Duplas: quatro manas no mesmo campo, então cada uma enche mais devagar e as torres aguentam mais. */
export const PELEJA_DUO = { regen: 12, yardBonus: 3, towers: 160 } as const;
/** Lugares pares jogam no lado 0 e ímpares no lado 1; a dupla de um lugar é o de número +2. */
export const pelejaSideOf = (seat: number): PelejaSide =>
  seat % 2 === 0 ? 0 : 1;

export type PelejaSide = 0 | 1;
export interface PelejaMove {
  /** Tique em que entra em cena. */
  t: number;
  side: PelejaSide;
  /** Quem jogou, nas duplas; no um contra um é o próprio lado. */
  seat?: number;
  card: PelejaCardId;
  level: number;
  x: number;
  y: number;
}
export interface PelejaUnit {
  id: number;
  body: PelejaBodyId;
  side: PelejaSide;
  level: number;
  x: number;
  y: number;
  hp: number;
  max: number;
  dmg: number;
  /** Tique em que fica pronto para agir. */
  ready: number;
  cool: number;
  target: number;
  slow: number;
  root: number;
  haste: number;
  /** Último golpe (animação e quebra do disfarce). */
  swing: number;
  /** Último dano sofrido (animação). */
  hurt: number;
  run: number;
  face: 1 | -1;
  risen: boolean;
  /** Escudo que ainda resta e quanto tinha. */
  guard: number;
  shell: number;
  /** Golpes seguidos no mesmo alvo. */
  combo: number;
  comboOn: number;
  /** Quando pode surgir ao lado do alvo de novo. */
  leap: number;
  dies: number;
  /** 0 = não é torre; 1 esquerda, 2 direita, 3 castelo (no referencial do campo). */
  tower: 0 | 1 | 2 | 3;
  dead: boolean;
}
export interface PelejaShot {
  from: { x: number; y: number };
  born: number;
  at: number;
  body: PelejaBodyId;
  side: PelejaSide;
  level: number;
  dmg: number;
  target: number;
  x: number;
  y: number;
}
export interface PelejaZone {
  kind: 'embers' | 'party' | 'rain';
  card?: PelejaCardId;
  side: PelejaSide;
  x: number;
  y: number;
  r: number;
  dmg: number;
  heal: number;
  every: number;
  next: number;
  until: number;
}
interface Cast {
  card: PelejaCardId;
  side: PelejaSide;
  level: number;
  x: number;
  y: number;
  born: number;
  at: number;
}
/** Só para efeitos visuais e sonoros; não muda a simulação. */
export type PelejaFx =
  | {
      k: 'drop' | 'die' | 'hit' | 'rise';
      x: number;
      y: number;
      body: PelejaBodyId;
      side: PelejaSide;
    }
  | {
      k: 'chain' | 'blink';
      x: number;
      y: number;
      tx: number;
      ty: number;
      body: PelejaBodyId;
      side: PelejaSide;
    }
  | {
      k: 'blast' | 'guard';
      x: number;
      y: number;
      r: number;
      body: PelejaBodyId;
      side: PelejaSide;
    }
  | { k: 'spell'; x: number; y: number; card: PelejaCardId; side: PelejaSide }
  | { k: 'tower'; x: number; y: number; side: PelejaSide; tower: 1 | 2 | 3 }
  | { k: 'yard'; side: PelejaSide | -1 };

export interface PelejaVerdict {
  winner: PelejaSide | -1;
  /** Estandartes tomados por cada lado. */
  crowns: [number, number];
  tick: number;
}

const EMBERS = { every: 10, r: 85, share: 22, trail: 45, hit: 60 };
const SPELL_ON_TOWER = 40;
const DEPLOY = 20;
const CHAIN = { reach: 280, share: 60 };
const LEAP = { near: 160, far: 560 };
const seatOf = (m: PelejaMove) => m.seat ?? m.side;
const other = (s: PelejaSide): PelejaSide => (s === 0 ? 1 : 0);

export class PelejaSim {
  tick = 0;
  units: PelejaUnit[] = [];
  shots: PelejaShot[] = [];
  zones: PelejaZone[] = [];
  casts: Cast[] = [];
  /** Mana de cada lugar: dois no um contra um, quatro nas duplas. */
  breath: number[];
  /** Quem domina o círculo de runas e desde quando. */
  yard: { side: PelejaSide | -1; hold: number } = { side: -1, hold: 0 };
  verdict: PelejaVerdict | null = null;
  fx: PelejaFx[] = [];
  private queue: PelejaMove[] = [];
  private nextId = 1;
  private readonly byId = new Map<number, PelejaUnit>();

  constructor(
    towerLevels: readonly [number, number],
    readonly duo = false,
  ) {
    this.breath = Array.from(
      { length: duo ? 4 : 2 },
      () => PELEJA_BREATH.start,
    );
    for (const side of [0, 1] as const) {
      const level = towerLevels[side];
      const at = (x: number, y: number) =>
        side === 0 ? ([x, y] as const) : ([x, PELEJA_FIELD.h - y] as const);
      this.addTower('torre', side, level, ...at(350, 2230), 1);
      this.addTower('torre', side, level, ...at(1450, 2230), 2);
      this.addTower('castelo', side, level, ...at(900, 2560), 3);
    }
  }

  // ----- Consultas ----------------------------------------------------------

  tower(side: PelejaSide, which: 1 | 2 | 3): PelejaUnit | undefined {
    return this.units.find((u) => u.side === side && u.tower === which);
  }
  crowns(): [number, number] {
    const lost = (s: PelejaSide) => {
      if (!this.tower(s, 3)) return 3;
      return (this.tower(s, 1) ? 0 : 1) + (this.tower(s, 2) ? 0 : 1);
    };
    return [lost(1), lost(0)];
  }
  regen(side: PelejaSide): number {
    const rule = this.duo ? PELEJA_DUO : PELEJA_BREATH;
    const base = rule.regen * (this.tick >= PELEJA_TIME.double ? 2 : 1);
    return base + (this.yard.side === side ? rule.yardBonus : 0);
  }
  /** Mana de um lugar, já descontadas as jogadas que ainda não entraram. */
  spare(seat: number): number {
    return this.queue.reduce(
      (left, m) =>
        seatOf(m) === seat ? left - PELEJA_CARDS[m.card].cost * 1000 : left,
      this.breath[seat],
    );
  }
  canDrop(side: PelejaSide, card: PelejaCardId, x: number, y: number): boolean {
    if (!(
      x >= 40 &&
      x <= PELEJA_FIELD.w - 40 &&
      y >= 40 &&
      y <= PELEJA_FIELD.h - 40
    ))
      return false;
    const def = PELEJA_CARDS[card];
    if (def.kind === 'spell') return true;
    if (def.anywhere) return !this.inWater(x, y);
    const mine = side === 0 ? y : PELEJA_FIELD.h - y;
    const open = !this.tower(other(side), x < PELEJA_FIELD.w / 2 ? 1 : 2);
    if (
      mine < (open ? 900 : PELEJA_FIELD.bankBottom + 30) ||
      this.inWater(x, y)
    )
      return false;
    if (def.kind === 'building')
      return this.units.every((u) => !u.tower || dist(u.x - x, u.y - y) > 200);
    return true;
  }
  private inWater(x: number, y: number): boolean {
    if (y <= PELEJA_FIELD.bankTop || y >= PELEJA_FIELD.bankBottom) return false;
    return !PELEJA_CROSSINGS.some(([a, b]) => x >= a && x <= b);
  }
  /** Impressão digital do estado, para achar divergência entre aparelho e servidor. */
  hash(): number {
    let h = this.tick;
    const mix = (v: number) => {
      h = (Math.imul(h, 31) + Math.round(v * 8)) | 0;
    };
    for (const u of this.units) {
      mix(u.id);
      mix(u.x);
      mix(u.y);
      mix(u.hp);
      mix(u.guard);
    }
    this.breath.forEach(mix);
    return h;
  }

  // ----- Avanço -------------------------------------------------------------

  /** Agenda uma jogada; `false` se o tique dela já passou (o aparelho precisa refazer). */
  add(move: PelejaMove): boolean {
    if (move.t <= this.tick) return false;
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1].t > move.t) i--;
    this.queue.splice(i, 0, move);
    return true;
  }

  step(): void {
    if (this.verdict) return;
    this.tick++;
    for (let seat = 0; seat < this.breath.length; seat++)
      this.breath[seat] = Math.min(
        PELEJA_BREATH.max,
        this.breath[seat] + this.regen(pelejaSideOf(seat)),
      );
    while (this.queue.length && this.queue[0].t <= this.tick)
      this.enter(this.queue.shift()!);
    this.updateYard();
    this.landCasts();
    this.landShots();
    this.burnZones();
    const count = this.units.length;
    for (let i = 0; i < count; i++) this.act(this.units[i]);
    this.separate();
    this.bury();
    this.judge();
  }

  private enter(m: PelejaMove): void {
    const def = PELEJA_CARDS[m.card];
    const seat = seatOf(m);
    this.breath[seat] = Math.max(0, this.breath[seat] - def.cost * 1000);
    if (def.spell) {
      this.casts.push({
        card: m.card,
        side: m.side,
        level: m.level,
        x: m.x,
        y: m.y,
        born: this.tick,
        at: this.tick + def.spell.delay,
      });
      return;
    }
    const n = def.count ?? 1;
    const spots = SPOTS[n];
    const dir = m.side === 0 ? 1 : -1;
    for (const [dx, dy] of spots) {
      const u = this.spawn(
        m.card,
        m.side,
        m.level,
        m.x + dx * dir,
        m.y + dy * dir,
      );
      u.ready = this.tick + DEPLOY;
      u.cool = u.ready + 6;
      if (def.body?.life) u.dies = u.ready + def.body.life;
    }
    if (def.body?.entry)
      this.burst(def.body.entry, m.card, m.side, m.level, m.x, m.y);
    this.fx.push({ k: 'drop', x: m.x, y: m.y, body: m.card, side: m.side });
  }

  private spawn(
    body: PelejaBodyId,
    side: PelejaSide,
    level: number,
    x: number,
    y: number,
  ): PelejaUnit {
    const def = pelejaBody(body);
    const hp = pelejaScale(def.hp, level);
    const u: PelejaUnit = {
      id: this.nextId++, body, side, level,
      x: clamp(x, 30, PELEJA_FIELD.w - 30), y: clamp(y, 30, PELEJA_FIELD.h - 30),
      hp, max: hp, dmg: pelejaScale(def.dmg, level),
      ready: this.tick, cool: this.tick, target: 0, slow: 0, root: 0, haste: 0, swing: -99, hurt: -99,
      run: 0, face: side === 0 ? 1 : -1, risen: false, guard: 0, shell: 0, combo: 0, comboOn: 0, leap: 0, dies: 0, tower: 0, dead: false,
    }; // prettier-ignore
    if (def.guard) u.guard = u.shell = Math.round((hp * def.guard) / 100);
    this.units.push(u);
    this.byId.set(u.id, u);
    return u;
  }
  private addTower(
    body: PelejaBodyId,
    side: PelejaSide,
    level: number,
    x: number,
    y: number,
    which: 1 | 2 | 3,
  ): void {
    const u = this.spawn(body, side, level, x, y);
    u.tower = which;
    if (this.duo) u.hp = u.max = Math.round((u.max * PELEJA_DUO.towers) / 100);
  }

  /** O círculo de runas é de quem fica sozinho nele por 1,5 s; dois lados juntos travam a disputa. */
  private updateYard(): void {
    const inside = [0, 0];
    for (const u of this.units)
      if (
        !u.tower &&
        !pelejaBody(u.body).air &&
        u.ready <= this.tick &&
        dist(u.x - PELEJA_YARD.x, u.y - PELEJA_YARD.y) <= PELEJA_YARD.r
      )
        inside[u.side]++;
    const alone: PelejaSide | -1 =
      inside[0] && !inside[1] ? 0 : inside[1] && !inside[0] ? 1 : -1;
    if (alone === -1 || alone === this.yard.side) {
      this.yard.hold = 0;
      return;
    }
    if (++this.yard.hold < 30) return;
    this.yard = { side: alone, hold: 0 };
    this.fx.push({ k: 'yard', side: alone });
  }

  private landCasts(): void {
    if (!this.casts.some((c) => c.at <= this.tick)) return;
    const due = this.casts.filter((c) => c.at <= this.tick);
    this.casts = this.casts.filter((c) => c.at > this.tick);
    for (const c of due) {
      const s = PELEJA_CARDS[c.card].spell!;
      this.fx.push({ k: 'spell', x: c.x, y: c.y, card: c.card, side: c.side });
      const dmg = pelejaScale(s.dmg ?? 0, c.level);
      if (s.party || s.pulses)
        this.zones.push({
          kind: s.party ? 'party' : 'rain', card: c.card, side: c.side, x: c.x, y: c.y, r: s.radius, dmg,
          heal: pelejaScale(s.heal ?? 0, c.level), every: s.party ? 10 : 9, next: this.tick,
          until: this.tick + (s.party ?? s.pulses! * 9 - 1),
        }); // prettier-ignore
      else
        this.blast(
          c.side,
          c.x,
          c.y,
          s.radius,
          dmg,
          s.knock ?? 0,
          s.root ?? 0,
          s.slow ?? 0,
        );
      if (s.guard) {
        const shell = pelejaScale(s.guard, c.level);
        for (const u of this.units) {
          const def = pelejaBody(u.body);
          if (u.side !== c.side || u.dead || u.tower || def.speed === 0)
            continue;
          if (dist(u.x - c.x, u.y - c.y) - def.radius > s.radius) continue;
          // Não acumula: vale o maior dos dois escudos.
          u.guard = Math.max(u.guard, shell);
          u.shell = Math.max(u.shell, u.guard);
        }
      }
    }
  }

  /** Pancada de magia em área: atinge terra e ar, com desconto nas torres. */
  private blast(
    side: PelejaSide,
    x: number,
    y: number,
    r: number,
    dmg: number,
    knock = 0,
    root = 0,
    slow = 0,
  ): void {
    for (const u of this.units) {
      if (u.side === side || u.dead) continue;
      const def = pelejaBody(u.body);
      const d = dist(u.x - x, u.y - y);
      if (d - def.radius > r) continue;
      if (dmg)
        this.hurt(u, u.tower ? Math.round((dmg * SPELL_ON_TOWER) / 100) : dmg);
      if (u.tower || def.speed === 0) continue;
      if (root) u.root = Math.max(u.root, this.tick + root);
      if (slow) u.slow = Math.max(u.slow, this.tick + slow);
      // Puxão nunca passa do centro.
      if (knock) this.push(u, u.x - x, u.y - y, Math.max(knock, -d));
    }
  }
  /** Pancada de quem chega ou de quem cai. */
  private burst(
    b: PelejaBlast,
    body: PelejaBodyId,
    side: PelejaSide,
    level: number,
    x: number,
    y: number,
  ): void {
    this.blast(side, x, y, b.r, pelejaScale(b.dmg ?? 0, level), b.knock ?? 0);
    this.fx.push({ k: 'blast', x, y, r: b.r, body, side });
  }

  private landShots(): void {
    const keep: PelejaShot[] = [];
    for (const s of this.shots) {
      const t = this.byId.get(s.target);
      if (t && !t.dead) {
        s.x = t.x;
        s.y = t.y;
      }
      if (s.at > this.tick) keep.push(s);
      else
        this.impact(
          s.body,
          s.side,
          s.level,
          s.dmg,
          s.x,
          s.y,
          t && !t.dead ? t : null,
          s.from.x,
          s.from.y,
        );
    }
    this.shots = keep;
  }

  private impact(
    body: PelejaBodyId,
    side: PelejaSide,
    level: number,
    dmg: number,
    x: number,
    y: number,
    target: PelejaUnit | null,
    fromX: number,
    fromY: number,
  ): void {
    const def = pelejaBody(body);
    const strike = (u: PelejaUnit) => {
      this.hurt(u, dmg);
      if (u.tower || pelejaBody(u.body).speed === 0) return;
      if (def.slow) u.slow = Math.max(u.slow, this.tick + def.slow);
      if (def.stun) u.root = Math.max(u.root, this.tick + def.stun);
      if (def.knock) this.push(u, u.x - fromX, u.y - fromY, def.knock);
    };
    if (def.splash) {
      for (const u of this.units)
        if (
          u.side !== side &&
          !u.dead &&
          canHit(def, u) &&
          dist(u.x - x, u.y - y) - pelejaBody(u.body).radius <= def.splash
        )
          strike(u);
    } else if (target) strike(target);
    if (def.chain) {
      const done = new Set<number>(target ? [target.id] : []);
      let [px, py] = [x, y];
      for (let i = 0; i < def.chain; i++) {
        let next: PelejaUnit | undefined;
        let best: number = CHAIN.reach;
        for (const u of this.units) {
          if (u.side === side || u.dead || done.has(u.id) || !canHit(def, u))
            continue;
          const d = dist(u.x - px, u.y - py) - pelejaBody(u.body).radius;
          if (d < best) {
            best = d;
            next = u;
          }
        }
        if (!next) break;
        done.add(next.id);
        this.hurt(next, Math.round((dmg * CHAIN.share) / 100));
        this.fx.push({
          k: 'chain',
          x: px,
          y: py,
          tx: next.x,
          ty: next.y,
          body,
          side,
        });
        [px, py] = [next.x, next.y];
      }
    }
    if (def.embers === 'hit') this.embers(side, x, y, dmg, EMBERS.hit);
    this.fx.push({ k: 'hit', x, y, body, side });
  }

  private embers(
    side: PelejaSide,
    x: number,
    y: number,
    dmg: number,
    last: number,
  ): void {
    this.zones.push({
      kind: 'embers',
      side,
      x,
      y,
      r: EMBERS.r,
      dmg: Math.round((dmg * EMBERS.share) / 100),
      heal: 0,
      every: EMBERS.every,
      next: this.tick + EMBERS.every,
      until: this.tick + last,
    });
  }

  private burnZones(): void {
    for (const z of this.zones) {
      if (z.next > this.tick) continue;
      z.next += z.every;
      if (z.kind === 'rain') {
        this.blast(z.side, z.x, z.y, z.r, z.dmg);
        continue;
      }
      for (const u of this.units) {
        if (
          u.dead ||
          dist(u.x - z.x, u.y - z.y) - pelejaBody(u.body).radius > z.r
        )
          continue;
        if (z.kind === 'party') {
          if (u.side !== z.side || u.tower || pelejaBody(u.body).speed === 0)
            continue;
          u.haste = Math.max(u.haste, this.tick + z.every + 2);
          u.hp = Math.min(u.max, u.hp + z.heal);
        } else if (u.side !== z.side && !pelejaBody(u.body).air)
          this.hurt(u, z.dmg);
      }
    }
    this.zones = this.zones.filter((z) => z.until > this.tick);
  }

  private hurt(u: PelejaUnit, dmg: number): void {
    if (dmg <= 0) return;
    u.hurt = this.tick;
    if (u.guard > 0) {
      const held = Math.min(u.guard, dmg);
      u.guard -= held;
      dmg -= held;
      if (u.guard <= 0)
        this.fx.push({
          k: 'guard',
          x: u.x,
          y: u.y,
          r: pelejaBody(u.body).radius,
          body: u.body,
          side: u.side,
        });
    }
    u.hp -= dmg;
  }

  // ----- Cabeça de cada um --------------------------------------------------

  private act(u: PelejaUnit): void {
    if (u.dead || u.ready > this.tick) return;
    const def = pelejaBody(u.body);
    if (def.life) {
      // A construção se desgasta sozinha até sumir no fim da vida útil.
      if (this.tick >= u.dies) u.hp = 0;
      else if (this.tick % 10 === 0) u.hp -= (u.max * 10) / def.life;
    }
    if (def.spawns && (this.tick - u.ready) % def.spawns.every === 20)
      for (let i = 0; i < def.spawns.count; i++) {
        const born = this.spawn(
          def.spawns.body,
          u.side,
          u.level,
          u.x + (def.spawns.count < 2 ? 0 : i ? 45 : -45),
          u.y + (u.side === 0 ? -80 : 80),
        );
        born.ready = this.tick + 8;
      }
    if (def.aura && this.tick % 10 === 0) {
      const dmg = pelejaScale(def.aura, u.level);
      for (const e of this.units)
        if (
          e.side !== u.side &&
          !e.dead &&
          !e.tower &&
          dist(e.x - u.x, e.y - u.y) - pelejaBody(e.body).radius <= def.splash!
        )
          this.hurt(e, dmg);
    }
    if (def.mend && (this.tick + u.id) % 10 === 0) {
      const heal = pelejaScale(def.mend, u.level);
      for (const a of this.units)
        if (
          a !== u &&
          a.side === u.side &&
          !a.dead &&
          !a.tower &&
          pelejaBody(a.body).speed > 0 &&
          a.hp > 0 &&
          dist(a.x - u.x, a.y - u.y) - pelejaBody(a.body).radius <= def.splash!
        )
          a.hp = Math.min(a.max, a.hp + heal);
    }
    if (u.root > this.tick || (def.dmg === 0 && def.speed === 0)) return;

    let t = this.byId.get(u.target);
    if (!t || t.dead || !this.reaches(u, def, t)) {
      if (!t || t.dead || (this.tick + u.id) % 4 === 0) t = this.pick(u, def);
      u.target = t?.id ?? 0;
    }
    if (!t) return;
    if (def.blink && u.leap <= this.tick) this.leap(u, def, t);
    if (this.reaches(u, def, t)) this.strike(u, def, t);
    else if (def.speed > 0) this.walk(u, def, t);
  }

  /** Some e aparece colado no alvo, do lado de onde veio. */
  private leap(u: PelejaUnit, def: PelejaBody, t: PelejaUnit): void {
    const dx = u.x - t.x;
    const dy = u.y - t.y;
    const d = dist(dx, dy);
    if (d < LEAP.near + def.range || d > LEAP.far) return;
    const gap = def.radius + pelejaBody(t.body).radius + 12;
    const x = t.x + (dx / d) * gap;
    const y = t.y + (dy / d) * gap;
    if (this.inWater(x, y)) return;
    this.fx.push({
      k: 'blink',
      x: u.x,
      y: u.y,
      tx: x,
      ty: y,
      body: u.body,
      side: u.side,
    });
    u.x = x;
    u.y = y;
    u.leap = this.tick + def.blink!;
    u.cool = Math.max(u.cool, this.tick + 4);
    this.contain(u, def);
  }
  private reaches(u: PelejaUnit, def: PelejaBody, t: PelejaUnit): boolean {
    return (
      dist(t.x - u.x, t.y - u.y) - def.radius - pelejaBody(t.body).radius <=
      def.range
    );
  }
  private visible(t: PelejaUnit, by: PelejaUnit): boolean {
    if (!pelejaBody(t.body).sneaky) return true;
    return this.tick - t.swing < 40 || dist(t.x - by.x, t.y - by.y) < 260;
  }

  private pick(u: PelejaUnit, def: PelejaBody): PelejaUnit | undefined {
    const sight = Math.max(def.range + def.radius, 600);
    let best: PelejaUnit | undefined;
    let bestD = 0;
    for (const e of this.units) {
      if (
        e.side === u.side ||
        e.dead ||
        e.ready > this.tick + 10 ||
        !canHit(def, e) ||
        !this.visible(e, u)
      )
        continue;
      const d = dist(e.x - u.x, e.y - u.y) - pelejaBody(e.body).radius;
      // Torre se enxerga de qualquer lugar, mas só vale se não houver ninguém por perto.
      const cost =
        d > sight
          ? e.tower && def.speed > 0
            ? 10_000 + d + (e.tower === 3 ? 500 : 0)
            : -1
          : d;
      if (cost < 0 && d > sight) continue;
      if (!best || cost < bestD) {
        best = e;
        bestD = cost;
      }
    }
    return best;
  }

  private strike(u: PelejaUnit, def: PelejaBody, t: PelejaUnit): void {
    if (t.x !== u.x) u.face = t.x > u.x ? 1 : -1;
    if (u.cool > this.tick) return;
    const fury = def.fury && u.hp * 2 < u.max;
    let wait = def.hit;
    if (u.haste > this.tick) wait = wait * 0.72;
    if (fury) wait = wait * 0.65;
    if (u.slow > this.tick) wait = wait * 1.5;
    u.cool = this.tick + Math.round(wait);
    u.swing = this.tick;
    let dmg = def.charge && u.run >= 260 ? u.dmg * 2 : u.dmg;
    if (def.combo) {
      u.combo = u.comboOn === t.id ? Math.min(4, u.combo + 1) : 0;
      u.comboOn = t.id;
      dmg = Math.round((dmg * (100 + def.combo * u.combo)) / 100);
    }
    u.run = 0;
    if (def.shot) {
      const d = dist(t.x - u.x, t.y - u.y);
      this.shots.push({
        from: { x: u.x, y: u.y },
        born: this.tick,
        at: this.tick + 2 + Math.ceil(d / 55),
        body: u.body,
        side: u.side,
        level: u.level,
        dmg,
        target: t.id,
        x: t.x,
        y: t.y,
      });
      return;
    }
    const before = t.hp + t.guard;
    if (def.around)
      this.impact(u.body, u.side, u.level, dmg, u.x, u.y, t, u.x, u.y);
    else this.impact(u.body, u.side, u.level, dmg, t.x, t.y, t, u.x, u.y);
    if (def.drain)
      u.hp = Math.min(
        u.max,
        u.hp +
          Math.round((Math.min(dmg, Math.max(0, before)) * def.drain) / 100),
      );
  }

  private walk(u: PelejaUnit, def: PelejaBody, t: PelejaUnit): void {
    let speed = def.speed;
    if (def.charge && u.run >= 260) speed = speed * 1.7;
    if (u.haste > this.tick) speed = speed * 1.35;
    if (def.fury && u.hp * 2 < u.max) speed = speed * 1.4;
    if (u.slow > this.tick) speed = speed * 0.6;
    let gx = t.x;
    let gy = t.y;
    if (!def.air && !def.swims) [gx, gy] = this.route(u, def, t);
    const dx = gx - u.x;
    const dy = gy - u.y;
    const d = dist(dx, dy);
    if (d < 1) return;
    const k = Math.min(1, speed / d);
    u.x += dx * k;
    u.y += dy * k;
    if (dx > 6) u.face = 1;
    else if (dx < -6) u.face = -1;
    u.run += speed;
    if (def.embers === 'trail' && (this.tick + u.id) % 8 === 0)
      this.embers(u.side, u.x, u.y, u.dmg, EMBERS.trail);
  }

  /** Próximo ponto do caminho por terra: contorna o rio pela passagem mais curta. */
  private route(
    u: PelejaUnit,
    def: PelejaBody,
    t: PelejaUnit,
  ): [number, number] {
    const { bankTop: a, bankBottom: b } = PELEJA_FIELD;
    const zone = (y: number) => (y >= b ? 1 : y <= a ? -1 : 0);
    const from = zone(u.y);
    const to = zone(t.y);
    if (from === to && from !== 0) return [t.x, t.y];
    const lane = (x: number) =>
      PELEJA_CROSSINGS.findIndex(([l, r]) => x >= l - 1 && x <= r + 1);
    const pad = Math.min(def.radius, 60);
    if (from === 0) {
      const here = lane(u.x);
      if (to === 0 && lane(t.x) === here) return [t.x, t.y];
      // Dentro da passagem: sai pela margem do alvo sem encostar na água.
      const out = to === 0 ? (u.side === 0 ? 1 : -1) : to;
      const [l, r] = PELEJA_CROSSINGS[Math.max(0, here)];
      return [clamp(t.x, l + pad, r - pad), out > 0 ? b + 4 : a - 4];
    }
    const near = from > 0 ? b : a;
    const far = to === 0 ? t.y : to > 0 ? b : a;
    let best: [number, number] = [t.x, t.y];
    let bestD = -1;
    for (let i = 0; i < PELEJA_CROSSINGS.length; i++) {
      if (
        to === 0 &&
        !pelejaBody(t.body).swims &&
        lane(t.x) !== i &&
        lane(t.x) >= 0
      )
        continue;
      const [l, r] = PELEJA_CROSSINGS[i];
      const x = clamp(u.x, l + pad, r - pad);
      const d = dist(x - u.x, near - u.y) + dist(t.x - x, t.y - far) + 1;
      if (bestD < 0 || d < bestD) {
        bestD = d;
        best = [x, near + (from > 0 ? -6 : 6)];
      }
    }
    return best;
  }

  private push(u: PelejaUnit, dx: number, dy: number, by: number): void {
    const def = pelejaBody(u.body);
    const d = dist(dx, dy);
    // Corpo pesado quase não sai do lugar.
    const force = by * (def.radius >= 54 ? 0.3 : 1);
    u.x += d > 0 ? (dx / d) * force : 0;
    u.y += d > 0 ? (dy / d) * force : u.side === 0 ? force : -force;
    u.run = 0;
    this.contain(u, def);
  }

  private separate(): void {
    const list = this.units;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const da = pelejaBody(a.body);
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const db = pelejaBody(b.body);
        const min = da.radius + db.radius;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (dx >= min || dx <= -min || dy >= min || dy <= -min) continue;
        if (!!da.air !== !!db.air) continue;
        const d = dist(dx, dy);
        if (d >= min) continue;
        const stillA = da.speed === 0;
        const stillB = db.speed === 0;
        if (stillA && stillB) continue;
        const nx = d > 0 ? dx / d : 1;
        const ny = d > 0 ? dy / d : 0;
        const over = Math.min(10, (min - d) * 0.5);
        if (stillA || stillB) {
          // Parede: afasta e escorrega de lado, para dar a volta em vez de travar.
          const m = stillA ? b : a;
          const s = stillA ? 1 : -1;
          const side = nx * s >= 0 ? 1 : -1;
          m.x += nx * s * over + (ny > 0 ? ny : -ny) * side * 3;
          m.y += ny * s * over;
        } else {
          const share = db.radius / min;
          a.x -= nx * over * share;
          a.y -= ny * over * share;
          b.x += nx * over * (1 - share);
          b.y += ny * over * (1 - share);
        }
      }
    }
    for (const u of list) if (!u.tower) this.contain(u, pelejaBody(u.body));
  }

  /** Mantém no campo e fora da água quem não nada. */
  private contain(u: PelejaUnit, def: PelejaBody): void {
    u.x = clamp(u.x, def.radius, PELEJA_FIELD.w - def.radius);
    u.y = clamp(u.y, def.radius, PELEJA_FIELD.h - def.radius);
    if (def.air || def.swims || def.speed === 0 || !this.inWater(u.x, u.y))
      return;
    const { bankTop, bankBottom } = PELEJA_FIELD;
    let nx = u.x;
    let ny: number = u.y - bankTop < bankBottom - u.y ? bankTop : bankBottom;
    let best = Math.min(u.y - bankTop, bankBottom - u.y);
    for (const [l, r] of PELEJA_CROSSINGS) {
      const edge = u.x < l ? l : r;
      const d = u.x < l ? l - u.x : u.x - r;
      if (d < best) {
        best = d;
        nx = edge;
        ny = u.y;
      }
    }
    u.x = nx;
    u.y = ny;
  }

  private bury(): void {
    let fallen = false;
    const count = this.units.length;
    for (let i = 0; i < count; i++) {
      const u = this.units[i];
      if (u.hp > 0) continue;
      const def = pelejaBody(u.body);
      if (def.rises && !u.risen) {
        u.risen = true;
        u.hp = Math.round((u.max * def.rises) / 100);
        u.ready = this.tick + 30;
        u.slow = u.root = 0;
        this.fx.push({ k: 'rise', x: u.x, y: u.y, body: u.body, side: u.side });
        continue;
      }
      u.dead = true;
      fallen = true;
      this.byId.delete(u.id);
      if (u.tower)
        this.fx.push({
          k: 'tower',
          x: u.x,
          y: u.y,
          side: u.side,
          tower: u.tower,
        });
      else
        this.fx.push({ k: 'die', x: u.x, y: u.y, body: u.body, side: u.side });
      if (def.burst) this.burst(def.burst, u.body, u.side, u.level, u.x, u.y);
      if (def.leaves)
        this.spawn(def.leaves, u.side, u.level, u.x, u.y).ready = this.tick + 6;
    }
    if (fallen) this.units = this.units.filter((u) => !u.dead);
  }

  private judge(): void {
    const crowns = this.crowns();
    const lead = (): PelejaSide | -1 =>
      crowns[0] === crowns[1] ? -1 : crowns[0] > crowns[1] ? 0 : 1;
    const over = (winner: PelejaSide | -1) => {
      this.verdict = { winner, crowns, tick: this.tick };
    };
    if (crowns[0] === 3 || crowns[1] === 3) return over(lead());
    if (this.tick >= PELEJA_TIME.regular && crowns[0] !== crowns[1])
      return over(lead());
    if (this.tick < PELEJA_TIME.end) return;
    // Fim do desempate: perde quem tem a torre mais machucada.
    const worst = (s: PelejaSide) => {
      let min = 1;
      for (const u of this.units)
        if (u.side === s && u.tower && u.hp / u.max < min) min = u.hp / u.max;
      return min;
    };
    const a = worst(0);
    const b = worst(1);
    over(a === b ? -1 : a > b ? 0 : 1);
  }
}

const SPOTS: Record<number, readonly (readonly [number, number])[]> = {
  1: [[0, 0]],
  2: [
    [-45, 0],
    [45, 0],
  ],
  3: [
    [0, -45],
    [-50, 35],
    [50, 35],
  ],
  4: [
    [-38, -38],
    [38, -38],
    [-38, 38],
    [38, 38],
  ],
};
const dist = (x: number, y: number) => Math.sqrt(x * x + y * y);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const canHit = (def: PelejaBody, u: PelejaUnit) => {
  const t = pelejaBody(u.body);
  return def.hits === 'all' || (def.hits === 'build' ? t.speed === 0 : !t.air);
};
