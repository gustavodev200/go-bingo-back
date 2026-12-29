import {
  TIJO_HALF_X,
  TIJO_HALF_Z,
  TIJO_SMOKE_RADIUS,
  TIJO_WEAPONS,
  TijoBit,
  tijoEye,
  tijoHeight,
  tijoHeld,
  tijoPunch,
  tijoSees,
  type TijoBody,
  type TijoCommand,
  type TijoCpuLevel,
} from '../../contracts';
import { fieldTo, nextPoint } from './nav';

interface Skill {
  /** Segundos entre ver e atirar. */
  react: number;
  /** Erro da mira, em radianos. */
  error: number;
  /** Velocidade de giro, em rad/s. */
  turn: number;
  /** Quanto compensa a subida da arma. */
  control: number;
  headshots: number;
}
const SKILLS: Record<TijoCpuLevel, Skill> = {
  easy: { react: 0.75, error: 0.085, turn: 3.2, control: 0.1, headshots: 0 },
  normal: { react: 0.45, error: 0.045, turn: 5, control: 0.45, headshots: 0.12 }, // prettier-ignore
  hard: { react: 0.25, error: 0.022, turn: 8, control: 0.8, headshots: 0.35 },
};

export interface BotEnemy {
  seat: number;
  body: TijoBody;
}
/** O que a CPU enxerga: só o próprio boneco, inimigos vivos e fumaças (a visão é filtrada aqui). */
export interface BotWorld {
  time: number;
  dt: number;
  self: TijoBody;
  blind: boolean;
  enemies: BotEnemy[];
  smokes: { x: number; y: number; z: number }[];
  rand(): number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/** Lista de compras conforme o dinheiro. */
export function botShopping(money: number, rand: () => number): string[] {
  const pick = (...ids: string[]) => ids[Math.floor(rand() * ids.length)];
  if (money >= 5800 && rand() < 0.3)
    return [pick('gaviao', 'britadeira'), 'capacete', 'he'];
  if (money >= 3700)
    return [pick('tijolao', 'falcao', 'falcao'), 'capacete', 'he', 'flash'];
  if (money >= 2700)
    return [pick('tijolao', 'marimbondo', 'sopapo', 'bemtevi'), 'colete'];
  if (money >= 1900)
    return [pick('vespa', 'vespa', 'rolha', 'bemtevi'), 'colete'];
  if (money >= 1250) return [pick('vespa', 'rolha', 'trovao'), 'colete'];
  return [pick('colete', 'trovao', 'rajadinha'), 'flash'];
}

/** Uma CPU: anda pelo mapa atrás de gente, mira com atraso e erro humanos e usa os mesmos comandos de um jogador. */
export class BotBrain {
  yaw = 0;
  pitch = 0;
  private seq = 0;
  private target = -1;
  private sawAt = 0;
  private lastSeen: { x: number; z: number; at: number } | null = null;
  private lookAt = 0;
  private error = { yaw: 0, pitch: 0, until: 0, head: false };
  private strafe = { dir: 0, until: 0 };
  private route: { field: Int16Array; until: number } | null = null;
  private stuck = { x: 0, z: 0, at: 0, jump: 0 };
  private burst = 0;
  private trigger = false;
  private nade: { slot: number; until: number } | null = null;

  /** `phase` espalha as buscas das CPUs por ticks diferentes. */
  constructor(
    private readonly level: TijoCpuLevel,
    private readonly phase = 0,
  ) {}

  spawned(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0;
    this.target = -1;
    this.lastSeen = null;
    this.route = null;
    this.nade = null;
  }

  /** Levou um tiro dali: vira para conferir. */
  hurt(x: number, z: number, time: number): void {
    if (this.target >= 0) return;
    this.lastSeen = { x, z, at: time };
    this.route = null;
    this.lookAt = time + 1;
  }

  think(w: BotWorld): TijoCommand {
    const skill = SKILLS[this.level];
    const me = w.self;
    const c: TijoCommand = { s: ++this.seq, mx: 0, mz: 0, yaw: 0, pitch: 0, b: 0, w: this.weapon(me) }; // prettier-ignore
    const foe = w.blind ? null : this.see(w);
    if (foe) this.fight(w, foe, skill, c);
    else this.roam(w, skill, c);
    c.yaw = this.yaw;
    c.pitch = this.pitch;
    return c;
  }

  private weapon(b: TijoBody): number {
    if (this.nade) return this.nade.slot;
    if (b.primary >= 0 && b.ammo0 + b.res0 > 0) return 0;
    return b.ammo1 + b.res1 > 0 ? 1 : 2;
  }

