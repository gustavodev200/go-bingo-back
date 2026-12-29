import {
  TIJO_BUY_TIME,
  TIJO_COUNTDOWN,
  TIJO_DT,
  TIJO_END_PAUSE,
  TIJO_FREE_SPAWNS,
  TIJO_GRENADES,
  TIJO_HE_RADIUS,
  TIJO_KNIFE,
  TIJO_MONEY,
  TIJO_OVERTIME,
  TIJO_PROTECT,
  TIJO_RESPAWN,
  TIJO_SMOKE_TIME,
  TIJO_SPAWNS,
  TIJO_WEAPONS,
  TijoFlag,
  tijoArm,
  tijoBuy,
  tijoDamage,
  tijoDir,
  tijoEye,
  tijoFly,
  tijoHeight,
  tijoHeldIndex,
  tijoMove,
  tijoNewBody,
  tijoPack,
  tijoRange,
  tijoRayBody,
  tijoRayWorld,
  tijoSees,
  tijoShotDirs,
  tijoTeamOf,
  type TijoAction,
  type TijoBody,
  type TijoCommand,
  type TijoFrame,
  type TijoFrameEvent,
  type TijoGrenade,
  type TijoInput,
  type TijoMatchPhase,
  type TijoMe,
  type TijoMeEvent,
  type TijoPart,
  type TijoProjectile,
  type TijoRules,
  type TijoWallet,
} from '../../contracts';
import { BotBrain, botShopping } from './bot';

export interface TijoKill {
  killer: number;
  victim: number;
  assist: number | null;
  weapon: number;
  head: boolean;
}

interface Player extends TijoWallet {
  seat: number;
  brain: BotBrain | null;
  hp: number;
  alive: boolean;
  respawnAt: number;
  buyUntil: number;
  protectUntil: number;
  blindUntil: number;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  /** Mortes seguidas sem eliminar ninguém. */
  losing: number;
  /** Dano recebido nesta vida, por lugar. */
  hurtBy: Map<number, number>;
  yaw: number;
  pitch: number;
  queue: TijoInput[];
  seq: number;
  budget: number;
  starved: number;
  events: TijoMeEvent[];
}

type Pose = Pick<TijoBody, 'x' | 'y' | 'z' | 'crouch'>;
interface Grenade extends TijoProjectile {
  id: number;
  kind: TijoGrenade;
  owner: number;
  at: number;
}
interface Smoke {
  id: number;
  x: number;
  y: number;
  z: number;
  until: number;
}

/** Quanto o servidor volta no tempo para conferir um tiro, no máximo. */
const MAX_REWIND = 12;
const MAX_QUEUE = 12;
/** Comandos acumulados que o cliente pode gastar de uma vez depois de um engasgo. */
const MAX_BUDGET = 8;
export const HE_WEAPON = -2;

const cm = (v: number) => Math.round(v * 100);

/** Uma partida de mata-mata. Sem rede nem relógio de parede: tudo anda por `tick()`. */
export class TijoMatch {
  readonly score: [number, number] = [0, 0];
  result: { winner: number; walkover: boolean } | null = null;
  private readonly players = new Map<number, Player>();
  private readonly history: { tick: number; poses: Map<number, Pose> }[] = [];
  private grenades: Grenade[] = [];
  private smokes: Smoke[] = [];
  private events: TijoFrameEvent[] = [];
  private kills: TijoKill[] = [];
  private phase: TijoMatchPhase = 'countdown';
  private phaseEnd = TIJO_COUNTDOWN;
  private tickNo = 0;
  private clock: number;
  private overtime = false;
  private nextDrip = TIJO_MONEY.dripEvery;
  private nextId = 1;
  private winner = 0;

  constructor(
    seats: readonly { seat: number; bot: boolean }[],
    private readonly rules: TijoRules,
    private readonly rand: () => number,
  ) {
    this.clock = rules.minutes * 60;
    for (const s of seats) this.add(s.seat, s.bot);
  }

  private get time(): number {
    return this.tickNo * TIJO_DT;
  }

