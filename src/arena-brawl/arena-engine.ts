import {
  BRAWL,
  BRAWL_DT,
  BRAWL_HEROES,
  BRAWL_TILE,
  brawlGrid,
  brawlLineClear,
  brawlMove,
  brawlPushOut,
  brawlRows,
  brawlSolid,
  brawlTileAt,
  brawlTileCenter,
  brawlWalk,
  type BrawlBallSnap,
  type BrawlEvent,
  type BrawlGrid,
  type BrawlHeroConfig,
  type BrawlHeroId,
  type BrawlHitTarget,
  type BrawlInput,
  type BrawlMapData,
  type BrawlMode,
  type BrawlPhase,
  type BrawlPlayerStats,
  type BrawlProjectileKind,
  type BrawlSnapshot,
  type BrawlTeamSize,
  type BrawlVec,
} from '../contracts';
import { botThink, newBotMemory, type BotMemory } from './arena-bot';

export interface EnginePlayerSetup {
  slot: number;
  heroId: BrawlHeroId;
  bot: boolean;
}

export interface EngineSetup {
  mode: BrawlMode;
  teamSize: BrawlTeamSize;
  map: BrawlMapData;
  players: readonly EnginePlayerSetup[];
  /** [0, 1) */
  rand: () => number;
}

export interface EnginePlayer {
  slot: number;
  team: number;
  hero: BrawlHeroConfig;
  /** CPU de verdade, ou alguém que caiu e está sendo substituído. */
  bot: boolean;
  memory: BotMemory;
  x: number;
  z: number;
  rot: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnAt: number;
  ammo: number;
  charge: number;
  cubes: number;
  nextAttackAt: number;
  /** Último ataque ou dano sofrido: segura a cura passiva. */
  lastFightAt: number;
  revealedUntil: number;
  /** Empurrão em curso, em blocos por segundo. */
  pushX: number;
  pushZ: number;
  leap: { from: BrawlVec; to: BrawlVec; startedAt: number } | null;
  queue: BrawlInput[];
  lastInput: BrawlInput | null;
  /** Ticks seguidos sem comando novo. */
  starved: number;
  lastSeq: number;
  stats: BrawlPlayerStats;
  /** Dano causado na rodada: desempata quando todos caem juntos. */
  roundDamage: number;
}

export interface EngineTurret {
  id: number;
  slot: number;
  team: number;
  x: number;
  z: number;
  rot: number;
  hp: number;
  maxHp: number;
  nextShotAt: number;
}

interface Projectile {
  id: number;
  slot: number;
  team: number;
  kind: BrawlProjectileKind;
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  radius: number;
  range: number;
  traveled: number;
  damage: number;
  /** Fração do dano no fim do alcance. */
  farDamage: number;
  pierce: boolean;
  breaks: boolean;
  knockback: number;
  bounce: { range: number; damage: number } | null;
  /** Torreta não enche a barra tão rápido quanto o próprio tiro. */
  chargeScale: number;
  hits: Set<string>;
}

interface Ball {
  x: number;
  z: number;
  vx: number;
  vz: number;
  holder: number | null;
  /** Chute de super derruba paredes quebráveis enquanto voa rápido. */
  power: boolean;
  lastTouch: number | null;
  lockSlot: number | null;
  lockUntil: number;
}

export interface EngineResult {
  winner: number | null;
  score: [number, number];
  /** slot -> colocação (1 = melhor). */
  placements: Map<number, number>;
}

/** Fila maior que isto é encurtada: o comando velho perde o passo, mas não o disparo. */
const MAX_QUEUE = 2;
/** Sem comando por mais que isto o personagem para. */
const MAX_STARVED = 5;
const MAX_DT = 0.1;
const TURRET_CHARGE = 0.5;

const r2 = (v: number) => Math.round(v * 100) / 100;
const dist = (a: BrawlVec, b: BrawlVec) => Math.hypot(a.x - b.x, a.z - b.z);
const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * Simulação pura de uma partida: sem Nest, sem socket, sem relógio. Quem chama avança o tempo com
 * `step()` e lê `snapshotFor` / `eventsFor`. O cliente só manda intenção (`pushInput`).
 */
export class ArenaEngine {
  readonly mode: BrawlMode;
  readonly teamSize: BrawlTeamSize;
  readonly map: BrawlMapData;
  readonly players: EnginePlayer[];
  grid: BrawlGrid;
  turrets: EngineTurret[] = [];
  cubes: { id: number; x: number; z: number }[] = [];
  ball: Ball | null = null;
  /** Caixas vivas: bloco -> HP. */
  crates = new Map<number, number>();
  phase: BrawlPhase = 'countdown';
  /** Tempo simulado total, em segundos. */
  now = 0;
  /** Tempo jogado na rodada (não corre na contagem nem na pausa). */
  clock = 0;
  round = 1;
  overtime = false;
  score: [number, number] = [0, 0];
  mapVersion = 0;
  result: EngineResult | null = null;

  private tickNo = 0;
  private phaseEndsAt: number = BRAWL.countdown;
  private projectiles: Projectile[] = [];
  private events: BrawlEvent[] = [];
  private nextId = 1;
  private nextStormAt = 0;
  private stormOverTime = 0;
  private readonly rand: () => number;
  private readonly fullRadius: number;
  /** Solo: quem já caiu, do primeiro ao último. */
  private readonly fallen: number[] = [];

  constructor(setup: EngineSetup) {
    this.mode = setup.mode;
    this.teamSize = setup.teamSize;
    this.map = setup.map;
    this.rand = setup.rand;
    this.grid = brawlGrid(setup.map.rows);
    this.fullRadius = Math.hypot(setup.map.width / 2, setup.map.height / 2);
    this.players = setup.players.map(({ slot, heroId, bot }) => {
      const hero = BRAWL_HEROES[heroId];
      return {
        slot,
        team: this.teamOf(slot),
        hero,
        bot,
        memory: newBotMemory(),
        x: 0,
        z: 0,
        rot: 0,
        hp: hero.hp,
        maxHp: hero.hp,
        alive: true,
        respawnAt: 0,
        ammo: BRAWL.maxAmmo,
        charge: 0,
        cubes: 0,
        nextAttackAt: 0,
        lastFightAt: -BRAWL.healDelay,
        revealedUntil: 0,
        pushX: 0,
        pushZ: 0,
        leap: null,
        queue: [],
        lastInput: null,
        starved: 0,
        lastSeq: 0,
        stats: {
          slot,
          kills: 0,
          deaths: 0,
          damage: 0,
          healing: 0,
          goals: 0,
          cubes: 0,
        },
        roundDamage: 0,
      };
    });
    this.resetField();
  }