  /** Procura inimigos dez vezes por segundo; entre uma e outra acompanha o mesmo alvo. */
  private see(w: BotWorld): BotEnemy | null {
    if ((this.seq + this.phase) % 3)
      return w.enemies.find((e) => e.seat === this.target) ?? null;
    return this.scan(w);
  }

  private scan(w: BotWorld): BotEnemy | null {
    const me = w.self;
    const eye = [me.x, me.y + tijoEye(me.crouch), me.z] as const;
    let best: BotEnemy | null = null;
    let score = Infinity;
    for (const e of w.enemies) {
      const dx = e.body.x - me.x;
      const dz = e.body.z - me.z;
      const dist = Math.hypot(dx, dz);
      const off = Math.abs(wrap(Math.atan2(-dx, -dz) - this.yaw));
      const known = e.seat === this.target;
      if (!known && off > 1.05 && dist > 3.5) continue;
      const chest = [e.body.x, e.body.y + tijoHeight(e.body.crouch) * 0.75, e.body.z] as const; // prettier-ignore
      if (this.smoky(w, eye, chest) || !tijoSees(eye, chest)) continue;
      // Não fica trocando de alvo à toa.
      const s = dist * (known ? 0.6 : 1);
      if (s < score) {
        score = s;
        best = e;
      }
    }
    if (best && best.seat !== this.target) this.sawAt = w.time;
    this.target = best ? best.seat : -1;
    if (best) this.lastSeen = { x: best.body.x, z: best.body.z, at: w.time };
    return best;
  }

  private smoky(
    w: BotWorld,
    a: readonly [number, number, number],
    b: readonly [number, number, number],
  ): boolean {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    return w.smokes.some((s) => {
      const y = s.y + 1.2;
      const t = Math.min(1, Math.max(0, ((s.x - a[0]) * d[0] + (y - a[1]) * d[1] + (s.z - a[2]) * d[2]) / len2)); // prettier-ignore
      return Math.hypot(a[0] + d[0] * t - s.x, a[1] + d[1] * t - y, a[2] + d[2] * t - s.z) < TIJO_SMOKE_RADIUS * 0.85; // prettier-ignore
    });
  }

  private turn(w: BotWorld, yaw: number, pitch: number, speed: number): number {
    const dy = wrap(yaw - this.yaw);
    const dp = pitch - this.pitch;
    const max = speed * w.dt;
    this.yaw = wrap(this.yaw + clamp(dy * 0.5, max));
    this.pitch = clamp(this.pitch + clamp(dp * 0.5, max), 1.5);
    return Math.hypot(wrap(yaw - this.yaw), pitch - this.pitch);
  }

  private fight(w: BotWorld, foe: BotEnemy, skill: Skill, c: TijoCommand) {
    const me = w.self;
    this.nade = null;
    c.w = this.weapon(me);
    const gun = tijoHeld(me) ?? TIJO_WEAPONS[0];
    if (w.time > this.error.until) {
      const spread = () => (w.rand() + w.rand() - 1) * skill.error;
      this.error = {
        yaw: spread(),
        pitch: spread(),
        until: w.time + 0.25 + w.rand() * 0.3,
        head: w.rand() < skill.headshots,
      };
    }
    const dx = foe.body.x - me.x;
    const dz = foe.body.z - me.z;
    const dist = Math.hypot(dx, dz);
    const aim = foe.body.y + tijoHeight(foe.body.crouch) * (this.error.head ? 0.88 : 0.66); // prettier-ignore
    const dy = aim - (me.y + tijoEye(me.crouch));
    const [py, pp] = tijoPunch(gun, me.heat);
    // Quem corre de lado é mais difícil de acompanhar.
    const lag = Math.min(1.8, 1 + Math.hypot(foe.body.vx, foe.body.vz) * 0.12);
    const off = this.turn(
      w,
      Math.atan2(-dx, -dz) + this.error.yaw * lag - py * skill.control,
      Math.atan2(dy, dist) + this.error.pitch * lag - pp * skill.control,
      skill.turn,
    );

    const melee = gun.kind === 'knife';
    const close = melee ? 0 : gun.kind === 'shotgun' ? 4 : gun.kind === 'smg' ? 7 : 11; // prettier-ignore
    if (w.time > this.strafe.until)
      this.strafe = {
        dir: Math.floor(w.rand() * 3) - 1,
        until: w.time + 0.35 + w.rand() * 0.7,
      };
    const steady = gun.kind === 'sniper' || (gun.kind === 'rifle' && dist > 9);
    c.mx = this.strafe.dir * (steady ? 0.25 : 1);
    c.mz = dist > close + 2 ? 1 : dist < close - 3 ? -0.6 : 0;
    if (steady && w.time - this.sawAt > skill.react * 0.6) c.mz = 0;
    if (gun.scope) c.b |= TijoBit.ZOOM;

    const ready = w.time - this.sawAt > skill.react;
    const reach = melee ? 1.7 : Math.max(0.05, 0.5 / Math.max(1, dist));
    const onTarget = melee ? dist < reach : off < reach + skill.error;
    // Rajadas curtas de longe para a arma não subir.
    if (me.heat > (dist > 14 ? 4 : 9)) this.burst = w.time + 0.3;
    if (ready && onTarget && w.time > this.burst) {
      this.trigger = gun.auto || !this.trigger;
      if (this.trigger) c.b |= TijoBit.FIRE;
    } else this.trigger = false;
  }