  /** Entra no começo ou no meio da partida. */
  add(seat: number, bot: boolean): void {
    const p: Player = {
      seat,
      brain: bot ? new BotBrain(this.rules.cpu, seat) : null,
      body: tijoNewBody(),
      hp: 100,
      armor: 0,
      helmet: false,
      money: TIJO_MONEY.start,
      alive: false,
      respawnAt: 0,
      buyUntil: 0,
      protectUntil: 0,
      blindUntil: 0,
      kills: 0,
      deaths: 0,
      assists: 0,
      damage: 0,
      losing: 0,
      hurtBy: new Map(),
      yaw: 0,
      pitch: 0,
      queue: [],
      seq: 0,
      budget: 1,
      starved: 0,
      events: [],
    };
    this.players.set(seat, p);
    this.spawn(p);
  }

  /** Saiu: o boneco some; se o outro lado ficou sozinho, acaba por W.O. */
  remove(seat: number): void {
    if (!this.players.delete(seat) || this.result) return;
    const left = [...this.players.keys()];
    if (this.rules.mode === 'ffa') {
      if (left.length === 1) this.result = { winner: left[0], walkover: true };
      return;
    }
    for (const team of [0, 1])
      if (!left.some((s) => tijoTeamOf(s) === team))
        this.result ??= { winner: 1 - team, walkover: true };
  }

  /** Um humano assume o lugar (de uma CPU ou vago). */
  replace(seat: number): void {
    this.players.delete(seat);
    this.add(seat, false);
  }

  pushInput(seat: number, input: TijoInput): void {
    const p = this.players.get(seat);
    if (!p || input.s <= (p.queue.at(-1)?.s ?? p.seq)) return;
    p.queue.push(input);
    if (p.queue.length > MAX_QUEUE) p.queue.shift();
  }

  /** O cliente recarregou a página e a contagem dele recomeçou. */
  resetInput(seat: number): void {
    const p = this.players.get(seat);
    if (!p) return;
    p.queue = [];
    p.seq = 0;
  }

  /** Compra em ordem o que der. Devolve o motivo se nada foi comprado. */
  buy(seat: number, items: readonly string[]): string | null {
    const p = this.players.get(seat);
    if (!p || this.phase === 'ending' || this.phase === 'over')
      return 'A partida acabou';
    if (!this.canBuy(p)) return 'O tempo de compra acabou';
    const problems = items.map((id) => tijoBuy(p, id));
    return problems.every((x) => x !== null) ? problems[0] : null;
  }

  private canBuy(p: Player): boolean {
    return !p.alive || this.phase === 'countdown' || this.time < p.buyUntil;
  }

  tick(): void {
    if (this.phase === 'over' || this.result) return;
    this.tickNo++;
    this.advancePhase();
    if (this.phase !== 'ending') {
      for (const p of this.players.values()) this.act(p);
      this.fly();
      this.income();
      for (const p of this.players.values())
        if (!p.alive && this.time >= p.respawnAt) this.spawn(p);
      if (this.phase === 'play') this.judge();
    }
    this.smokes = this.smokes.filter((s) => s.until > this.time);
    const poses = new Map<number, Pose>();
    for (const p of this.players.values())
      if (p.alive) poses.set(p.seat, { x: p.body.x, y: p.body.y, z: p.body.z, crouch: p.body.crouch }); // prettier-ignore
    this.history.push({ tick: this.tickNo, poses });
    if (this.history.length > MAX_REWIND + 2) this.history.shift();
  }

  private advancePhase(): void {
    if (this.phase === 'countdown' && this.time >= this.phaseEnd) {
      this.phase = 'play';
      this.events.push({ k: 'whistle' });
      for (const p of this.players.values()) {
        p.buyUntil = this.time + TIJO_BUY_TIME;
        p.protectUntil = this.time + TIJO_PROTECT;
      }
    } else if (this.phase === 'play')
      this.clock = Math.max(0, this.clock + (this.overtime ? TIJO_DT : -TIJO_DT)); // prettier-ignore
    else if (this.phase === 'ending' && this.time >= this.phaseEnd) {
      this.phase = 'over';
      this.result = { winner: this.winner, walkover: false };
    }
  }

  // --- Jogadores -----------------------------------------------------------

  private act(p: Player): void {
    if (p.brain) {
      if (p.alive) this.step(p, this.think(p, p.brain), this.tickNo);
      return;
    }
    p.budget = Math.min(MAX_BUDGET, p.budget + 1.05);
    // Um comando por tick; mais de um só para esvaziar atraso acumulado.
    for (
      let n = 0;
      n < 3 &&
      p.queue.length &&
      p.budget >= 1 &&
      (n === 0 || p.queue.length > 2);
      n++
    ) {
      // prettier-ignore
      const c = p.queue.shift()!;
      p.seq = c.s;
      p.budget--;
      p.starved = 0;
      if (p.alive) this.step(p, c, c.t);
    }
    // Conexão engasgou: o boneco para (e cai, se estava no ar).
    if (p.alive && !p.queue.length && ++p.starved > 8)
      this.step(p, { s: p.seq, mx: 0, mz: 0, yaw: p.yaw, pitch: p.pitch, b: 0, w: p.body.slot }, this.tickNo); // prettier-ignore
  }