  // -------------------------------------------------------------------------
  // Entrada e saída
  // -------------------------------------------------------------------------

  teamOf(slot: number): number {
    return this.mode === 'solo_showdown' ? slot : slot < this.teamSize ? 0 : 1;
  }

  player(slot: number): EnginePlayer | undefined {
    return this.players.find((p) => p.slot === slot);
  }

  /** Liga a CPU para quem caiu (ou devolve o controle a quem voltou). */
  setBot(slot: number, bot: boolean): void {
    const p = this.player(slot);
    if (!p) return;
    p.bot = bot;
    p.memory = newBotMemory();
    p.queue = [];
    p.lastInput = null;
    p.starved = 0;
  }

  /** Quem reconecta recomeça a contagem de `seq` do zero. */
  resetInput(slot: number): void {
    const p = this.player(slot);
    if (!p) return;
    p.queue = [];
    p.lastInput = null;
    p.lastSeq = 0;
  }

  pushInput(slot: number, input: BrawlInput): void {
    const p = this.player(slot);
    if (!p || p.bot || this.result) return;
    const newest = p.queue[p.queue.length - 1]?.seq ?? p.lastSeq;
    if (input.seq <= newest) return;
    p.queue.push(input);
    // Um passo de movimento por tick, sempre: mandar comando mais rápido não faz andar mais.
    while (p.queue.length > MAX_QUEUE) {
      const old = p.queue.shift()!;
      const next = p.queue[0];
      if ((old.fire && !next.fire) || (old.super && !next.super))
        p.queue[0] = {
          ...next,
          fire: old.fire || next.fire,
          super: old.super || next.super,
          aimX: old.aimX,
          aimZ: old.aimZ,
          autoAim: old.autoAim,
        };
    }
  }

  /** Eventos do último passo que este jogador pode saber. */
  eventsFor(slot: number): BrawlEvent[] {
    const team = this.teamOf(slot);
    return this.events.filter((e) => {
      if (e.type !== 'heal' && e.type !== 'cube_taken') return true;
      const target = this.player(e.slot);
      return !target || this.visibleTo(team, target);
    });
  }

  snapshotFor(slot: number): BrawlSnapshot {
    const me = this.player(slot);
    const team = this.teamOf(slot);
    return {
      tick: this.tickNo,
      phase: this.phase,
      timer: r2(this.timer()),
      overtime: this.overtime,
      round: this.round,
      stormRadius: this.mode === 'brawl_ball' ? null : r2(this.stormRadius()),
      lastProcessedSeq: me?.lastSeq ?? 0,
      players: this.players
        .filter((p) => !p.alive || this.visibleTo(team, p))
        .map((p) => ({
          slot: p.slot,
          x: r2(p.x),
          z: r2(p.z),
          rot: r2(p.rot),
          hp: Math.ceil(p.hp),
          maxHp: p.maxHp,
          alive: p.alive,
          inBush: p.alive && this.inBush(p),
          leap: p.leap ? r2(this.leapProgress(p)) : null,
          cubes: p.cubes,
          respawnIn:
            !p.alive && this.mode === 'brawl_ball'
              ? r2(Math.max(0, p.respawnAt - this.now))
              : 0,
          ...(p.team === team
            ? { ammo: r2(p.ammo), super: Math.floor(p.charge) }
            : {}),
        })),
      projectiles: this.projectiles.map((q) => ({
        id: q.id,
        slot: q.slot,
        kind: q.kind,
        x: r2(q.x),
        z: r2(q.z),
        vx: r2(q.vx),
        vz: r2(q.vz),
        r: q.radius,
      })),
      turrets: this.turrets.map((t) => ({
        id: t.id,
        slot: t.slot,
        x: r2(t.x),
        z: r2(t.z),
        rot: r2(t.rot),
        hp: Math.ceil(t.hp),
        maxHp: t.maxHp,
      })),
      powerCubes: this.cubes.map((c) => ({ id: c.id, x: r2(c.x), z: r2(c.z) })),
      ball: this.ballSnap(),
      score: [this.score[0], this.score[1]],
      mapVersion: this.mapVersion,
    };
  }

  /** Mapa com os blocos já quebrados. */
  mapNow(): BrawlMapData {
    return { ...this.map, rows: brawlRows(this.grid) };
  }

  stats(): BrawlPlayerStats[] {
    return this.players.map((p) => ({
      ...p.stats,
      damage: Math.round(p.stats.damage),
      healing: Math.round(p.stats.healing),
    }));
  }

  // -------------------------------------------------------------------------
  // Consultas usadas também pela CPU
  // -------------------------------------------------------------------------

  inBush(p: BrawlVec): boolean {
    return (
      this.grid.cells[brawlTileAt(this.grid, p.x, p.z)] === BRAWL_TILE.BUSH
    );
  }

  /** Um inimigo no arbusto some, salvo se está perto, revelado, no ar ou com a bola. */
  visibleTo(team: number, target: EnginePlayer): boolean {
    if (target.team === team || !this.inBush(target)) return true;
    if (target.revealedUntil > this.now || target.leap) return true;
    if (this.ball?.holder === target.slot) return true;
    return this.players.some(
      (p) =>
        p.team === team && p.alive && dist(p, target) <= BRAWL.bushRevealRadius,
    );
  }

  /** Raio seguro da nuvem agora. */
  stormRadius(): number {
    const { start, shrink } = this.stormTimes();
    const t = Math.max(0, Math.min(1, (this.clock - start) / shrink));
    return this.fullRadius * (1 - t);
  }