  private roam(w: BotWorld, skill: Skill, c: TijoCommand) {
    const me = w.self;
    this.trigger = false;
    const seen = this.lastSeen;

    // Sumiu atrás da parede: às vezes joga o que tiver.
    if (seen && !this.nade && w.time - seen.at < 0.1 && w.rand() < 0.35) {
      const far = Math.hypot(seen.x - me.x, seen.z - me.z);
      const slot = me.he > 0 ? 3 : me.flash > 0 ? 4 : 0;
      if (slot && far > 6 && far < 18)
        this.nade = { slot, until: w.time + 1.5 };
    }
    if (this.nade && seen) {
      c.w = this.nade.slot;
      const far = Math.hypot(seen.x - me.x, seen.z - me.z);
      const off = this.turn(w, Math.atan2(-(seen.x - me.x), -(seen.z - me.z)), 0.1 + far * 0.02, skill.turn); // prettier-ignore
      if (me.slot === this.nade.slot && me.cd <= 0 && off < 0.15)
        c.b |= TijoBit.FIRE;
      if (w.time > this.nade.until || (me.slot !== c.w && me.cd > 0.5))
        this.nade = null;
      return;
    }
    this.nade = null;

    const mag = me.slot === 0 ? me.ammo0 : me.ammo1;
    if (mag < (tijoHeld(me)?.mag ?? 0) * 0.45) c.b |= TijoBit.RELOAD;

    if (!this.route || w.time > this.route.until) this.plan(w);
    let step = nextPoint(this.route!.field, me.x, me.z);
    if (!step || step.left === 0) {
      this.lastSeen = null;
      this.plan(w);
      step = nextPoint(this.route!.field, me.x, me.z);
    }
    if (!step) return;
    const heading = Math.atan2(-(step.x - me.x), -(step.z - me.z));
    if (seen && w.time < this.lookAt)
      this.turn(w, Math.atan2(-(seen.x - me.x), -(seen.z - me.z)), 0, skill.turn); // prettier-ignore
    else this.turn(w, heading, 0, Math.min(5, skill.turn));
    // Anda para onde o caminho manda, mesmo olhando para outro lado.
    const rel = wrap(heading - this.yaw);
    c.mx = -Math.sin(rel);
    c.mz = Math.cos(rel);

    if (w.time - this.stuck.at > 0.8) {
      const moved = Math.hypot(me.x - this.stuck.x, me.z - this.stuck.z);
      if (moved < 0.3) {
        this.stuck.jump = w.time + 0.2;
        this.route = null;
      }
      this.stuck = { ...this.stuck, x: me.x, z: me.z, at: w.time };
    }
    if (w.time < this.stuck.jump) c.b |= TijoBit.JUMP;
  }

  private plan(w: BotWorld) {
    let x: number;
    let z: number;
    const seen = this.lastSeen;
    if (seen && w.time - seen.at < 6) ({ x, z } = seen);
    else if (w.enemies.length && w.rand() < 0.45) {
      // Palpite da região: ninguém fica rodando em mapa vazio.
      const e = w.enemies[Math.floor(w.rand() * w.enemies.length)].body;
      x = e.x + (w.rand() - 0.5) * 12;
      z = e.z + (w.rand() - 0.5) * 12;
    } else {
      x = (w.rand() * 2 - 1) * (TIJO_HALF_X - 2);
      z = (w.rand() * 2 - 1) * (TIJO_HALF_Z - 2);
    }
    this.route = { field: fieldTo(x, z), until: w.time + 5 + w.rand() * 4 };
  }
}