  private step(p: Player, c: TijoCommand, seenTick: number): void {
    const frozen = this.phase === 'countdown';
    p.yaw = c.yaw;
    p.pitch = c.pitch;
    tijoMove(p.body, c, frozen);
    for (const a of tijoArm(p.body, c, frozen)) this.perform(p, c, a, seenTick);
  }

  private perform(p: Player, c: TijoCommand, a: TijoAction, seen: number) {
    if (a.k === 'reload') this.events.push({ k: 'reload', p: p.seat });
    if (a.k === 'throw') {
      const [x, y, z] = tijoDir(c.yaw, Math.min(1.5, c.pitch + 0.12));
      const b = p.body;
      this.grenades.push({
        id: this.nextId++,
        kind: a.grenade,
        owner: p.seat,
        at: this.time + (a.grenade === 'smoke' ? 1.8 : 1.6),
        x: b.x + x * 0.3,
        y: b.y + tijoEye(b.crouch) + y * 0.3,
        z: b.z + z * 0.3,
        vx: x * 15 + b.vx * 0.5,
        vy: y * 15 + 1.5,
        vz: z * 15 + b.vz * 0.5,
      });
      p.protectUntil = 0;
      this.events.push({ k: 'throw', p: p.seat });
    }
    if (a.k === 'shot') this.shoot(p, c, a.weapon, a.heat, seen);
  }

  private shoot(
    p: Player,
    c: TijoCommand,
    weapon: number,
    heat: number,
    seen: number,
  ) {
    // prettier-ignore
    p.protectUntil = 0;
    const b = p.body;
    const from = [b.x, b.y + tijoEye(b.crouch), b.z] as const;
    const range = tijoRange(weapon);
    const targets = this.targetsAt(p, seen);
    let dirs = tijoShotDirs(b, c, weapon, heat, p.seat);
    // A facada varre um pouco para os lados.
    if (weapon === TIJO_KNIFE)
      dirs = [dirs[0], tijoDir(c.yaw - 0.2, c.pitch), tijoDir(c.yaw + 0.2, c.pitch)]; // prettier-ignore
    const ends: number[] = [];
    let flesh = 0;
    const total = new Map<Player, { hp: number; armor: number; head: boolean }>(); // prettier-ignore
    for (const [i, d] of dirs.entries()) {
      let t = tijoRayWorld(from, d, range).t;
      let hit: { target: Player; pose: Pose; part: TijoPart } | null = null;
      for (const { target, pose } of targets) {
        const r = tijoRayBody(from, d, pose);
        if (r && r.t < t) {
          t = r.t;
          hit = { target, pose, part: r.part };
        }
      }
      ends.push(cm(from[0] + d[0] * t), cm(from[1] + d[1] * t), cm(from[2] + d[2] * t)); // prettier-ignore
      if (!hit) continue;
      flesh |= 1 << i;
      const { target } = hit;
      const sum = total.get(target) ?? { hp: 0, armor: 0, head: false };
      const dmg = tijoDamage(weapon, t, hit.part, target.armor - sum.armor, target.helmet); // prettier-ignore
      if (weapon === TIJO_KNIFE) {
        const facing = tijoDir(target.yaw, 0);
        if (facing[0] * d[0] + facing[2] * d[2] > 0.5) dmg.hp *= 3;
      }
      sum.hp += dmg.hp;
      sum.armor += dmg.armor;
      sum.head ||= hit.part === 'head';
      total.set(target, sum);
      if (weapon === TIJO_KNIFE) break;
    }
    this.events.push({ k: 'shot', p: p.seat, w: weapon, e: ends, f: flesh });
    for (const [target, d] of total) this.hurt(target, p, d.hp, d.armor, weapon, d.head); // prettier-ignore
  }