  /** Inimigos, torretas e (no solo) caixas que o jogador enxerga, do mais perto ao mais longe. */
  targetsFor(p: EnginePlayer): { x: number; z: number; tile: number }[] {
    const byDistance = <T extends BrawlVec>(list: T[]) =>
      list.sort((a, b) => dist(p, a) - dist(p, b));
    const foes = byDistance([
      ...this.players
        .filter(
          (o) =>
            o.team !== p.team &&
            o.alive &&
            !o.leap &&
            this.visibleTo(p.team, o),
        )
        .map((o) => ({ x: o.x, z: o.z, tile: -1 })),
      ...this.turrets
        .filter((t) => t.team !== p.team)
        .map((t) => ({ x: t.x, z: t.z, tile: -1 })),
    ]);
    const crates = byDistance(
      [...this.crates.keys()].map((tile) => ({
        ...brawlTileCenter(this.grid, tile),
        tile,
      })),
    );
    return [...foes, ...crates];
  }

  /** Centro do gol defendido por `team`. */
  goalCenter(team: number): BrawlVec {
    return { x: 0, z: (team === 0 ? 1 : -1) * (this.grid.height / 2 - 0.5) };
  }

  // -------------------------------------------------------------------------
  // Passo
  // -------------------------------------------------------------------------

  step(rawDt: number = BRAWL_DT): void {
    this.events = [];
    if (this.result) return;
    const dt = Math.max(0, Math.min(MAX_DT, rawDt));
    this.tickNo++;
    this.now += dt;

    if (this.phase === 'countdown') {
      this.drainQueues();
      if (this.now < this.phaseEndsAt) return;
      this.phase = 'playing';
      return;
    }
    if (this.phase === 'round_end') {
      this.drainQueues();
      this.moveBall(dt);
      if (this.now >= this.phaseEndsAt) this.nextRound();
      return;
    }

    this.clock += dt;
    this.respawns();
    for (const p of this.players) this.stepPlayer(p, dt);
    this.stepTurrets();
    this.stepProjectiles(dt);
    this.moveBall(dt);
    this.takeCubes();
    this.stepStorm();
    this.checkEnd();
  }

  private stepPlayer(p: EnginePlayer, dt: number): void {
    const input = p.bot ? this.botInput(p) : this.nextInput(p);
    if (!p.alive) return;

    p.ammo = Math.min(BRAWL.maxAmmo, p.ammo + dt / p.hero.reload);
    if (p.hp < p.maxHp && this.now - p.lastFightAt >= BRAWL.healDelay)
      this.heal(p, p, p.maxHp * BRAWL.healPerSecond * dt, false);

    if (p.leap) {
      this.stepLeap(p);
      return;
    }
    const pushed = Math.hypot(p.pushX, p.pushZ);
    if (pushed > 0.5) {
      brawlMove(this.grid, p, p.pushX * dt, p.pushZ * dt, BRAWL.playerRadius);
      const k = Math.exp(-7 * dt);
      p.pushX *= k;
      p.pushZ *= k;
    } else {
      p.pushX = 0;
      p.pushZ = 0;
    }
    if (!input) return;
    // Empurrão forte tira o controle até perder força.
    if (pushed <= 3) {
      brawlWalk(
        this.grid,
        p,
        input.moveX,
        input.moveZ,
        p.hero.speed *
          (this.ball?.holder === p.slot ? BRAWL.ballCarrySpeed : 1),
        BRAWL.playerRadius,
        dt,
      );
      if (Math.hypot(input.moveX, input.moveZ) > 0.05)
        p.rot = Math.atan2(input.moveX, input.moveZ);
    }
    if (input.super && p.charge >= BRAWL.superMax) this.useSuper(p, input);
    else if (input.fire) this.attack(p, input);
  }

  /** Um comando por tick; sem comando novo repete o movimento por pouco tempo, nunca o disparo. */
  private nextInput(p: EnginePlayer): BrawlInput | null {
    const next = p.queue.shift();
    if (next) {
      p.lastInput = next;
      p.lastSeq = next.seq;
      p.starved = 0;
      return next;
    }
    if (!p.lastInput || ++p.starved > MAX_STARVED) return null;
    return { ...p.lastInput, fire: false, super: false };
  }

  /** Na contagem e na pausa ninguém age, mas o `seq` anda para o front não acumular previsão. */
  private drainQueues(): void {
    for (const p of this.players) {
      const last = p.queue[p.queue.length - 1];
      if (last) p.lastSeq = last.seq;
      p.queue = [];
      p.lastInput = null;
    }
  }

  private botInput(p: EnginePlayer): BrawlInput | null {
    return p.alive ? botThink(this, p, this.rand) : null;
  }

  // -------------------------------------------------------------------------
  // Ataque e super
  // -------------------------------------------------------------------------

  /** Direção (unitária) e distância pedida, de 0 a 1 do alcance. */
  private aim(
    p: EnginePlayer,
    input: BrawlInput,
    range: number,
  ): { x: number; z: number; reach: number } {
    const len = Math.hypot(input.aimX, input.aimZ);
    if (!input.autoAim && len > 0.05)
      return {
        x: input.aimX / len,
        z: input.aimZ / len,
        reach: Math.min(1, len),
      };
    const inRange = this.targetsFor(p).filter(
      (t) => dist(p, t) <= range + BRAWL.playerRadius,
    );
    const target =
      inRange.find((t) => brawlLineClear(this.grid, p, t, t.tile)) ??
      inRange[0];
    if (target) {
      const d = dist(p, target);
      if (d > 1e-3)
        return {
          x: (target.x - p.x) / d,
          z: (target.z - p.z) / d,
          reach: Math.min(1, d / range),
        };
    }
    return { x: Math.sin(p.rot), z: Math.cos(p.rot), reach: 1 };
  }

  private attack(p: EnginePlayer, input: BrawlInput): void {
    if (this.now < p.nextAttackAt) return;
    if (this.ball?.holder === p.slot) {
      this.kick(p, input, false);
      return;
    }
    if (p.ammo < 1) return;
    const a = p.hero.attack;
    const dir = this.aim(p, input, a.range);
    p.ammo -= 1;
    this.acted(p, dir);
    this.events.push({
      type: 'attack',
      slot: p.slot,
      heroId: p.hero.id,
      x: r2(p.x),
      z: r2(p.z),
      rot: r2(p.rot),
    });
    const damage = a.damage * this.power(p);
    switch (a.type) {
      case 'cone':
        this.cone(p, a.range, rad(a.angle), damage);
        break;
      case 'spread':
        this.fan(p, a.pellets, rad(a.angle), (rot) =>
          this.shoot(p, rot, {
            kind: 'pellet',
            speed: a.speed,
            radius: a.radius,
            range: a.range,
            damage,
            farDamage: a.farDamage,
          }),
        );
        break;
      case 'bounce':
        this.shoot(p, p.rot, {
          kind: 'spark',
          speed: a.speed,
          radius: a.radius,
          range: a.range,
          damage,
          bounce: { range: a.bounceRange, damage: a.bounceDamage },
        });
        break;
      case 'wave':
        this.shoot(p, p.rot, {
          kind: 'wave',
          speed: a.speed,
          radius: a.radius,
          range: a.range,
          damage,
          pierce: true,
        });
        break;
    }
  }

  private useSuper(p: EnginePlayer, input: BrawlInput): void {
    if (this.now < p.nextAttackAt) return;
    const s = p.hero.super;
    p.charge = 0;
    if (this.ball?.holder === p.slot) {
      this.kick(p, input, true);
      return;
    }
    const range =
      s.type === 'turret'
        ? s.castRange
        : s.type === 'heal'
          ? s.radius
          : s.range;
    const dir = this.aim(p, input, range);
    this.acted(p, dir);
    this.events.push({
      type: 'super_used',
      slot: p.slot,
      heroId: p.hero.id,
      x: r2(p.x),
      z: r2(p.z),
      rot: r2(p.rot),
    });
    switch (s.type) {
      case 'leap':
        p.pushX = 0;
        p.pushZ = 0;
        p.leap = {
          from: { x: p.x, z: p.z },
          to: this.landing(p, dir, s.range * dir.reach),
          startedAt: this.now,
        };
        break;
      case 'blast':
        this.fan(p, s.pellets, rad(s.angle), (rot) =>
          this.shoot(p, rot, {
            kind: 'super_pellet',
            speed: s.speed,
            radius: s.radius,
            range: s.range,
            damage: s.damage * this.power(p),
            knockback: s.knockback,
            breaks: true,
          }),
        );
        break;
      case 'turret': {
        const spot = this.clearSpot(p, dir, s.castRange * dir.reach);
        // Uma por dono: a nova substitui a antiga.
        this.turrets = this.turrets.filter((t) => t.slot !== p.slot);
        const hp = Math.round(s.hp * this.power(p));
        this.turrets.push({
          id: this.nextId++,
          slot: p.slot,
          team: p.team,
          ...spot,
          rot: p.rot,
          hp,
          maxHp: hp,
          nextShotAt: this.now + s.interval,
        });
        break;
      }
      case 'heal':
        for (const o of this.players)
          if (o.team === p.team && o.alive && dist(p, o) <= s.radius)
            this.heal(p, o, s.amount, true);
        break;
    }
  }

  private acted(p: EnginePlayer, dir: BrawlVec): void {
    p.rot = Math.atan2(dir.x, dir.z);
    p.nextAttackAt = this.now + p.hero.cooldown;
    p.lastFightAt = this.now;
    p.revealedUntil = this.now + BRAWL.bushRevealTime;
  }

  private power(p: EnginePlayer): number {
    return 1 + p.cubes * BRAWL.cubeDamage;
  }

  private fan(
    p: EnginePlayer,
    count: number,
    angle: number,
    shot: (rot: number) => void,
  ): void {
    for (let i = 0; i < count; i++)
      shot(p.rot - angle / 2 + (angle * i) / Math.max(1, count - 1));
  }

  private shoot(
    from: { slot: number; team: number; x: number; z: number },
    rot: number,
    o: Pick<Projectile, 'kind' | 'speed' | 'radius' | 'range' | 'damage'> &
      Partial<Projectile>,
  ): void {
    this.projectiles.push({
      farDamage: 1,
      pierce: false,
      breaks: false,
      knockback: 0,
      bounce: null,
      chargeScale: 1,
      ...o,
      id: this.nextId++,
      slot: from.slot,
      team: from.team,
      x: from.x,
      z: from.z,
      vx: Math.sin(rot) * o.speed,
      vz: Math.cos(rot) * o.speed,
      traveled: 0,
      hits: new Set(),
    });
  }