  /** Inimigos onde o atirador os via (compensação de lag). */
  private targetsAt(p: Player, seen: number): { target: Player; pose: Pose }[] {
    const at = Math.min(this.tickNo - 1, Math.max(this.tickNo - MAX_REWIND, seen)); // prettier-ignore
    const next = this.history.findIndex((h) => h.tick >= at);
    const b = this.history[next];
    const a = this.history[next - 1] ?? b;
    const k = b && a !== b ? (at - a.tick) / (b.tick - a.tick) : 1;
    const out: { target: Player; pose: Pose }[] = [];
    for (const target of this.players.values()) {
      if (!target.alive || !this.hostile(p, target)) continue;
      if (this.time < target.protectUntil) continue;
      const pb = b?.poses.get(target.seat);
      const pa = a?.poses.get(target.seat) ?? pb;
      // Acabou de nascer: ainda não tem passado.
      if (!pa || !pb || p.brain) {
        out.push({ target, pose: target.body });
        continue;
      }
      const mix = (key: keyof Pose) => pa[key] + (pb[key] - pa[key]) * k;
      out.push({ target, pose: { x: mix('x'), y: mix('y'), z: mix('z'), crouch: mix('crouch') } }); // prettier-ignore
    }
    return out;
  }

  private hostile(a: Player, b: Player): boolean {
    if (a === b) return false;
    return this.rules.mode === 'ffa' || tijoTeamOf(a.seat) !== tijoTeamOf(b.seat); // prettier-ignore
  }

  private hurt(
    v: Player,
    by: Player,
    hp: number,
    armor: number,
    weapon: number,
    head: boolean,
  ) {
    // prettier-ignore
    if (!v.alive || this.phase !== 'play') return;
    const dmg = Math.min(v.hp, Math.max(1, Math.round(hp)));
    v.hp -= dmg;
    v.armor = Math.max(0, Math.round(v.armor - armor));
    if (v.armor === 0) v.helmet = false;
    v.body.slow = Math.min(1, v.body.slow + 0.5);
    v.events.push({ k: 'hurt', dmg, x: by.body.x, z: by.body.z });
    const kill = v.hp <= 0;
    if (by !== v) {
      by.damage += dmg;
      v.hurtBy.set(by.seat, (v.hurtBy.get(by.seat) ?? 0) + dmg);
      by.events.push({ k: 'hit', dmg, head, kill });
      v.brain?.hurt(by.body.x, by.body.z, this.time);
    }
    if (kill) this.die(v, by, weapon, head);
  }

  private die(v: Player, by: Player, weapon: number, head: boolean): void {
    const suicide = by === v;
    v.alive = false;
    v.deaths++;
    v.respawnAt = this.time + TIJO_RESPAWN;
    this.pay(v, Math.min(TIJO_MONEY.deathMax, TIJO_MONEY.death + v.losing * TIJO_MONEY.deathStep)); // prettier-ignore
    v.losing++;
    let assist: number | null = null;
    if (!suicide) {
      by.kills++;
      by.losing = 0;
      this.pay(by, TIJO_WEAPONS[weapon]?.reward ?? 300);
      if (this.rules.mode === 'team') this.score[tijoTeamOf(by.seat)]++;
      for (const [seat, dmg] of v.hurtBy) {
        const helper = this.players.get(seat);
        if (!helper || helper === by || dmg < 35 || !this.hostile(helper, v))
          continue;
        helper.assists++;
        this.pay(helper, TIJO_MONEY.assist);
        assist = seat;
      }
    }
    v.hurtBy.clear();
    // Perde o que carregava; dá para comprar de novo enquanto espera.
    const { x, y, z } = v.body;
    v.body = { ...tijoNewBody(), x, y, z };
    v.armor = 0;
    v.helmet = false;
    this.kills.push({ killer: by.seat, victim: v.seat, assist, weapon, head });
    if (v.brain) this.shop(v);
  }

  private pay(p: Player, amount: number): void {
    p.money = Math.min(TIJO_MONEY.max, p.money + amount);
  }

  private shop(p: Player): void {
    for (const id of botShopping(p.money, this.rand)) tijoBuy(p, id);
  }

  private spawn(p: Player): void {
    const team = this.rules.mode === 'team';
    const options = team ? TIJO_SPAWNS[tijoTeamOf(p.seat)] : TIJO_FREE_SPAWNS;
    const others = [...this.players.values()].filter((o) => o !== p && o.alive);
    let best = options[0];
    let top = -Infinity;
    for (const o of options) {
      let near = 14;
      for (const other of others) {
        const d = Math.hypot(other.body.x - o[0], other.body.z - o[1]);
        if (d < 1) near = -20;
        else if (this.hostile(p, other)) near = Math.min(near, d);
      }
      const value = near + this.rand() * 5;
      if (value > top) {
        top = value;
        best = o;
      }
    }
    const first = p.deaths === 0;
    Object.assign(p.body, { x: best[0], y: 0, z: best[1], vx: 0, vy: 0, vz: 0, ground: 1, crouch: 0, slow: 0, cd: 0 }); // prettier-ignore
    p.body.slot = p.body.primary >= 0 ? 0 : 1;
    p.yaw = best[2];
    p.pitch = 0;
    p.hp = 100;
    p.alive = true;
    p.blindUntil = 0;
    p.buyUntil = this.time + TIJO_BUY_TIME;
    p.protectUntil = this.time + TIJO_PROTECT;
    p.events.push({ k: 'spawn', yaw: best[2] });
    p.brain?.spawned(best[2]);
    if (p.brain && first) this.shop(p);
  }

  private think(p: Player, brain: BotBrain): TijoCommand {
    return brain.think({
      time: this.time,
      dt: TIJO_DT,
      self: p.body,
      blind: this.time < p.blindUntil,
      enemies: [...this.players.values()]
        .filter((o) => o.alive && this.hostile(p, o))
        .map((o) => ({ seat: o.seat, body: o.body })),
      smokes: this.smokes,
      rand: this.rand,
    });
  }

  // --- Granadas ------------------------------------------------------------

  private fly(): void {
    const live: Grenade[] = [];
    for (const g of this.grenades) {
      tijoFly(g);
      if (this.time < g.at) live.push(g);
      else this.burst(g);
    }
    this.grenades = live;
  }

  private burst(g: Grenade): void {
    this.events.push({ k: 'boom', g: TIJO_GRENADES.indexOf(g.kind), x: cm(g.x), y: cm(g.y), z: cm(g.z) }); // prettier-ignore
    if (g.kind === 'smoke') {
      this.smokes.push({ id: g.id, x: g.x, y: g.y, z: g.z, until: this.time + TIJO_SMOKE_TIME }); // prettier-ignore
      return;
    }
    const from = [g.x, g.y + 0.15, g.z] as const;
    const owner = this.players.get(g.owner);
    for (const p of [...this.players.values()]) {
      if (!p.alive || this.time < p.protectUntil) continue;
      const b = p.body;
      const eye = [b.x, b.y + tijoEye(b.crouch), b.z] as const;
      const dist = Math.hypot(eye[0] - g.x, b.y + tijoHeight(b.crouch) / 2 - g.y, eye[2] - g.z); // prettier-ignore
      if (g.kind === 'flash') {
        if (dist > 22 || !tijoSees(from, eye)) continue;
        const d = tijoDir(p.yaw, p.pitch);
        const facing = (d[0] * (g.x - eye[0]) + d[1] * (g.y - eye[1]) + d[2] * (g.z - eye[2])) / (dist || 1); // prettier-ignore
        const time = (facing > 0.3 ? 3.2 : facing > -0.3 ? 1.4 : 0.5) * (1 - dist / 30); // prettier-ignore
        p.blindUntil = Math.max(p.blindUntil, this.time + time);
        continue;
      }
      // Quem saiu da sala não elimina mais ninguém.
      if (!owner || dist > TIJO_HE_RADIUS) continue;
      if (p !== owner && !this.hostile(owner, p)) continue;
      const chest = [b.x, b.y + 0.9, b.z] as const;
      if (!tijoSees(from, eye) && !tijoSees(from, chest)) continue;
      const raw = 105 * (1 - dist / TIJO_HE_RADIUS) * (p === owner ? 0.6 : 1);
      this.hurt(p, owner, p.armor > 0 ? raw * 0.6 : raw, raw * 0.2, HE_WEAPON, false); // prettier-ignore
    }
  }

  // --- Placar --------------------------------------------------------------

  private income(): void {
    if (this.phase !== 'play') return;
    this.nextDrip -= TIJO_DT;
    if (this.nextDrip > 0) return;
    this.nextDrip = TIJO_MONEY.dripEvery;
    for (const p of this.players.values()) this.pay(p, TIJO_MONEY.drip);
  }