  /** Golpe em cone: acerta quem está no ângulo e no alcance sem parede no meio. */
  private cone(
    p: EnginePlayer,
    range: number,
    angle: number,
    damage: number,
  ): void {
    const facing = (t: BrawlVec, radius: number) => {
      const d = dist(p, t);
      if (d > range + radius) return false;
      if (d < 0.6) return true;
      const diff = Math.atan2(t.x - p.x, t.z - p.z) - p.rot;
      const off = Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff)));
      return off <= angle / 2 + Math.asin(Math.min(1, radius / d));
    };
    for (const o of this.players)
      if (
        this.canHit(p.team, o) &&
        facing(o, BRAWL.playerRadius) &&
        brawlLineClear(this.grid, p, o)
      )
        this.damagePlayer(o, damage, p);
    for (const t of [...this.turrets])
      if (
        t.team !== p.team &&
        facing(t, BRAWL.playerRadius) &&
        brawlLineClear(this.grid, p, t)
      )
        this.damageTurret(t, damage, p);
    for (const tile of [...this.crates.keys()]) {
      const c = brawlTileCenter(this.grid, tile);
      if (facing(c, 0.5) && brawlLineClear(this.grid, p, c, tile))
        this.damageCrate(tile, damage, p);
    }
  }

  private canHit(team: number, o: EnginePlayer): boolean {
    return o.team !== team && o.alive && !o.leap;
  }

  // -------------------------------------------------------------------------
  // Salto do titan
  // -------------------------------------------------------------------------

  private leapProgress(p: EnginePlayer): number {
    const s = p.hero.super;
    const air = s.type === 'leap' ? s.airTime : 1;
    return Math.min(1, (this.now - p.leap!.startedAt) / air);
  }

  private stepLeap(p: EnginePlayer): void {
    const s = p.hero.super;
    const leap = p.leap!;
    const t = this.leapProgress(p);
    p.x = leap.from.x + (leap.to.x - leap.from.x) * t;
    p.z = leap.from.z + (leap.to.z - leap.from.z) * t;
    if (t < 1 || s.type !== 'leap') return;
    p.leap = null;
    p.revealedUntil = this.now + BRAWL.bushRevealTime;
    this.breakAround(p, s.radius);
    brawlPushOut(this.grid, p, BRAWL.playerRadius);
    this.events.push({
      type: 'super_land',
      slot: p.slot,
      x: r2(p.x),
      z: r2(p.z),
      radius: s.radius,
    });
    const damage = s.damage * this.power(p);
    for (const o of this.players)
      if (
        this.canHit(p.team, o) &&
        dist(p, o) <= s.radius + BRAWL.playerRadius
      ) {
        this.knock(o, p, s.knockback);
        this.damagePlayer(o, damage, p);
      }
    for (const t2 of [...this.turrets])
      if (t2.team !== p.team && dist(p, t2) <= s.radius + BRAWL.playerRadius)
        this.damageTurret(t2, damage, p);
    for (const tile of [...this.crates.keys()])
      if (dist(p, brawlTileCenter(this.grid, tile)) <= s.radius + 0.5)
        this.damageCrate(tile, damage, p);
  }

  /** Ponto de queda: passa por cima de tudo, mas nunca termina em parede fixa ou caixa. */
  private landing(p: BrawlVec, dir: BrawlVec, reach: number): BrawlVec {
    for (let d = reach; d > 0; d -= 0.25) {
      const spot = { x: p.x + dir.x * d, z: p.z + dir.z * d };
      const tile = brawlTileAt(this.grid, spot.x, spot.z);
      if (
        !brawlSolid(this.grid, tile) ||
        this.grid.cells[tile] === BRAWL_TILE.BREAKABLE
      )
        return spot;
    }
    return { x: p.x, z: p.z };
  }

  /** Último ponto livre em linha reta (a torreta não atravessa parede). */
  private clearSpot(p: BrawlVec, dir: BrawlVec, reach: number): BrawlVec {
    const spot = { x: p.x, z: p.z };
    for (let d = 0; d < reach; d += 0.2) {
      const next = { x: spot.x + dir.x * 0.2, z: spot.z + dir.z * 0.2 };
      if (brawlSolid(this.grid, brawlTileAt(this.grid, next.x, next.z))) break;
      spot.x = next.x;
      spot.z = next.z;
    }
    brawlPushOut(this.grid, spot, BRAWL.playerRadius);
    return spot;
  }

  private knock(o: EnginePlayer, from: BrawlVec, speed: number): void {
    const d = dist(o, from);
    const dir =
      d > 1e-3
        ? { x: (o.x - from.x) / d, z: (o.z - from.z) / d }
        : { x: 0, z: 1 };
    o.pushX = dir.x * speed;
    o.pushZ = dir.z * speed;
  }

  // -------------------------------------------------------------------------
  // Projéteis e torretas
  // -------------------------------------------------------------------------

  private stepTurrets(): void {
    for (const t of this.turrets) {
      const s = this.player(t.slot)!.hero.super;
      if (s.type !== 'turret' || this.now < t.nextShotAt) continue;
      const target = this.players
        .filter(
          (o) =>
            this.canHit(t.team, o) &&
            this.visibleTo(t.team, o) &&
            dist(t, o) <= s.range &&
            brawlLineClear(this.grid, t, o),
        )
        .sort((a, b) => dist(t, a) - dist(t, b))[0];
      if (!target) continue;
      t.rot = Math.atan2(target.x - t.x, target.z - t.z);
      t.nextShotAt = this.now + s.interval;
      this.shoot(t, t.rot, {
        kind: 'turret_shot',
        speed: s.speed,
        radius: s.radius,
        range: s.range + 1,
        damage: s.damage,
        chargeScale: TURRET_CHARGE,
      });
    }
  }

  private stepProjectiles(dt: number): void {
    // Saltos criam projéteis novos: eles só andam no próximo tick.
    const flying = this.projectiles;
    this.projectiles = [];
    const alive = flying.filter((q) => {
      const steps = Math.max(1, Math.ceil((q.speed * dt) / 0.25));
      for (let i = 0; i < steps; i++) {
        q.x += (q.vx * dt) / steps;
        q.z += (q.vz * dt) / steps;
        q.traveled += (q.speed * dt) / steps;
        if (!this.projectileHits(q) || q.traveled >= q.range) return false;
      }
      return true;
    });
    this.projectiles = [...alive, ...this.projectiles];
  }

  /** false = o projétil acabou. */
  private projectileHits(q: Projectile): boolean {
    const owner = this.player(q.slot)!;
    const tile = brawlTileAt(this.grid, q.x, q.z);
    const falloff = 1 - (1 - q.farDamage) * Math.min(1, q.traveled / q.range);
    const damage = q.damage * falloff;
    if (brawlSolid(this.grid, tile)) {
      if (this.crates.has(tile)) {
        this.damageCrate(tile, damage, owner);
        return false;
      }
      if (q.breaks && this.grid.cells[tile] === BRAWL_TILE.BREAKABLE) {
        this.breakTiles([tile]);
        return true;
      }
      return false;
    }
    for (const o of this.players) {
      const key = `p${o.slot}`;
      if (
        !this.canHit(q.team, o) ||
        q.hits.has(key) ||
        dist(q, o) > q.radius + BRAWL.playerRadius
      )
        continue;
      q.hits.add(key);
      if (q.knockback)
        this.knock(o, { x: q.x - q.vx, z: q.z - q.vz }, q.knockback);
      this.damagePlayer(o, damage, owner, q.chargeScale);
      if (q.bounce) this.bounce(q, o);
      if (!q.pierce) return false;
    }
    for (const t of this.turrets) {
      const key = `t${t.id}`;
      if (
        t.team === q.team ||
        q.hits.has(key) ||
        dist(q, t) > q.radius + BRAWL.playerRadius
      )
        continue;
      q.hits.add(key);
      this.damageTurret(t, damage, owner);
      if (!q.pierce) return false;
    }
    return true;
  }

  private bounce(q: Projectile, hit: EnginePlayer): void {
    const b = q.bounce!;
    const next = this.players
      .filter(
        (o) =>
          this.canHit(q.team, o) &&
          o !== hit &&
          this.visibleTo(q.team, o) &&
          dist(hit, o) <= b.range &&
          brawlLineClear(this.grid, hit, o),
      )
      .sort((a, c) => dist(hit, a) - dist(hit, c))[0];
    if (!next) return;
    this.shoot(
      { slot: q.slot, team: q.team, x: hit.x, z: hit.z },
      Math.atan2(next.x - hit.x, next.z - hit.z),
      {
        kind: 'spark',
        speed: q.speed,
        radius: q.radius,
        range: b.range + 1,
        damage: q.damage * b.damage,
      },
    );
    this.projectiles[this.projectiles.length - 1].hits.add(`p${hit.slot}`);
  }

  // -------------------------------------------------------------------------
  // Dano, cura e morte
  // -------------------------------------------------------------------------

  private hitEvent(
    by: number | null,
    target: BrawlHitTarget,
    damage: number,
    at: BrawlVec,
  ): void {
    // Cinco chumbinhos no mesmo alvo viram um evento só.
    const same = this.events.find(
      (e) =>
        e.type === 'hit' &&
        e.by === by &&
        JSON.stringify(e.target) === JSON.stringify(target),
    );
    if (same?.type === 'hit') same.damage += Math.round(damage);
    else
      this.events.push({
        type: 'hit',
        by,
        target,
        damage: Math.round(damage),
        x: r2(at.x),
        z: r2(at.z),
      });
  }

  private damagePlayer(
    o: EnginePlayer,
    amount: number,
    by: EnginePlayer | null,
    chargeScale = 1,
  ): void {
    if (!o.alive) return;
    const dealt = Math.min(o.hp, amount);
    o.hp -= amount;
    o.lastFightAt = this.now;
    o.revealedUntil = this.now + BRAWL.bushRevealTime;
    this.hitEvent(
      by?.slot ?? null,
      { kind: 'player', slot: o.slot },
      amount,
      o,
    );
    if (by) {
      by.stats.damage += dealt;
      by.roundDamage += dealt;
      this.charge(by, (dealt / by.hero.superDamage) * chargeScale);
    }
    if (o.hero.superTaken !== null) this.charge(o, dealt / o.hero.superTaken);
    if (o.hp <= 0) this.kill(o, by);
  }

  private charge(p: EnginePlayer, fraction: number): void {
    p.charge = Math.min(BRAWL.superMax, p.charge + fraction * BRAWL.superMax);
  }

  private damageTurret(
    t: EngineTurret,
    amount: number,
    by: EnginePlayer,
  ): void {
    if (t.hp <= 0) return;
    t.hp -= amount;
    this.hitEvent(by.slot, { kind: 'turret', id: t.id }, amount, t);
    if (t.hp > 0) return;
    this.turrets = this.turrets.filter((o) => o !== t);
    this.events.push({ type: 'turret_down', id: t.id, x: r2(t.x), z: r2(t.z) });
  }

  private damageCrate(tile: number, amount: number, by: EnginePlayer): void {
    const hp = this.crates.get(tile);
    if (hp === undefined) return;
    const at = brawlTileCenter(this.grid, tile);
    this.hitEvent(by.slot, { kind: 'crate', tile }, amount, at);
    if (hp > amount) {
      this.crates.set(tile, hp - amount);
      return;
    }
    this.breakTiles([tile]);
    this.dropCubes(at, 1);
  }

  private heal(
    by: EnginePlayer,
    o: EnginePlayer,
    amount: number,
    announce: boolean,
  ): void {
    const healed = Math.min(o.maxHp - o.hp, amount);
    if (healed <= 0) return;
    o.hp += healed;
    if (!announce) return;
    by.stats.healing += healed;
    this.events.push({
      type: 'heal',
      by: by.slot,
      slot: o.slot,
      amount: Math.round(healed),
    });
  }

  private kill(o: EnginePlayer, by: EnginePlayer | null): void {
    o.hp = 0;
    o.alive = false;
    o.leap = null;
    o.pushX = 0;
    o.pushZ = 0;
    o.respawnAt = this.now + BRAWL.ballRespawn;
    o.stats.deaths++;
    if (by) by.stats.kills++;
    this.events.push({
      type: 'kill',
      by: by?.slot ?? null,
      slot: o.slot,
      x: r2(o.x),
      z: r2(o.z),
    });
    if (this.ball?.holder === o.slot) {
      this.ball.holder = null;
      this.ball.vx = 0;
      this.ball.vz = 0;
    }
    if (this.mode === 'solo_showdown') {
      this.dropCubes(o, o.cubes + 1);
      o.cubes = 0;
      this.fallen.push(o.slot);
      this.turrets = this.turrets.filter((t) => t.slot !== o.slot);
    }
  }

  // -------------------------------------------------------------------------
  // Mapa, cubos e nuvem
  // -------------------------------------------------------------------------

  private breakTiles(tiles: number[]): void {
    if (tiles.length === 0) return;
    for (const tile of tiles) {
      this.grid.cells[tile] = BRAWL_TILE.FLOOR;
      this.crates.delete(tile);
    }
    this.mapVersion++;
    this.events.push({
      type: 'wall_break',
      tiles,
      mapVersion: this.mapVersion,
    });
  }

  private breakAround(at: BrawlVec, radius: number): void {
    this.breakTiles(
      this.breakable().filter(
        (tile) => dist(at, brawlTileCenter(this.grid, tile)) <= radius,
      ),
    );
  }

  private breakable(): number[] {
    return this.grid.cells.flatMap((c, i) =>
      c === BRAWL_TILE.BREAKABLE ? [i] : [],
    );
  }

  private dropCubes(at: BrawlVec, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = this.rand() * Math.PI * 2;
      const d = count > 1 ? 0.4 + this.rand() * 0.8 : 0;
      const spot = { x: at.x + Math.sin(a) * d, z: at.z + Math.cos(a) * d };
      brawlPushOut(this.grid, spot, 0.3);
      this.cubes.push({ id: this.nextId++, ...spot });
    }
  }

  private takeCubes(): void {
    this.cubes = this.cubes.filter((c) => {
      const p = this.players.find(
        (o) => o.alive && !o.leap && dist(o, c) <= BRAWL.cubeRadius,
      );
      if (!p) return true;
      p.cubes++;
      p.stats.cubes++;
      p.maxHp += BRAWL.cubeHp;
      p.hp += BRAWL.cubeHp;
      this.events.push({ type: 'cube_taken', slot: p.slot, id: c.id });
      return false;
    });
  }

  private stormTimes(): { start: number; shrink: number } {
    return this.mode === 'solo_showdown'
      ? { start: BRAWL.soloStormStart, shrink: BRAWL.soloStormShrink }
      : { start: BRAWL.knockoutStormStart, shrink: BRAWL.knockoutStormShrink };
  }

  private stepStorm(): void {
    if (this.mode === 'brawl_ball') return;
    if (this.clock < this.nextStormAt) return;
    this.nextStormAt = this.clock + BRAWL.stormInterval;
    const radius = this.stormRadius();
    // Fechada, a nuvem dói cada vez mais: nenhuma cura segura a partida para sempre.
    if (radius <= 0) this.stormOverTime += BRAWL.stormInterval;
    const dps = BRAWL.stormDps + this.stormOverTime * BRAWL.stormRamp;
    // Todos levam o golpe antes de alguém contar como morto primeiro: desempate por dano causado.
    const caught = this.players
      .filter((p) => p.alive && Math.hypot(p.x, p.z) > radius)
      .sort((a, b) => a.hp - b.hp || a.roundDamage - b.roundDamage);
    for (const p of caught)
      this.damagePlayer(p, dps * BRAWL.stormInterval, null);
  }

  // -------------------------------------------------------------------------
  // Bola
  // -------------------------------------------------------------------------

  private kick(p: EnginePlayer, input: BrawlInput, power: boolean): void {
    const ball = this.ball!;
    const manual = Math.hypot(input.aimX, input.aimZ) > 0.05;
    const dir =
      input.autoAim || !manual
        ? this.autoKick(p)
        : this.aim(p, { ...input, autoAim: false }, 1);
    this.acted(p, dir);
    const speed = power ? BRAWL.ballSuperKickSpeed : BRAWL.ballKickSpeed;
    ball.holder = null;
    ball.x = p.x;
    ball.z = p.z;
    ball.vx = dir.x * speed;
    ball.vz = dir.z * speed;
    ball.power = power;
    ball.lockSlot = p.slot;
    ball.lockUntil = this.now + BRAWL.ballKickLock;
    this.events.push({ type: 'ball_kick', slot: p.slot, power });
  }

  /** Toque sem mira: chuta se o gol está aberto; senão passa para o aliado mais adiantado. */
  private autoKick(p: EnginePlayer): BrawlVec {
    const goal = this.goalCenter(1 - p.team);
    const toward = (t: BrawlVec) => {
      const d = Math.max(1e-3, dist(p, t));
      return { x: (t.x - p.x) / d, z: (t.z - p.z) / d };
    };
    if (dist(p, goal) <= 9 && brawlLineClear(this.grid, p, goal))
      return toward(goal);
    const mate = this.players
      .filter(
        (o) =>
          o !== p &&
          o.team === p.team &&
          o.alive &&
          dist(o, goal) < dist(p, goal) &&
          dist(o, p) <= 10 &&
          brawlLineClear(this.grid, p, o),
      )
      .sort((a, b) => dist(a, goal) - dist(b, goal))[0];
    return toward(mate ?? goal);
  }

  private moveBall(dt: number): void {
    const ball = this.ball;
    if (!ball) return;
    if (ball.holder !== null) {
      const p = this.player(ball.holder)!;
      ball.x = p.x;
      ball.z = p.z;
      ball.vx = 0;
      ball.vz = 0;
      this.checkGoal();
      return;
    }
    const speed = Math.hypot(ball.vx, ball.vz);
    const steps = Math.max(1, Math.ceil((speed * dt) / 0.2));
    for (let i = 0; i < steps; i++) {
      ball.x += (ball.vx * dt) / steps;
      ball.z += (ball.vz * dt) / steps;
      if (ball.power) this.breakAround(ball, 0.9);
      const n = brawlPushOut(this.grid, ball, BRAWL.ballRadius);
      if (n) {
        const into = ball.vx * n.x + ball.vz * n.z;
        if (into < 0) {
          ball.vx -= (1 + BRAWL.ballBounce) * into * n.x;
          ball.vz -= (1 + BRAWL.ballBounce) * into * n.z;
        }
      }
      if (this.checkGoal()) return;
    }
    const k = Math.exp(-BRAWL.ballFriction * dt);
    ball.vx *= k;
    ball.vz *= k;
    const left = Math.hypot(ball.vx, ball.vz);
    if (left < 10) ball.power = false;
    if (left < 0.25) {
      ball.vx = 0;
      ball.vz = 0;
    }
    if (this.phase !== 'playing') return;
    const taker = this.players
      .filter(
        (p) =>
          p.alive &&
          !p.leap &&
          dist(p, ball) <= BRAWL.ballPickup &&
          !(ball.lockSlot === p.slot && this.now < ball.lockUntil),
      )
      .sort((a, b) => dist(a, ball) - dist(b, ball))[0];
    if (!taker) return;
    ball.holder = taker.slot;
    ball.lastTouch = taker.slot;
    ball.power = false;
  }

  private checkGoal(): boolean {
    const ball = this.ball!;
    if (this.phase !== 'playing') return false;
    const cell = this.grid.cells[brawlTileAt(this.grid, ball.x, ball.z)];
    if (cell !== BRAWL_TILE.GOAL_A && cell !== BRAWL_TILE.GOAL_B) return false;
    const team = cell === BRAWL_TILE.GOAL_A ? 1 : 0;
    this.score[team]++;
    const by =
      ball.lastTouch === null ? undefined : this.player(ball.lastTouch);
    if (by?.team === team) by.stats.goals++;
    ball.holder = null;
    ball.vx = 0;
    ball.vz = 0;
    this.events.push({
      type: 'goal',
      team,
      by: ball.lastTouch,
      score: [this.score[0], this.score[1]],
    });
    if (this.overtime || this.score[team] >= BRAWL.ballGoals) this.finish(team);
    else this.pause();
    return true;
  }

  private respawns(): void {
    if (this.mode !== 'brawl_ball') return;
    for (const p of this.players)
      if (!p.alive && this.now >= p.respawnAt) {
        this.place(p);
        this.events.push({ type: 'respawn', slot: p.slot });
      }
  }

  private ballSnap(): BrawlBallSnap | null {
    const b = this.ball;
    return b
      ? {
          x: r2(b.x),
          z: r2(b.z),
          vx: r2(b.vx),
          vz: r2(b.vz),
          holder: b.holder,
        }
      : null;
  }

  // -------------------------------------------------------------------------
  // Fases
  // -------------------------------------------------------------------------

  private timer(): number {
    if (this.phase === 'countdown' || this.phase === 'round_end')
      return Math.max(0, this.phaseEndsAt - this.now);
    if (this.phase !== 'playing') return 0;
    if (this.mode === 'brawl_ball')
      return Math.max(
        0,
        BRAWL.ballTime + (this.overtime ? BRAWL.ballOvertime : 0) - this.clock,
      );
    const { start, shrink } = this.stormTimes();
    return Math.max(0, start + shrink - this.clock);
  }

  private checkEnd(): void {
    if (this.phase !== 'playing') return;
    if (this.mode === 'brawl_ball') {
      if (!this.overtime && this.clock >= BRAWL.ballTime) {
        if (this.score[0] !== this.score[1])
          return this.finish(this.score[0] > this.score[1] ? 0 : 1);
        this.overtime = true;
        this.events.push({ type: 'overtime' });
        this.breakTiles(this.breakable());
      } else if (this.clock >= BRAWL.ballTime + BRAWL.ballOvertime)
        this.finish(null);
      return;
    }
    const alive = this.players.filter((p) => p.alive);
    const teams = new Set(alive.map((p) => p.team));
    if (teams.size > 1) return;
    if (this.mode === 'solo_showdown') {
      this.finish(alive[0]?.slot ?? this.fallen[this.fallen.length - 1]);
      return;
    }
    const damage = (team: number) =>
      this.players
        .filter((p) => p.team === team)
        .reduce((n, p) => n + p.roundDamage, 0);
    // Os dois times caíram juntos: leva quem causou mais dano na rodada; igual, sorteio.
    const winner =
      alive[0]?.team ??
      (damage(0) === damage(1)
        ? this.rand() < 0.5
          ? 0
          : 1
        : damage(0) > damage(1)
          ? 0
          : 1);
    this.score[winner]++;
    this.events.push({
      type: 'round_end',
      round: this.round,
      winner,
      score: [this.score[0], this.score[1]],
    });
    if (this.score[winner] >= BRAWL.knockoutWins) this.finish(winner);
    else this.pause();
  }

  private pause(): void {
    this.phase = 'round_end';
    this.phaseEndsAt = this.now + BRAWL.roundEnd;
    this.projectiles = [];
  }

  private nextRound(): void {
    this.round++;
    if (this.mode === 'knockout') {
      this.grid = brawlGrid(this.map.rows);
      this.mapVersion++;
      this.clock = 0;
      this.nextStormAt = 0;
      this.stormOverTime = 0;
    }
    this.phase = 'countdown';
    this.phaseEndsAt = this.now + BRAWL.countdown;
    this.resetField();
    this.events.push({
      type: 'round_start',
      round: this.round,
      rows: brawlRows(this.grid),
      mapVersion: this.mapVersion,
    });
  }

  /** Todo mundo no lugar, cheio de vida; a barra de super passa de uma rodada para a outra. */
  private resetField(): void {
    this.projectiles = [];
    this.turrets = [];
    this.cubes = [];
    this.crates = new Map(
      this.grid.cells.flatMap((c, i) =>
        c === BRAWL_TILE.CRATE ? [[i, BRAWL.crateHp] as const] : [],
      ),
    );
    this.ball =
      this.mode === 'brawl_ball'
        ? {
            x: 0,
            z: 0,
            vx: 0,
            vz: 0,
            holder: null,
            power: false,
            lastTouch: null,
            lockSlot: null,
            lockUntil: 0,
          }
        : null;
    for (const p of this.players) {
      this.place(p);
      p.roundDamage = 0;
    }
  }

  private place(p: EnginePlayer): void {
    const spawn =
      this.map.spawns[
        this.mode === 'solo_showdown'
          ? p.slot
          : p.team * 3 + (p.slot % this.teamSize)
      ];
    p.x = spawn.x;
    p.z = spawn.z;
    p.rot = Math.atan2(-spawn.x, -spawn.z);
    p.hp = p.maxHp;
    p.alive = true;
    p.ammo = BRAWL.maxAmmo;
    p.leap = null;
    p.pushX = 0;
    p.pushZ = 0;
    p.nextAttackAt = 0;
    p.lastFightAt = this.now - BRAWL.healDelay;
    p.revealedUntil = 0;
    p.memory = newBotMemory();
  }

  private finish(winner: number | null): void {
    this.phase = 'match_end';
    const placements = new Map<number, number>();
    if (this.mode === 'solo_showdown') {
      // Quem ficou de pé primeiro, depois do último ao primeiro a cair.
      const standing = this.players.filter((p) => p.alive).map((p) => p.slot);
      [...standing, ...[...this.fallen].reverse()].forEach((slot, i) =>
        placements.set(slot, i + 1),
      );
    } else
      for (const p of this.players)
        placements.set(p.slot, winner === null || p.team === winner ? 1 : 2);
    this.result = { winner, score: [this.score[0], this.score[1]], placements };
  }
}