  /** Lados do placar: times, ou cada lugar. Do maior para o menor; desempate por dano. */
  private standings(): { side: number; kills: number; damage: number }[] {
    const all = [...this.players.values()];
    const sides =
      this.rules.mode === 'ffa'
        ? all.map((p) => ({ side: p.seat, kills: p.kills, damage: p.damage }))
        : [0, 1].map((team) => ({
            side: team,
            kills: this.score[team],
            damage: all
              .filter((p) => tijoTeamOf(p.seat) === team)
              .reduce((n, p) => n + p.damage, 0),
          }));
    return sides.sort((a, b) => b.kills - a.kills || b.damage - a.damage || a.side - b.side); // prettier-ignore
  }

  private judge(): void {
    const [first, second] = this.standings();
    const limit = this.rules.kills > 0 && first.kills >= this.rules.kills;
    const ahead = !second || first.kills > second.kills;
    if (!limit && !this.overtime && this.clock > 0) return;
    if (!ahead && !limit) {
      if (!this.overtime) {
        this.overtime = true;
        this.clock = 0;
      }
      if (this.clock < TIJO_OVERTIME) return;
    }
    this.winner = first.side;
    this.phase = 'ending';
    this.phaseEnd = this.time + TIJO_END_PAUSE;
    this.events.push({ k: 'end' });
  }

  /** Linhas do placar final, do melhor para o pior (o lado campeão primeiro). */
  table(): {
    seat: number;
    kills: number;
    deaths: number;
    assists: number;
    damage: number;
  }[] {
    // prettier-ignore
    return [...this.players.values()]
      .sort((a, b) => b.kills - a.kills || b.damage - a.damage || a.deaths - b.deaths || a.seat - b.seat) // prettier-ignore
      .map(({ seat, kills, deaths, assists, damage }) => ({ seat, kills, deaths, assists, damage })); // prettier-ignore
  }

  drainKills(): TijoKill[] {
    const out = this.kills;
    this.kills = [];
    return out;
  }

  // --- Quadros -------------------------------------------------------------

  /** O mundo agora; esvazia os eventos (podem ser de mais de um tick). */
  frame(): TijoFrame {
    const ev = this.events;
    this.events = [];
    return {
      tick: this.tickNo,
      phase: this.phase,
      left: Math.max(0, Math.round((this.phaseEnd - this.time) * 10) / 10),
      clock: this.overtime ? Math.floor(this.clock) : Math.ceil(this.clock),
      overtime: this.overtime,
      score: [this.score[0], this.score[1]],
      p: [...this.players.values()].map((p) => {
        const b = p.body;
        const flags =
          (p.alive ? TijoFlag.ALIVE : 0) |
          (b.ground ? TijoFlag.GROUND : 0) |
          (p.helmet ? TijoFlag.HELMET : 0) |
          (p.armor > 0 ? TijoFlag.ARMOR : 0) |
          (this.time < p.protectUntil ? TijoFlag.PROTECTED : 0) |
          (b.reload > 0 ? TijoFlag.RELOADING : 0);
        return [p.seat, cm(b.x), cm(b.y), cm(b.z), Math.round(p.yaw * 1000), Math.round(p.pitch * 1000), Math.round(b.crouch * 100), flags, tijoHeldIndex(b), p.kills, p.deaths]; // prettier-ignore
      }),
      g: this.grenades.map((g) => [g.id, TIJO_GRENADES.indexOf(g.kind), cm(g.x), cm(g.y), cm(g.z)]), // prettier-ignore
      sm: this.smokes.map((s) => [s.id, cm(s.x), cm(s.y), cm(s.z), Math.round((s.until - this.time) * 10) / 10]), // prettier-ignore
      ev,
    };
  }

  /** Estado privado; esvazia os avisos. */
  me(seat: number): TijoMe | null {
    const p = this.players.get(seat);
    if (!p) return null;
    const left = (until: number) => Math.max(0, Math.round((until - this.time) * 100) / 100); // prettier-ignore
    const ev = p.events;
    p.events = [];
    return {
      tick: this.tickNo,
      seq: p.seq,
      b: tijoPack(p.body),
      hp: p.hp,
      armor: p.armor,
      helmet: p.helmet,
      money: p.money,
      dead: p.alive ? 0 : Math.max(0.01, left(p.respawnAt)),
      buy: this.canBuy(p) ? Math.max(0.1, left(p.buyUntil)) : 0,
      blind: left(p.blindUntil),
      ev,
    };
  }
}
