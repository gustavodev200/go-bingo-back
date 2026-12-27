import {
  MARE_BODY_H,
  MARE_BODY_R,
  MARE_CREATURES,
  MARE_CREATURE_KINDS,
  MARE_DAY,
  MARE_DEPLOYS,
  MARE_DOORS,
  MARE_EQUIP_SLOTS,
  MARE_EYE,
  MARE_EYE_CROUCH,
  MARE_FRAME_RATE,
  MARE_HOTBAR,
  MARE_ITEMS,
  MARE_LOOT,
  MARE_NODES,
  MARE_REACH,
  MARE_SLOTS,
  MARE_STEP_DT,
  MARE_TEAM_MAX,
  MARE_TICK_RATE,
  MARE_TIERS,
  MARE_TRADES,
  MARE_VIEW,
  MareBit,
  MareFlag,
  MareGrid,
  MareMap,
  mareCraftTime,
  mareDeployBoxes,
  mareDirection,
  mareGround,
  mareKnows,
  mareNodeBox,
  marePackBody,
  marePieceCost,
  mareRayBox,
  mareRaycast,
  mareStep,
  mareSunlight,
  type MareAct,
  type MareBagState,
  type MareBody,
  type MareBox,
  type MareBoxView,
  type MareCrate,
  type MareCreatureKind,
  type MareDelta,
  type MareDeployState,
  type MareEntity,
  type MareFrame,
  type MareFx,
  type MareInput,
  type MareMe,
  type MareNode,
  type MarePieceState,
  type MarePlaceName,
  type MarePlayerInfo,
  type MareQueueItem,
  type MareServerEvent,
  type MareServerPayloads,
  type MareSlots,
  type MareSnapshot,
  type MareSpace,
  type MareStack,
  type MareStats,
} from '../../contracts';
import { DomainError } from '../../core/domain-error';
import { Bases, newDeploy, type Deploy, type Piece } from './bases';
import {
  missingKind,
  newCreature,
  stepCreature,
  wildSpot,
  type Creature,
  type CreatureHost,
  type Prey,
} from './creatures';
import {
  countItem,
  giveItem,
  giveStack,
  hasAll,
  makeStack,
  moveStack,
  takeAll,
  takeItem,
  type SlotRules,
} from './inventory';

/** Where the world sends things; `pid` null = everyone in it. */
export interface MareOut {
  send<E extends MareServerEvent>(
    pid: number | null,
    event: E,
    payload: MareServerPayloads[E],
  ): void;
}

export interface SimConfig {
  seed: number;
  pvp: boolean;
  rate: number;
}

type BoxRef =
  | { kind: 'crate'; id: string }
  | { kind: 'deploy'; id: number }
  | { kind: 'bag'; id: number };

interface Bag extends MareBagState {
  slots: MareSlots;
  goneAt: number;
}

type MeKey = keyof MareMe;

interface Player {
  pid: number;
  userId: string;
  name: string;
  body: MareBody;
  yaw: number;
  pitch: number;
  crouch: boolean;
  running: boolean;
  bag: MareSlots;
  /** Same order as MARE_EQUIP_SLOTS. */
  wear: MareSlots;
  held: number;
  learned: string[];
  queue: MareQueueItem[];
  stats: MareStats;
  /** HP still to be healed slowly. */
  regen: number;
  dead: boolean;
  respawnAt: number;
  team: number;
  invite: number;
  // --- live only
  online: boolean;
  /** Body stays in the world until then after a disconnect. */
  leaveAt: number;
  box: BoxRef | null;
  bench: number;
  seq: number;
  inputs: MareInput['m'];
  budget: number;
  nextAttack: number;
  reloadUntil: number;
  lastHitBy: string;
  trail: { t: number; x: number; y: number; z: number }[];
  dirty: Set<MeKey>;
}

interface Arrow {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  pid: number;
  damage: number;
  until: number;
}
interface Fuse {
  x: number;
  y: number;
  z: number;
  at: number;
  item: string;
  pid: number;
}
interface Team {
  id: number;
  leader: number;
  members: number[];
}
interface CrateState {
  slots: MareSlots | null;
  /** World ms it fills again; 0 = untouched. */
  refillAt: number;
}

type SavedPlayer = Pick<
  Player,
  | 'pid'
  | 'userId'
  | 'name'
  | 'body'
  | 'yaw'
  | 'bag'
  | 'wear'
  | 'held'
  | 'learned'
  | 'queue'
  | 'stats'
  | 'regen'
  | 'dead'
  | 'team'
>;

/** The whole world in one document: bags and chests are always saved together, so nothing can be duplicated. */
export interface MareSave {
  v: 1;
  now: number;
  nextId: number;
  hourAt: number;
  players: SavedPlayer[];
  frames: MareFrame[];
  pieces: Piece[];
  deploys: Deploy[];
  bags: Bag[];
  teams: Team[];
  gone: [number, number][];
  crates: [string, CrateState][];
}

const HOUR = 3_600_000;
const LINGER_MS = 45_000;
const RESPAWN_MS = 5_000;
const BED_MS = 120_000;
const NODE_MS = 10 * 60_000;
const CRATE_MS = 12 * 60_000;
const BODY_MS = 15 * 60_000;
const DROP_MS = 5 * 60_000;
const SUPPLY_MS = 20 * 60_000;
const GUARD_MS = 8 * 60_000;
const PLANT_MAX = 10_000;
const REWIND_MS = 400;
const MAX_DEPLOYS = 150;
const MAX_PIECES = 600;

const NEW_STATS = (): MareStats => ({
  hp: 100,
  food: 70,
  water: 70,
  temp: 24,
  bleed: 0,
  poison: 0,
  rad: 0,
});

const fail = (message: string): never => {
  throw new DomainError('INVALID_MOVE', message);
};
const refuse = (reason: string | null) => {
  if (reason) fail(reason);
};
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const cm = (v: number) => Math.round(v * 100) / 100;

const pieceState = (p: Piece): MarePieceState => {
  const { id, f, k, i, j, l, e, tier, hp, door } = p;
  return { id, f, k, i, j, l, e, tier, hp, door };
};
const deployState = (d: Deploy): MareDeployState => {
  const { id, k, x, y, z, yaw, hp, o, on, crop, grow, water } = d;
  return { id, k, x, y, z, yaw, hp, o, on, crop, grow, water };
};
const bagState = ({ id, x, y, z, name, kind }: Bag): MareBagState => ({
  id,
  x,
  y,
  z,
  name,
  kind,
});

/**
 * One island, fully simulated on the server. Clients only send intentions
 * (movement commands and actions); positions, damage, items and buildings are
 * decided here. No I/O: the service feeds the time and stores the save.
 */
export class MareSim {
  readonly space: MareSpace;
  readonly bases: Bases;
  /** World milliseconds; keeps counting (in one jump) while the world sleeps. */
  now = 0;
  private nextId = 1;
  private hourAt = HOUR;
  private secondAt = 0;
  private tickNo = 0;
  private supplyAt = SUPPLY_MS;
  private herdAt = 0;
  private readonly nodes = new Map<number, MareNode>();
  private readonly crateDefs = new Map<string, MareCrate>();
  private readonly players = new Map<number, Player>();
  private readonly byUser = new Map<string, Player>();
  private readonly creatures = new Map<number, Creature>();
  private readonly posts: { x: number; z: number; at: number }[] = [];
  private readonly bags = new Map<number, Bag>();
  private readonly teams = new Map<number, Team>();
  private readonly gone = new Map<number, number>();
  private readonly nodeHp = new Map<number, number>();
  private readonly crates = new Map<string, CrateState>();
  private arrows: Arrow[] = [];
  private fuses: Fuse[] = [];
  private delta: MareDelta = {};
  private fx: { x: number; z: number; fx: MareFx }[] = [];

  constructor(
    private readonly config: SimConfig,
    private readonly out: MareOut,
    save: MareSave | null = null,
    private readonly random: () => number = Math.random,
  ) {
    const map = new MareMap(config.seed);
    this.space = { map, grid: new MareGrid() };
    map.addPlaces(this.space.grid);
    this.bases = new Bases(this.space);
    for (const n of map.nodes) this.nodes.set(n.id, n);
    for (const p of map.places) {
      for (const c of p.crates) this.crateDefs.set(c.id, c);
      for (const g of p.guards) this.posts.push({ ...g, at: 0 });
    }
    if (save) this.restore(save);
    for (const n of map.nodes) if (!this.gone.has(n.id)) this.plant(n);
  }

  // -------------------------------------------------------------------------
  // Save
  // -------------------------------------------------------------------------

  save(): MareSave {
    return {
      v: 1,
      now: this.now,
      nextId: this.nextId,
      hourAt: this.hourAt,
      players: [...this.players.values()].map((p) => ({
        pid: p.pid,
        userId: p.userId,
        name: p.name,
        body: p.body,
        yaw: p.yaw,
        bag: p.bag,
        wear: p.wear,
        held: p.held,
        learned: p.learned,
        queue: p.queue,
        stats: p.stats,
        regen: p.regen,
        dead: p.dead,
        team: p.team,
      })),
      frames: [...this.bases.bases.values()].map((b) => b.frame),
      pieces: [...this.bases.pieces.values()],
      deploys: [...this.bases.deploys.values()],
      bags: [...this.bags.values()],
      teams: [...this.teams.values()],
      gone: [...this.gone],
      crates: [...this.crates],
    };
  }

  private restore(s: MareSave): void {
    this.now = s.now;
    this.nextId = s.nextId;
    this.hourAt = s.hourAt;
    this.supplyAt = s.now + SUPPLY_MS;
    for (const f of s.frames) this.bases.addFrame(f);
    for (const p of s.pieces) this.bases.addPiece(p);
    for (const d of s.deploys) this.bases.addDeploy(d);
    for (const b of s.bags) this.bags.set(b.id, b);
    for (const t of s.teams) this.teams.set(t.id, t);
    for (const [id, at] of s.gone) this.gone.set(id, at);
    for (const [id, c] of s.crates)
      if (this.crateDefs.has(id)) this.crates.set(id, c);
    for (const p of s.players) this.addPlayer({ ...p, respawnAt: 0 });
  }

  /** Time that passed with nobody in: resources grow back and bases pay their upkeep. */
  skip(ms: number): void {
    this.now += ms;
    while (this.now >= this.hourAt) this.runHour();
    this.supplyAt = this.now + SUPPLY_MS;
    this.delta = {};
  }

  // -------------------------------------------------------------------------
  // Players in and out
  // -------------------------------------------------------------------------

  get online(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.online) n++;
    return n;
  }

  /** Nobody online and no body left lying around. */
  get idle(): boolean {
    return ![...this.players.values()].some((p) => this.present(p));
  }

  pidOf(userId: string): number | undefined {
    return this.byUser.get(userId)?.pid;
  }

  join(userId: string, name: string): Omit<MareSnapshot, 'info'> {
    let p = this.byUser.get(userId);
    if (!p) {
      p = this.addPlayer({
        pid: this.nextId++,
        userId,
        name,
        body: this.beach(),
        yaw: 0,
        bag: Array<null>(MARE_SLOTS).fill(null),
        wear: [null, null, null],
        held: 0,
        learned: [],
        queue: [],
        stats: NEW_STATS(),
        regen: 0,
        dead: false,
        team: 0,
        respawnAt: 0,
      });
      this.kit(p);
    }
    p.name = name;
    p.online = true;
    p.inputs = [];
    p.box = null;
    if (!p.dead) this.unstick(p);
    p.bench = this.benchNear(p);
    p.dirty.clear();
    this.playerChanged(p);
    return {
      seed: this.config.seed,
      pid: p.pid,
      now: this.now,
      clock: this.clock,
      body: { ...p.body },
      yaw: p.yaw,
      seq: p.seq,
      me: this.me(p),
      players: [...this.players.values()].map((q) => this.info(q)),
      frames: [...this.bases.bases.values()].map((b) => b.frame),
      pieces: [...this.bases.pieces.values()].map(pieceState),
      deploys: [...this.bases.deploys.values()].map(deployState),
      bags: [...this.bags.values()].map(bagState),
      gone: [...this.gone.keys()],
      empty: [...this.crates].filter(([, c]) => !c.slots).map(([id]) => id),
    };
  }

  leave(userId: string): void {
    const p = this.byUser.get(userId);
    if (!p?.online) return;
    p.online = false;
    p.box = null;
    p.inputs = [];
    p.leaveAt = this.now + LINGER_MS;
    this.playerChanged(p);
  }

  private addPlayer(saved: SavedPlayer & { respawnAt: number }): Player {
    const p: Player = {
      ...saved,
      pitch: 0,
      crouch: false,
      running: false,
      invite: 0,
      online: false,
      leaveAt: 0,
      box: null,
      bench: 0,
      seq: 0,
      inputs: [],
      budget: 0,
      nextAttack: 0,
      reloadUntil: 0,
      lastHitBy: '',
      trail: [],
      dirty: new Set(),
    };
    this.players.set(p.pid, p);
    this.byUser.set(p.userId, p);
    return p;
  }

  private kit(p: Player): void {
    giveItem(p.bag, 'shard', 1);
    giveItem(p.bag, 'torch', 1);
    giveItem(p.bag, 'coco', 1);
  }

  private beach(): MareBody {
    const { spawns } = this.space.map;
    const at = spawns[Math.floor(this.random() * spawns.length)];
    return this.bodyAt(at.x, at.z);
  }

  private bodyAt(x: number, z: number, y?: number): MareBody {
    const ground = this.space.map.height(x, z);
    return {
      x,
      y: Math.max(y ?? ground, ground),
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      ground: false,
      swim: false,
      stamina: 100,
    };
  }

  /** Something may have been built over the spot while the player was away. */
  private unstick(p: Player): void {
    const ground = this.space.map.height(p.body.x, p.body.z);
    if (p.body.y < ground) p.body.y = ground;
    p.body.ground = false;
  }

  private present(p: Player): boolean {
    return p.online || (!p.dead && this.now < p.leaveAt);
  }

  private info(p: Player): MarePlayerInfo {
    return { pid: p.pid, name: p.name, online: p.online, team: p.team };
  }

  private playerChanged(p: Player): void {
    (this.delta.players ??= []).push(this.info(p));
  }

  // -------------------------------------------------------------------------
  // Tick
  // -------------------------------------------------------------------------

  get clock(): number {
    // Worlds are born in the morning.
    return (this.now / 1000 + MARE_DAY * 0.34) % MARE_DAY;
  }

  input(pid: number, msg: MareInput): void {
    const p = this.players.get(pid);
    if (!p?.online) return;
    msg.m.forEach((cmd, i) => {
      const n = msg.s + i;
      if (n < p.seq) return;
      p.seq = n + 1;
      p.inputs.push(cmd);
    });
    // A client that floods commands only loses the excess.
    if (p.inputs.length > 40) p.inputs.splice(0, p.inputs.length - 40);
    p.pitch = msg.p;
  }

  tick(ms: number): void {
    const dt = ms / 1000;
    this.now += ms;
    this.tickNo++;
    for (const p of this.players.values()) this.movePlayer(p, dt);
    this.stepArrows(dt);
    this.stepCreatures(dt);
    for (const f of this.fuses.filter((x) => x.at <= this.now)) this.explode(f);
    this.fuses = this.fuses.filter((x) => x.at > this.now);
    if (this.now >= this.secondAt) {
      this.secondAt = this.now + 1000;
      this.second();
    }
    if (this.now >= this.hourAt) this.runHour();
    this.flush();
  }

  private movePlayer(p: Player, dt: number): void {
    if (!this.present(p)) return;
    // Real time buys steps; bursts after a hiccup are allowed, speeding is not.
    p.budget = Math.min(p.budget + (dt / MARE_STEP_DT) * 1.04, 24);
    if (p.dead) {
      p.inputs = [];
      return;
    }
    if (!p.online) {
      while (p.budget >= 1) {
        p.budget--;
        mareStep(
          p.body,
          { mx: 0, mz: 0, yaw: p.yaw, run: false, jump: false, crouch: false },
          this.space,
        );
      }
      return;
    }
    while (p.inputs.length && p.budget >= 1) {
      p.budget--;
      const [mx, mz, yaw, bits] = p.inputs.shift()!;
      p.yaw = yaw;
      p.crouch = (bits & MareBit.CROUCH) > 0;
      p.running = (bits & MareBit.RUN) > 0 && mz > 0.3;
      const impact = mareStep(
        p.body,
        {
          mx,
          mz,
          yaw,
          run: (bits & MareBit.RUN) > 0,
          jump: (bits & MareBit.JUMP) > 0,
          crouch: p.crouch,
        },
        this.space,
      );
      if (impact > 12) {
        p.stats.bleed += impact > 17 ? 2 : 0;
        this.hurt(p, (impact - 11) * 7, 'a queda', null);
        if (p.dead) return;
      }
    }
    p.trail.push({ t: this.now, x: p.body.x, y: p.body.y, z: p.body.z });
    while (p.trail[0].t < this.now - 600) p.trail.shift();
  }

  private flush(): void {
    if (Object.keys(this.delta).length) {
      this.out.send(null, 'mare:world', this.delta);
      this.delta = {};
    }
    const frame = this.tickNo % (MARE_TICK_RATE / MARE_FRAME_RATE) === 0;
    for (const p of this.players.values()) {
      if (!p.online) continue;
      const near = this.fx
        .filter((f) => Math.hypot(f.x - p.body.x, f.z - p.body.z) < MARE_VIEW)
        .map((f) => f.fx);
      if (near.length) this.out.send(p.pid, 'mare:fx', near);
      if (p.dirty.size) {
        const all = this.me(p);
        const part: Partial<MareMe> = {};
        for (const key of p.dirty) Object.assign(part, { [key]: all[key] });
        p.dirty.clear();
        this.out.send(p.pid, 'mare:me', part);
      }
      if (frame)
        this.out.send(p.pid, 'mare:frame', {
          t: Math.round(this.now),
          s: p.seq - p.inputs.length,
          b: marePackBody(p.body),
          e: this.entitiesFor(p),
        });
    }
    this.fx = [];
  }

  private entitiesFor(me: Player): MareEntity[] {
    const list: MareEntity[] = [];
    for (const p of this.players.values()) {
      if (p === me || p.dead || !this.present(p)) continue;
      const { x, y, z } = p.body;
      if (Math.hypot(x - me.body.x, z - me.body.z) > MARE_VIEW) continue;
      const flags =
        (p.running ? MareFlag.RUN : 0) |
        (p.crouch ? MareFlag.CROUCH : 0) |
        (p.body.swim ? MareFlag.SWIM : 0) |
        (p.body.ground ? 0 : MareFlag.AIR) |
        (p.online ? 0 : MareFlag.SLEEP);
      list.push([
        0,
        p.pid,
        cm(x),
        cm(y),
        cm(z),
        cm(p.yaw),
        cm(p.pitch),
        flags,
        Math.ceil(p.stats.hp),
        p.bag[p.held]?.i ?? '',
        p.wear[1]?.i ?? '',
        p.wear[0]?.i ?? '',
      ]);
    }
    for (const c of this.creatures.values()) {
      if (Math.hypot(c.x - me.body.x, c.z - me.body.z) > MARE_VIEW * 0.7)
        continue;
      list.push([
        1,
        c.id,
        cm(c.x),
        cm(c.y),
        cm(c.z),
        cm(c.yaw),
        MARE_CREATURE_KINDS.indexOf(c.kind),
        c.state,
        Math.ceil((c.hp / MARE_CREATURES[c.kind].hp) * 100),
      ]);
    }
    return list;
  }

  private me(p: Player): MareMe {
    const team = this.teams.get(p.team);
    const invited = this.teams.get(p.invite);
    return {
      bag: p.bag,
      wear: { head: p.wear[0], body: p.wear[1], back: p.wear[2] },
      held: p.held,
      learned: p.learned,
      queue: p.queue,
      box: this.boxView(p),
      bench: p.bench,
      stats: {
        hp: Math.ceil(p.stats.hp),
        food: Math.ceil(p.stats.food),
        water: Math.ceil(p.stats.water),
        temp: Math.round(p.stats.temp),
        bleed: Math.ceil(p.stats.bleed),
        poison: Math.ceil(p.stats.poison),
        rad: Math.ceil(p.stats.rad),
      },
      dead: p.dead,
      beds: [...this.bases.deploys.values()]
        .filter((d) => d.k === 'bed' && d.o === p.pid)
        .map((d) => ({
          id: d.id,
          x: Math.round(d.x),
          z: Math.round(d.z),
          readyIn: Math.max(0, Math.ceil((d.readyAt - this.now) / 1000)),
        })),
      team: team
        ? { id: team.id, members: team.members, leader: team.leader }
        : null,
      invite: invited
        ? {
            team: invited.id,
            from: this.players.get(invited.leader)?.name ?? '',
          }
        : null,
      owner: this.territory(p, p.body.x, p.body.z),
    };
  }

  // -------------------------------------------------------------------------
  // Once per second
  // -------------------------------------------------------------------------

  private second(): void {
    for (const p of this.players.values())
      if (this.present(p) && !p.dead) this.live(p);
    this.burn();
    for (const d of this.bases.deploys.values()) {
      if (d.k === 'rain') d.water = Math.min(PLANT_MAX, (d.water ?? 0) + 4);
      if (d.k === 'planter' && d.crop) this.growPlant(d);
    }
    for (const [id, at] of this.gone)
      if (at <= this.now) {
        const n = this.nodes.get(id)!;
        // Nothing grows through a base or a person.
        if (this.crowded(n)) continue;
        this.gone.delete(id);
        this.nodeHp.delete(id);
        this.plant(n);
        (this.delta.back ??= []).push(id);
      }
    for (const [id, c] of this.crates)
      if (c.refillAt && c.refillAt <= this.now) {
        this.crates.delete(id);
        this.closeBox('crate', id);
        (this.delta.refill ??= []).push(id);
      }
    for (const b of this.bags.values())
      if (b.goneAt <= this.now) this.removeBag(b.id);
    if (this.online > 0) {
      this.populate();
      if (this.now >= this.supplyAt) this.supply();
    }
  }

  private live(p: Player): void {
    const s = p.stats;
    const before = JSON.stringify(this.rounded(s));
    s.food = Math.max(0, s.food - (p.running ? 0.05 : 0.032));
    s.water = Math.max(
      0,
      s.water - (p.running ? 0.08 : 0.045) * (s.temp > 36 ? 2.5 : 1),
    );
    s.temp += (this.feltTemperature(p) - s.temp) * 0.12;

    const place = this.space.map.placeAt(p.body.x, p.body.z);
    if (place?.radiation) {
      const seal =
        1 -
        Math.max(...p.wear.map((w) => (w ? (MARE_ITEMS[w.i].seal ?? 0) : 0)));
      s.rad = Math.min(100, s.rad + place.radiation * seal);
    } else s.rad = Math.max(0, s.rad - 0.4);

    let loss = 0;
    let cause = '';
    const wound = (amount: number, by: string) => {
      if (amount <= 0) return;
      loss += amount;
      cause ||= by;
    };
    wound(
      s.bleed > 0 ? 0.35 * Math.min(6, Math.ceil(s.bleed)) : 0,
      'o sangramento',
    );
    wound(s.poison > 0 ? 0.4 : 0, 'o veneno');
    wound(s.rad > 25 ? s.rad / 60 : 0, 'a contaminação');
    wound(s.temp < 4 ? (4 - s.temp) * 0.15 : 0, 'o frio');
    wound(s.temp > 42 ? (s.temp - 42) * 0.15 : 0, 'o calor');
    wound(s.food <= 0 ? 0.35 : 0, 'a fome');
    wound(s.water <= 0 ? 0.6 : 0, 'a sede');
    s.bleed = Math.max(0, s.bleed - 0.12);
    s.poison = Math.max(0, s.poison - 0.5);
    if (p.regen > 0) {
      const heal = Math.min(2, p.regen);
      p.regen -= heal;
      s.hp = Math.min(100, s.hp + heal);
    } else if (!loss && s.food > 30 && s.water > 30)
      s.hp = Math.min(100, s.hp + 0.2);
    if (JSON.stringify(this.rounded(s)) !== before) p.dirty.add('stats');
    if (loss) {
      s.hp -= loss;
      p.dirty.add('stats');
      if (s.hp <= 0) return this.die(p, cause);
    }

    this.craftStep(p);
    const bench = this.benchNear(p);
    if (bench !== p.bench) {
      p.bench = bench;
      p.dirty.add('bench');
    }
    p.dirty.add('owner');
    if (p.box && !this.boxReachable(p, p.box)) this.setBox(p, null);
  }

  private rounded(s: MareStats): number[] {
    return Object.values(s).map((v) => Math.ceil(v as number));
  }

  private feltTemperature(p: Player): number {
    const { map } = this.space;
    const { x, z } = p.body;
    const sun = mareSunlight(this.clock);
    const biome = map.biome(x, z);
    let t = 12 + sun * 13;
    if (biome === 'sertao') t += sun > 0.5 ? 13 : -4;
    if (biome === 'serra') t -= 13;
    if (p.body.swim) t -= 9;
    if (t < 20) {
      let warmth = p.bag[p.held]?.i === 'torch' ? 4 : 0;
      for (const w of p.wear) warmth += w ? (MARE_ITEMS[w.i].warmth ?? 0) : 0;
      for (const d of this.bases.deploys.values())
        if (d.on && d.k !== 'gate' && Math.hypot(d.x - x, d.z - z) < 5) {
          warmth += 16;
          break;
        }
      t = Math.min(22, t + warmth);
    }
    return t;
  }

  private craftStep(p: Player): void {
    const job = p.queue[0];
    if (!job) return;
    p.dirty.add('queue');
    job.left -= 1;
    if (job.left > 0) return;
    const n = MARE_ITEMS[job.item].recipe!.yields ?? 1;
    this.give(p, job.item, n);
    job.n--;
    job.left = job.total;
    if (job.n <= 0) p.queue.shift();
  }

  private burn(): void {
    for (const d of this.bases.deploys.values()) {
      if (!d.on || (d.k !== 'campfire' && d.k !== 'furnace')) continue;
      // Every fire works on its own second, so they do not all send at once.
      const beat = Math.floor(this.now / 1000) + d.id;
      if (beat % 2) continue;
      if (!takeItem(d.slots, 'wood', 1)) {
        d.on = 0;
        this.deployChanged(d);
        this.boxChanged('deploy', d.id);
        continue;
      }
      if (this.random() < 0.7) giveItem(d.slots, 'coal', 1);
      if (d.k === 'furnace') {
        const n = Math.min(
          8 * this.config.rate,
          countItem(d.slots, 'iron_ore'),
        );
        if (n && takeItem(d.slots, 'iron_ore', n)) {
          const left = giveItem(d.slots, 'metal', n);
          if (left) giveItem(d.slots, 'iron_ore', left);
        }
      } else if (beat % 6 === 0 && takeItem(d.slots, 'raw_meat', 1)) {
        if (giveItem(d.slots, 'meat', 1)) giveItem(d.slots, 'raw_meat', 1);
      }
      this.boxChanged('deploy', d.id);
    }
  }

  private growPlant(d: Deploy): void {
    const crop = MARE_ITEMS[d.crop!].crop!;
    const water = d.water ?? 0;
    const before = Math.floor((d.grow ?? 0) * 20);
    // Best between 4000 and 7000 ml: dry plants stall and soaked ones slow down.
    const pace = water <= 0 ? 0 : water < 4000 ? 0.6 : water <= 7000 ? 1 : 0.5;
    d.grow = Math.min(
      1,
      (d.grow ?? 0) + (pace * this.config.rate) / (crop.minutes * 60),
    );
    d.water = Math.max(0, water - 3);
    if (
      Math.floor(d.grow * 20) !== before ||
      Math.floor(d.water / 500) !== Math.floor(water / 500)
    )
      this.deployChanged(d);
  }

  private crowded(n: MareNode): boolean {
    const box = mareNodeBox(n);
    const r = (box?.r ?? 0.4) + 1;
    for (const b of this.space.grid.near(n.x, n.z))
      if (
        b.id[0] !== 'n' &&
        Math.hypot(b.x - n.x, b.z - n.z) < r + Math.max(b.hx, b.hz)
      )
        return true;
    for (const p of this.players.values())
      if (Math.hypot(p.body.x - n.x, p.body.z - n.z) < r + 0.5) return true;
    return false;
  }

  private plant(n: MareNode): void {
    const box = mareNodeBox(n);
    if (box) this.space.grid.add(box);
  }

  private runHour(): void {
    this.hourAt += HOUR;
    const { dead, worn } = this.bases.hour();
    for (const id of dead) this.destroyPiece(id);
    for (const p of worn) this.pieceChanged(p);
    for (const d of this.bases.deploys.values())
      if (d.k === 'cabinet') this.boxChanged('deploy', d.id);
  }

  // -------------------------------------------------------------------------
  // Creatures and events
  // -------------------------------------------------------------------------

  private populate(): void {
    const people = [...this.players.values()]
      .filter((p) => this.present(p))
      .map((p) => p.body);
    // The first pass fills the island; later ones replace one animal every few seconds.
    if (this.now >= this.herdAt) {
      const first = this.herdAt === 0;
      this.herdAt = this.now + 8000;
      for (let i = 0; i < (first ? 80 : 1); i++) {
        const kind = missingKind(this.creatures.values());
        const at = kind && wildSpot(kind, this.space.map, this.random, people);
        if (kind && at) this.addCreature(kind, at, null);
      }
    }
    this.posts.forEach((post, i) => {
      if (
        post.at > this.now ||
        people.some(
          (p) => post.at > 0 && Math.hypot(p.x - post.x, p.z - post.z) < 25,
        )
      )
        return;
      post.at = Infinity;
      this.addCreature('sentinela', post, i);
    });
  }

  private addCreature(
    kind: MareCreatureKind,
    at: { x: number; z: number },
    post: number | null,
  ): void {
    const c = newCreature(this.nextId++, kind, at, this.space.map, post);
    this.creatures.set(c.id, c);
  }

  private stepCreatures(dt: number): void {
    const prey: Prey[] = [];
    for (const p of this.players.values())
      if (
        !p.dead &&
        this.present(p) &&
        !this.space.map.placeAt(p.body.x, p.body.z, 4)?.safe
      )
        prey.push({
          pid: p.pid,
          x: p.body.x,
          y: p.body.y,
          z: p.body.z,
          crouch: p.crouch,
        });
    const host: CreatureHost = {
      space: this.space,
      now: this.now,
      clock: this.clock,
      random: this.random,
      prey,
      bite: (c, pid, damage) => {
        const p = this.players.get(pid);
        if (!p) return;
        if (this.random() < 0.35) p.stats.bleed += 2;
        this.hurt(p, damage, MARE_CREATURES[c.kind].name, c);
      },
      shoot: (c, target, hit) => {
        const p = this.players.get(target.pid);
        const miss = () => (hit ? 0 : (this.random() - 0.5) * 2.4);
        this.effect(c.x, c.z, {
          k: 'shot',
          from: [cm(c.x), cm(c.y + 1.45), cm(c.z)],
          to: [
            cm(target.x + miss()),
            cm(target.y + 1.1 + miss() / 2),
            cm(target.z + miss()),
          ],
          gun: 'sentinela',
          pid: 0,
        });
        if (p && hit)
          this.hurt(p, MARE_CREATURES.sentinela.damage, 'uma sentinela', c);
      },
    };
    for (const c of this.creatures.values()) stepCreature(host, c, dt);
  }

  private wound(c: Creature, by: Player, damage: number): boolean {
    c.hp -= damage;
    const def = MARE_CREATURES[c.kind];
    if (def.damage) c.target = by.pid;
    else c.scaredUntil = this.now + 6000;
    if (c.hp > 0) return false;
    this.creatures.delete(c.id);
    if (c.post !== null) this.posts[c.post].at = this.now + GUARD_MS;
    const slots: MareSlots = Array<null>(6).fill(null);
    for (const [item, n] of Object.entries(def.gives))
      giveItem(slots, item, item === 'lumen' ? n : n * this.config.rate);
    this.addBag('drop', def.name, c, slots, DROP_MS);
    return true;
  }

  private supply(): void {
    this.supplyAt = this.now + SUPPLY_MS;
    const at = wildSpot('veado', this.space.map, this.random, []);
    if (!at) return;
    const slots = this.roll(3).concat(Array<null>(4).fill(null));
    this.addBag(
      'supply',
      'Balão de suprimentos',
      { ...at, y: this.space.map.height(at.x, at.z) },
      slots,
      SUPPLY_MS,
    );
    this.out.send(null, 'mare:chat', {
      from: 'Rádio',
      to: 'system',
      text: 'Um balão de suprimentos caiu na ilha! Veja a marca no mapa.',
    });
  }

  private roll(tier: 1 | 2 | 3): MareSlots {
    const loot = MARE_LOOT[tier];
    const slots: MareSlots = Array<null>(12).fill(null);
    const between = (a: number, b: number) =>
      a + Math.floor(this.random() * (b - a + 1));
    giveItem(slots, 'lumen', between(...loot.lumen));
    const total = loot.table.reduce((sum, e) => sum + e[3], 0);
    for (let i = 0; i < loot.rolls; i++) {
      let r = this.random() * total;
      const [item, lo, hi] =
        loot.table.find((e) => (r -= e[3]) < 0) ?? loot.table[0];
      const n = between(lo, hi);
      giveItem(
        slots,
        item,
        MARE_ITEMS[item].cat === 'recurso' ? n * this.config.rate : n,
      );
    }
    return slots;
  }

  // -------------------------------------------------------------------------
  // Damage
  // -------------------------------------------------------------------------

  private hurt(
    p: Player,
    damage: number,
    by: string,
    from: { x: number; z: number } | null,
  ): boolean {
    if (p.dead || damage <= 0) return false;
    p.stats.hp -= damage;
    p.lastHitBy = by;
    p.dirty.add('stats');
    this.out.send(p.pid, 'mare:fx', [
      {
        k: 'hurt',
        from: from
          ? cm(Math.atan2(-(from.x - p.body.x), -(from.z - p.body.z)))
          : null,
      },
    ]);
    if (p.stats.hp > 0) return false;
    this.die(p, by);
    return true;
  }

  private die(p: Player, by: string): void {
    p.dead = true;
    p.stats.hp = 0;
    p.respawnAt = this.now + RESPAWN_MS;
    const slots = [...p.bag, ...p.wear].filter((s): s is MareStack => !!s);
    // Materials of unfinished crafts drop too: nothing vanishes.
    const extra: MareSlots = Array<null>(16).fill(null);
    for (const job of p.queue)
      for (const [item, n] of Object.entries(MARE_ITEMS[job.item].recipe!.cost))
        giveItem(extra, item, n * job.n);
    slots.push(...extra.filter((s): s is MareStack => !!s));
    p.queue = [];
    p.bag = Array<null>(MARE_SLOTS).fill(null);
    p.wear = [null, null, null];
    p.regen = 0;
    this.setBox(p, null);
    if (slots.length) this.addBag('body', p.name, p.body, slots, BODY_MS);
    for (const k of ['bag', 'wear', 'queue', 'dead', 'stats', 'beds'] as const)
      p.dirty.add(k);
    this.out.send(p.pid, 'mare:dead', { by, seconds: RESPAWN_MS / 1000 });
  }

  /** Player against player: PvE worlds, teammates, sleepers in safe places are off limits. */
  private canHurt(a: Player, b: Player): boolean {
    if (a === b || !this.config.pvp) return false;
    if (a.team && a.team === b.team) return false;
    const { map } = this.space;
    return (
      !map.placeAt(a.body.x, a.body.z, 4)?.safe &&
      !map.placeAt(b.body.x, b.body.z, 4)?.safe
    );
  }

  private strike(
    by: Player,
    target: Player,
    damage: number,
    region: 'head' | 'body' | 'legs',
    bleed: number,
  ): boolean {
    const armor = (i: number) => {
      const w = target.wear[i];
      return w ? (MARE_ITEMS[w.i].armor ?? 0) : 0;
    };
    const factor =
      region === 'head'
        ? 2 * (1 - armor(0))
        : region === 'body'
          ? 1 - armor(1)
          : 0.7 * (1 - armor(1) / 2);
    target.stats.bleed = Math.min(12, target.stats.bleed + bleed);
    return this.hurt(target, damage * factor, by.name, by.body);
  }

  private structureHit(id: string, damage: number, by: Player): void {
    const n = Number(id.slice(1));
    const own =
      this.config.pvp || this.territory(by, by.body.x, by.body.z) !== 'other';
    if (!own || damage <= 0) return;
    if (id[0] === 'x') {
      const d = this.bases.deploys.get(n);
      if (d) this.damageDeploy(d, damage);
      return;
    }
    const p = this.bases.pieces.get(n);
    if (!p) return;
    if (id[0] === 'd') {
      // Only wooden doors give in to blades.
      if (p.door?.[0] === 0) this.damageDoor(p, damage);
    } else if (p.tier === 0) this.damagePiece(p, damage);
  }

  private damageDoor(p: Piece, damage: number): void {
    if (!p.door) return;
    p.door[1] -= damage;
    if (p.door[1] <= 0) p.door = undefined;
    this.bases.refreshDoor(p);
    this.pieceChanged(p);
  }

  private damagePiece(p: Piece, damage: number): void {
    p.hp -= damage;
    if (p.hp <= 0) this.destroyPiece(p.id);
    else this.pieceChanged(p);
  }

  private damageDeploy(d: Deploy, damage: number): void {
    d.hp -= damage;
    if (d.hp <= 0) this.destroyDeploy(d);
    else this.deployChanged(d);
  }

  private destroyPiece(id: number): void {
    const target = this.bases.pieces.get(id);
    if (!target) return;
    const at = this.bases.pieceAt(target);
    for (const p of this.bases.removePiece(id))
      (this.delta.unpieces ??= []).push(p.id);
    for (const d of this.bases.floating(at.x, at.z)) this.destroyDeploy(d);
  }

  private destroyDeploy(d: Deploy): void {
    if (!this.bases.deploys.has(d.id)) return;
    this.bases.removeDeploy(d.id);
    this.closeBox('deploy', d.id);
    (this.delta.undeploys ??= []).push(d.id);
    if (d.slots.some(Boolean))
      this.addBag(
        'drop',
        MARE_ITEMS[MARE_DEPLOYS[d.k].item].name,
        d,
        d.slots,
        DROP_MS,
      );
    if (d.k === 'bed') this.players.get(d.o)?.dirty.add('beds');
  }

  private explode(f: Fuse): void {
    const { damage, radius } = MARE_ITEMS[f.item].explosive!;
    const by = this.players.get(f.pid);
    this.effect(f.x, f.z, { k: 'boom', x: cm(f.x), y: cm(f.y), z: cm(f.z) });
    const reach = (x: number, y: number, z: number) =>
      Math.hypot(x - f.x, y - f.y, z - f.z);
    for (const p of this.players.values()) {
      if (
        p.dead ||
        !this.present(p) ||
        (p.pid !== f.pid && (!by || !this.canHurt(by, p)))
      )
        continue;
      const d = reach(p.body.x, p.body.y + 0.9, p.body.z);
      if (d < radius * 1.6)
        this.hurt(p, 130 * (1 - d / (radius * 1.6)), 'uma explosão', f);
    }
    for (const c of [...this.creatures.values()])
      if (by && reach(c.x, c.y, c.z) < radius * 1.5) this.wound(c, by, 150);
    if (by && !this.config.pvp && this.territory(by, f.x, f.z) !== 'mine')
      return;
    // The closest piece takes the full blast and its neighbours a share.
    const hits: { d: number; apply: (share: number) => void }[] = [];
    const seen = new Set<string>();
    for (const [ox, oz] of [
      [0, 0],
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ])
      for (const b of this.space.grid.near(f.x + ox, f.z + oz)) {
        if (seen.has(b.id) || !'sdx'.includes(b.id[0])) continue;
        const d = this.boxDistance(b, f);
        if (d > radius) continue;
        seen.add(b.id);
        const id = Number(b.id.slice(1));
        hits.push({
          d,
          apply: (share) => {
            const piece = this.bases.pieces.get(id);
            if (b.id[0] === 'x') {
              const dep = this.bases.deploys.get(id);
              if (dep) this.damageDeploy(dep, damage * share);
            } else if (piece && b.id[0] === 'd')
              this.damageDoor(piece, damage * share);
            else if (piece) this.damagePiece(piece, damage * share);
          },
        });
      }
    hits
      .sort((a, b) => a.d - b.d)
      .forEach((h, i) => h.apply(i === 0 ? 1 : 0.3 * (1 - h.d / radius)));
  }

  private boxDistance(
    b: MareBox,
    f: { x: number; y: number; z: number },
  ): number {
    const dx = f.x - b.x;
    const dz = f.z - b.z;
    const lx = Math.max(0, Math.abs(dx * b.c - dz * b.s) - b.hx);
    const lz = Math.max(0, Math.abs(dx * b.s + dz * b.c) - b.hz);
    const ly = Math.max(0, b.y0 - f.y, f.y - b.y1);
    return Math.hypot(lx, ly, lz);
  }

  // -------------------------------------------------------------------------
  // Attacks
  // -------------------------------------------------------------------------

  private eye(p: Player) {
    return {
      x: p.body.x,
      y: p.body.y + (p.crouch ? MARE_EYE_CROUCH : MARE_EYE),
      z: p.body.z,
    };
  }

  /** Where something was when the shooter saw it. */
  private rewound(
    trail: Player['trail'],
    at: number,
    fallback: { x: number; y: number; z: number },
  ) {
    for (let i = trail.length - 1; i >= 0; i--)
      if (trail[i].t <= at) return trail[i];
    return trail[0] ?? fallback;
  }

  private attack(p: Player, yaw: number, pitch: number, seenAt: number): void {
    if (this.now < p.nextAttack - 60 || this.now < p.reloadUntil) return;
    const held = p.bag[p.held];
    const def = held ? MARE_ITEMS[held.i] : undefined;
    p.yaw = yaw;
    p.pitch = pitch;
    if (held && def?.explosive) return this.lightFuse(p, held, yaw, pitch);
    if (held && def?.gun) return this.shoot(p, held, yaw, pitch, seenAt);
    const melee = def?.melee ?? { damage: 6, range: 1.9, cooldown: 0.6 };
    p.nextAttack = this.now + melee.cooldown * 1000;
    this.effect(p.body.x, p.body.z, { k: 'swing', pid: p.pid });
    const o = this.eye(p);
    const dir = mareDirection(yaw, pitch);
    const wall = mareRaycast(this.space, o, dir, melee.range + 0.4);
    const target = this.aim(
      p,
      o,
      dir,
      melee.range,
      wall?.dist ?? Infinity,
      seenAt,
      0.22,
    );
    if (target) {
      if (held) this.wear(p, held, 1);
      return this.land(p, target, melee.damage, melee.bleed ?? 0, o, dir);
    }
    if (!wall) return;
    const at = {
      x: o.x + dir.x * wall.dist,
      y: o.y + dir.y * wall.dist,
      z: o.z + dir.z * wall.dist,
    };
    if (wall.id[0] === 'n') {
      if (held) this.wear(p, held, 1);
      return this.harvest(
        p,
        Number(wall.id.slice(1)),
        melee.wood ?? 2,
        melee.rock ?? 2,
        at,
      );
    }
    this.effect(at.x, at.z, {
      k: 'hit',
      x: cm(at.x),
      y: cm(at.y),
      z: cm(at.z),
      flesh: false,
    });
    if ('sdx'.includes(wall.id[0]) && melee.structure) {
      if (held) this.wear(p, held, 1);
      this.structureHit(wall.id, melee.structure, p);
    }
  }

  private aim(
    p: Player,
    o: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    range: number,
    wall: number,
    seenAt: number,
    girth: number,
  ) {
    const at = clamp(seenAt, this.now - REWIND_MS, this.now);
    let best: {
      dist: number;
      player?: Player;
      creature?: Creature;
      base: number;
      h: number;
    } | null = null;
    const test = (
      pos: { x: number; y: number; z: number },
      r: number,
      h: number,
      who: { player?: Player; creature?: Creature },
    ) => {
      const dist = mareRayBox(
        {
          id: '',
          x: pos.x,
          z: pos.z,
          y0: pos.y,
          y1: pos.y + h,
          hx: r + girth,
          hz: r + girth,
          c: 1,
          s: 0,
        },
        o.x,
        o.y,
        o.z,
        dir.x,
        dir.y,
        dir.z,
      );
      if (
        dist >= 0 &&
        dist <= range &&
        dist < wall &&
        (!best || dist < best.dist)
      )
        best = { dist, ...who, base: pos.y, h };
    };
    for (const q of this.players.values())
      if (q !== p && !q.dead && this.present(q))
        test(
          this.rewound(q.trail, at, q.body),
          MARE_BODY_R,
          q.crouch ? 1.25 : MARE_BODY_H,
          { player: q },
        );
    for (const c of this.creatures.values())
      test(
        this.rewound(c.trail, at, c),
        MARE_CREATURES[c.kind].r,
        MARE_CREATURES[c.kind].h,
        { creature: c },
      );
    return best as {
      dist: number;
      player?: Player;
      creature?: Creature;
      base: number;
      h: number;
    } | null;
  }

  private land(
    p: Player,
    t: {
      dist: number;
      player?: Player;
      creature?: Creature;
      base: number;
      h: number;
    },
    damage: number,
    bleed: number,
    o: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
  ): void {
    const at = {
      x: o.x + dir.x * t.dist,
      y: o.y + dir.y * t.dist,
      z: o.z + dir.z * t.dist,
    };
    const rel = (at.y - t.base) / t.h;
    const region = rel > 0.82 ? 'head' : rel < 0.42 ? 'legs' : 'body';
    let kill = false;
    if (t.player) {
      if (!this.canHurt(p, t.player)) return;
      kill = this.strike(p, t.player, damage, region, bleed);
    } else if (t.creature)
      kill = this.wound(t.creature, p, damage * (region === 'head' ? 1.6 : 1));
    this.effect(at.x, at.z, {
      k: 'hit',
      x: cm(at.x),
      y: cm(at.y),
      z: cm(at.z),
      flesh: t.creature?.kind !== 'sentinela',
    });
    this.out.send(p.pid, 'mare:fx', [
      { k: 'mark', head: region === 'head', kill },
    ]);
  }

  private shoot(
    p: Player,
    held: MareStack,
    yaw: number,
    pitch: number,
    seenAt: number,
  ): void {
    const gun = MARE_ITEMS[held.i].gun!;
    if (gun.magazine) {
      if (!held.a) return this.reload(p);
      held.a--;
    } else if (!takeItem(p.bag, gun.ammo, 1)) fail('Sem flechas');
    p.nextAttack = this.now + gun.cooldown * 1000;
    p.dirty.add('bag');
    const o = this.eye(p);
    this.wear(p, held, 1);
    if (gun.projectile) {
      const d = mareDirection(yaw, pitch + 0.012);
      const v = gun.projectile;
      this.arrows.push({
        ...o,
        vx: d.x * v,
        vy: d.y * v,
        vz: d.z * v,
        pid: p.pid,
        damage: gun.damage,
        until: this.now + 3000,
      });
      return this.effect(o.x, o.z, {
        k: 'arrow',
        from: [cm(o.x), cm(o.y), cm(o.z)],
        v: [cm(d.x * v), cm(d.y * v), cm(d.z * v)],
        pid: p.pid,
      });
    }
    const spread = gun.spread * (p.running ? 2.2 : p.crouch ? 0.6 : 1);
    for (let i = 0; i < (gun.pellets ?? 1); i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * spread;
      const dir = mareDirection(yaw + Math.cos(a) * r, pitch + Math.sin(a) * r);
      const wall = mareRaycast(this.space, o, dir, gun.range);
      const target = this.aim(
        p,
        o,
        dir,
        gun.range,
        wall?.dist ?? Infinity,
        seenAt,
        0,
      );
      const dist = target?.dist ?? wall?.dist ?? gun.range;
      if (i < 4)
        this.effect(o.x, o.z, {
          k: 'shot',
          from: [cm(o.x), cm(o.y), cm(o.z)],
          to: [
            cm(o.x + dir.x * dist),
            cm(o.y + dir.y * dist),
            cm(o.z + dir.z * dist),
          ],
          gun: held.i,
          pid: p.pid,
        });
      if (target)
        this.land(
          p,
          target,
          gun.damage * (1 - 0.5 * (dist / gun.range)),
          0.5,
          o,
          dir,
        );
      else if (wall && 'sdx'.includes(wall.id[0]))
        this.structureHit(wall.id, 2, p);
    }
  }

  private stepArrows(dt: number): void {
    this.arrows = this.arrows.filter((a) => {
      const p = this.players.get(a.pid);
      const len = Math.hypot(a.vx, a.vy, a.vz);
      const dir = { x: a.vx / len, y: a.vy / len, z: a.vz / len };
      const step = len * dt;
      const o = { x: a.x, y: a.y, z: a.z };
      const wall = mareRaycast(this.space, o, dir, step);
      const target = p
        ? this.aim(p, o, dir, step, wall?.dist ?? Infinity, this.now, 0.08)
        : null;
      if (p && target) {
        this.land(p, target, a.damage, 2, o, dir);
        return false;
      }
      if (wall) {
        if (p) this.structureHit(wall.id, 1, p);
        return false;
      }
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.z += a.vz * dt;
      a.vy -= 9.8 * dt;
      return this.now < a.until;
    });
  }

  private lightFuse(
    p: Player,
    held: MareStack,
    yaw: number,
    pitch: number,
  ): void {
    const { map } = this.space;
    if (map.placeAt(p.body.x, p.body.z, 6)?.safe) fail('Aqui não: área segura');
    const o = this.eye(p);
    const dir = mareDirection(yaw, pitch);
    const wall = mareRaycast(this.space, o, dir, 2.6);
    const dist = Math.max(0, (wall?.dist ?? 1.6) - 0.3);
    const at = {
      x: o.x + dir.x * dist,
      y: o.y + dir.y * dist,
      z: o.z + dir.z * dist,
    };
    if (!wall) at.y = mareGround(this.space, at.x, at.z, p.body.y) + 0.2;
    p.nextAttack = this.now + 1000;
    const { i: item } = held;
    if (--held.n <= 0) p.bag[p.held] = null;
    p.dirty.add('bag');
    const { fuse } = MARE_ITEMS[item].explosive!;
    this.fuses.push({ ...at, at: this.now + fuse * 1000, item, pid: p.pid });
    this.effect(at.x, at.z, {
      k: 'fuse',
      x: cm(at.x),
      y: cm(at.y),
      z: cm(at.z),
      s: fuse,
      item,
    });
  }

  private reload(p: Player): void {
    const held = p.bag[p.held];
    const gun = held && MARE_ITEMS[held.i].gun;
    if (!held || !gun?.magazine || this.now < p.reloadUntil) return;
    const n = Math.min(
      gun.magazine - (held.a ?? 0),
      countItem(p.bag, gun.ammo),
    );
    if (n <= 0) return fail(held.a ? 'Já está carregada' : 'Sem munição');
    takeItem(p.bag, gun.ammo, n);
    held.a = (held.a ?? 0) + n;
    p.reloadUntil = this.now + gun.reload * 1000;
    p.dirty.add('bag');
  }

  private wear(p: Player, held: MareStack, n: number): void {
    if (held.d === undefined) return;
    held.d -= n;
    if (held.d <= 0) {
      const i = p.bag.indexOf(held);
      if (i >= 0) p.bag[i] = null;
    }
    p.dirty.add('bag');
  }

  private harvest(
    p: Player,
    id: number,
    wood: number,
    rock: number,
    at: { x: number; y: number; z: number },
  ): void {
    const n = this.nodes.get(id);
    if (!n || this.gone.has(id)) return;
    const info = MARE_NODES[n.kind];
    const left = this.nodeHp.get(id) ?? 100;
    const power = Math.min(left, info.tool === 'wood' ? wood : rock);
    this.effect(at.x, at.z, {
      k: 'chop',
      node: id,
      x: cm(at.x),
      y: cm(at.y),
      z: cm(at.z),
    });
    for (const [item, total] of Object.entries(info.gives))
      this.gain(p, item, Math.round((total * power * this.config.rate) / 100));
    if (left - power > 0.5) {
      this.nodeHp.set(id, left - power);
      return;
    }
    for (const [item, total] of Object.entries(info.bonus))
      this.gain(p, item, total);
    this.fell(n, p.yaw);
  }

  private fell(n: MareNode, yaw: number): void {
    this.gone.set(n.id, this.now + NODE_MS);
    this.nodeHp.delete(n.id);
    this.space.grid.remove(`n${n.id}`);
    (this.delta.gone ??= []).push(n.id);
    this.effect(n.x, n.z, { k: 'fall', node: n.id, yaw: cm(yaw) });
  }

  // -------------------------------------------------------------------------
  // Items
  // -------------------------------------------------------------------------

  /** Into the backpack; whatever does not fit falls at the player's feet. */
  private give(p: Player, item: string, n: number): void {
    const left = giveItem(p.bag, item, n);
    p.dirty.add('bag');
    if (left) {
      const slots: MareSlots = Array<null>(8).fill(null);
      giveItem(slots, item, left);
      this.addBag('drop', '', p.body, slots, DROP_MS);
    }
  }

  private gain(p: Player, item: string, n: number): void {
    if (n <= 0) return;
    this.give(p, item, n);
    this.out.send(p.pid, 'mare:fx', [{ k: 'gain', item, n }]);
  }

  private addBag(
    kind: Bag['kind'],
    name: string,
    at: { x: number; y: number; z: number },
    slots: MareSlots,
    ttl: number,
  ): void {
    // Drops at the same spot share one bag, so spamming "drop" cannot fill the map.
    if (kind === 'drop')
      for (const b of this.bags.values()) {
        if (
          b.kind !== 'drop' ||
          Math.hypot(b.x - at.x, b.z - at.z) > 1.5 ||
          Math.abs(b.y - at.y) > 1.5 ||
          b.slots.length > 48
        )
          continue;
        b.slots.push(...slots.filter(Boolean));
        b.goneAt = this.now + ttl;
        return this.boxChanged('bag', b.id);
      }
    const bag: Bag = {
      id: this.nextId++,
      x: cm(at.x),
      y: cm(mareGround(this.space, at.x, at.z, at.y)),
      z: cm(at.z),
      name,
      kind,
      slots: slots.filter(Boolean),
      goneAt: this.now + ttl,
    };
    if (!bag.slots.length) return;
    this.bags.set(bag.id, bag);
    (this.delta.bags ??= []).push(bagState(bag));
  }

  private removeBag(id: number): void {
    this.bags.delete(id);
    this.closeBox('bag', id);
    (this.delta.unbags ??= []).push(id);
  }

  private effect(x: number, z: number, fx: MareFx): void {
    this.fx.push({ x, z, fx });
  }

  private pieceChanged(p: Piece): void {
    (this.delta.pieces ??= []).push(pieceState(p));
  }

  private deployChanged(d: Deploy): void {
    (this.delta.deploys ??= []).push(deployState(d));
  }

  // --- Containers -----------------------------------------------------------

  private boxSlots(ref: BoxRef): MareSlots | null {
    if (ref.kind === 'crate') return this.crates.get(ref.id)?.slots ?? null;
    if (ref.kind === 'bag') return this.bags.get(ref.id)?.slots ?? null;
    const d = this.bases.deploys.get(ref.id);
    return d?.slots.length ? d.slots : null;
  }

  private boxPlace(
    ref: BoxRef,
  ): { x: number; y: number; z: number } | undefined {
    if (ref.kind === 'crate') return this.crateDefs.get(ref.id);
    return ref.kind === 'bag'
      ? this.bags.get(ref.id)
      : this.bases.deploys.get(ref.id);
  }

  private boxReachable(p: Player, ref: BoxRef): boolean {
    const at = this.boxPlace(ref);
    return !!at && !!this.boxSlots(ref) && this.within(p, at, MARE_REACH + 1.2);
  }

  private within(
    p: Player,
    at: { x: number; y: number; z: number },
    reach: number,
  ): boolean {
    return (
      Math.hypot(p.body.x - at.x, p.body.y - at.y, p.body.z - at.z) < reach
    );
  }

  /** Near enough and not on the other side of a wall. */
  private assertReach(
    p: Player,
    at: { x: number; y: number; z: number },
    id: string,
    lift = 0.4,
    reach = MARE_REACH + 0.6,
  ): void {
    const o = this.eye(p);
    const d = { x: at.x - o.x, y: at.y + lift - o.y, z: at.z - o.z };
    const dist = Math.hypot(d.x, d.y, d.z);
    if (dist > reach + 0.8) fail('Chegue mais perto');
    if (dist < 0.8) return;
    const hit = mareRaycast(
      this.space,
      o,
      { x: d.x / dist, y: d.y / dist, z: d.z / dist },
      dist,
    );
    if (hit && hit.id !== id && hit.dist < dist - 0.7)
      fail('Tem algo na frente');
  }

  private setBox(p: Player, ref: BoxRef | null): void {
    if (!ref && !p.box) return;
    p.box = ref;
    p.dirty.add('box');
  }

  private boxChanged(kind: BoxRef['kind'], id: number | string): void {
    for (const p of this.players.values())
      if (p.box?.kind === kind && p.box.id === id) p.dirty.add('box');
  }

  private closeBox(kind: BoxRef['kind'], id: number | string): void {
    for (const p of this.players.values())
      if (p.box?.kind === kind && p.box.id === id) this.setBox(p, null);
  }

  private boxView(p: Player): MareBoxView | null {
    const ref = p.box;
    const slots = ref && this.boxSlots(ref);
    if (!ref || !slots) return null;
    if (ref.kind === 'crate')
      return {
        kind: 'crate',
        id: ref.id,
        title: 'Caixa de suprimentos',
        slots,
      };
    if (ref.kind === 'bag') {
      const b = this.bags.get(ref.id)!;
      return {
        kind: 'bag',
        id: b.id,
        title:
          b.kind === 'body'
            ? `Mochila de ${b.name}`
            : b.name || 'Itens no chão',
        slots,
      };
    }
    const d = this.bases.deploys.get(ref.id)!;
    const view: MareBoxView = {
      kind: d.k,
      id: d.id,
      title: MARE_ITEMS[MARE_DEPLOYS[d.k].item].name,
      slots,
      on: !!d.on,
    };
    if (d.k === 'cabinet') {
      view.allowed = d.allowed.map((pid) => ({
        pid,
        name: this.players.get(pid)?.name ?? '?',
      }));
      view.upkeepCost = this.bases.upkeepCost(d);
      view.upkeepHours = this.bases.upkeepHours(d, view.upkeepCost);
    }
    return view;
  }

  private grid(
    p: Player,
    name: MarePlaceName,
  ): { slots: MareSlots; rules: SlotRules } {
    if (name === 'bag') return { slots: p.bag, rules: { accepts: () => true } };
    if (name === 'wear')
      return {
        slots: p.wear,
        rules: {
          accepts: (s, i) =>
            s.n === 1 && MARE_ITEMS[s.i].equip === MARE_EQUIP_SLOTS[i],
        },
      };
    const ref = p.box;
    if (!ref || !this.boxReachable(p, ref)) {
      this.setBox(p, null);
      return fail('Isso não está mais aberto');
    }
    // Loot is take-only; only what players place stores things.
    return {
      slots: this.boxSlots(ref)!,
      rules: { accepts: () => ref.kind === 'deploy' },
    };
  }

  /** After any change to a grid: refresh its viewers and clean what became empty. */
  private touched(p: Player, name: MarePlaceName): void {
    if (name === 'bag') return void p.dirty.add('bag');
    if (name === 'wear') {
      p.dirty.add('wear');
      return this.fitBag(p);
    }
    const ref = p.box!;
    this.boxChanged(ref.kind, ref.id);
    const empty = !this.boxSlots(ref)?.some(Boolean);
    if (!empty) return;
    if (ref.kind === 'bag') this.removeBag(ref.id);
    if (ref.kind === 'crate') {
      this.crates.set(ref.id, {
        slots: null,
        refillAt: this.now + CRATE_MS / Math.sqrt(this.config.rate),
      });
      this.closeBox('crate', ref.id);
      (this.delta.empty ??= []).push(ref.id);
    }
  }

  /** The satchel adds slots; without it the extra ones fall to the ground. */
  private fitBag(p: Player): void {
    const back = p.wear[2];
    const size = MARE_SLOTS + (back ? (MARE_ITEMS[back.i].extraSlots ?? 0) : 0);
    if (p.bag.length === size) return;
    const extra = p.bag.splice(size).filter(Boolean);
    while (p.bag.length < size) p.bag.push(null);
    p.dirty.add('bag');
    const lost = extra.map((s) => giveStack(p.bag, s!)).filter(Boolean);
    if (lost.length) this.addBag('drop', '', p.body, lost, DROP_MS);
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  /** Runs one player intention. Refusals throw DomainError with a message for the player. */
  act(pid: number, a: MareAct): void {
    const p = this.players.get(pid);
    if (!p?.online) return;
    if (a.t === 'chat') return this.chat(p, a.to, a.text);
    if (a.t === 'whisper') return this.whisper(p, a.pid, a.text);
    if (a.t === 'team') return this.teamAct(p, a.do, a.pid);
    if (a.t === 'respawn') return this.respawn(p, a.bed);
    if (p.dead) return;
    switch (a.t) {
      case 'hold':
        p.held = a.slot;
        p.reloadUntil = 0;
        p.nextAttack = Math.max(p.nextAttack, this.now + 250);
        p.dirty.add('held');
        return;
      case 'attack':
        return this.attack(p, a.yaw, a.pitch, a.at);
      case 'reload':
        return this.reload(p);
      case 'consume':
        return this.consume(p, a.slot);
      case 'touch':
        return this.touch(p, a.kind, a.id);
      case 'close':
        return this.setBox(p, null);
      case 'move': {
        const from = this.grid(p, a.from);
        const to = this.grid(p, a.to);
        if (
          moveStack(from.slots, a.a, to.slots, a.b, a.n, to.rules, from.rules)
        ) {
          this.touched(p, a.from);
          if (a.to !== a.from) this.touched(p, a.to);
        }
        return;
      }
      case 'send':
        return this.sendStack(p, a.from, a.a);
      case 'drop': {
        const { slots } = this.grid(p, a.from);
        const s = slots[a.a];
        if (!s) return;
        slots[a.a] = null;
        this.touched(p, a.from);
        return this.addBag('drop', '', p.body, [s], DROP_MS);
      }
      case 'craft':
        return this.craft(p, a.item, a.n);
      case 'uncraft': {
        const [job] = p.queue.splice(a.i, 1);
        if (!job) return;
        for (const [item, n] of Object.entries(
          MARE_ITEMS[job.item].recipe!.cost,
        ))
          this.give(p, item, n * job.n);
        return void p.dirty.add('queue');
      }
      case 'research':
        return this.research(p, a.item);
      case 'study':
        return this.study(p, a.slot);
      case 'place':
        return this.place(p, a.slot, a);
      case 'build':
        return this.build(p, a);
      case 'door':
        return this.hangDoor(p, a.slot, a.piece);
      case 'upgrade':
        return this.upgrade(p, a.piece, a.tier);
      case 'repair':
        return this.repair(p, a.piece);
      case 'demolish':
        return a.kind === 'piece'
          ? this.demolish(p, a.id)
          : this.pickUp(p, a.id);
      case 'allow':
        return this.allow(p, a.id, a.on);
      case 'fire': {
        const d = this.reachDeploy(p, a.id);
        if (d.k !== 'campfire' && d.k !== 'furnace') return;
        if (a.on && !countItem(d.slots, 'wood'))
          fail('Coloque madeira para queimar');
        d.on = a.on ? 1 : 0;
        this.deployChanged(d);
        return this.boxChanged('deploy', d.id);
      }
      case 'garden':
        return this.garden(p, a.id, a.what, a.slot);
      case 'trade':
        return this.trade(p, a.i);
    }
  }

  private consume(p: Player, slot: number): void {
    const s = p.bag[slot];
    if (!s) return;
    const def = MARE_ITEMS[s.i];
    if (def.equip) {
      const i = MARE_EQUIP_SLOTS.indexOf(def.equip);
      [p.wear[i], p.bag[slot]] = [s, p.wear[i]];
      this.touched(p, 'wear');
      return void p.dirty.add('bag');
    }
    const { use } = def;
    if (!use) return fail('Isso não se usa assim');
    const st = p.stats;
    st.food = clamp(st.food + (use.food ?? 0), 0, 100);
    st.water = clamp(st.water + (use.water ?? 0), 0, 100);
    st.hp = clamp(st.hp + (use.hp ?? 0), 0, 100);
    st.rad = clamp(st.rad + (use.radiation ?? 0), 0, 100);
    st.poison = clamp(st.poison + (use.poison ?? 0), 0, 100);
    if (use.stopBleed) st.bleed = 0;
    p.regen = Math.min(100, p.regen + (use.regen ?? 0));
    if (--s.n <= 0) p.bag[slot] = null;
    p.dirty.add('bag').add('stats');
    if (use.leaves) this.give(p, use.leaves, 1);
  }

  private sendStack(p: Player, from: MarePlaceName, slot: number): void {
    const src = this.grid(p, from);
    const s = src.slots[slot];
    if (!s) return;
    if (from === 'bag' && !p.box) return this.consumeOrHotbar(p, slot);
    const to: MarePlaceName = from === 'bag' ? 'box' : 'bag';
    const dst = this.grid(p, to);
    if (!dst.rules.accepts(s, 0)) return fail('Daqui só dá para pegar');
    src.slots[slot] = null;
    const left = giveStack(dst.slots, s);
    if (left) src.slots[slot] = left;
    this.touched(p, from);
    this.touched(p, to);
    if (left) fail('Sem espaço');
  }

  /** Quick tap with nothing open: wear it, or swap it between backpack and hotbar. */
  private consumeOrHotbar(p: Player, slot: number): void {
    const s = p.bag[slot]!;
    if (MARE_ITEMS[s.i].equip) return this.consume(p, slot);
    const range =
      slot < MARE_HOTBAR ? [MARE_HOTBAR, p.bag.length] : [0, MARE_HOTBAR];
    for (let i = range[0]; i < range[1]; i++)
      if (!p.bag[i]) {
        p.bag[i] = s;
        p.bag[slot] = null;
        return void p.dirty.add('bag');
      }
  }

  private touch(
    p: Player,
    kind: Extract<MareAct, { t: 'touch' }>['kind'],
    id: number | string,
  ): void {
    switch (kind) {
      case 'node': {
        const n = this.nodes.get(Number(id));
        if (!n || this.gone.has(n.id) || MARE_NODES[n.kind].tool !== 'hand')
          return;
        this.assertReach(p, n, `n${n.id}`);
        for (const [item, total] of Object.entries(MARE_NODES[n.kind].gives))
          this.gain(p, item, total * this.config.rate);
        if (n.kind === 'sisal' && this.random() < 0.18)
          this.gain(p, this.random() < 0.5 ? 'seed_manioc' : 'seed_cotton', 1);
        return this.fell(n, 0);
      }
      case 'crate': {
        const key = String(id);
        const c = this.crateDefs.get(key);
        if (!c) return;
        this.assertReach(p, c, '');
        let state = this.crates.get(key);
        if (state && !state.slots) return fail('Vazia. Volte mais tarde');
        if (!state) {
          state = { slots: this.roll(c.tier), refillAt: this.now + CRATE_MS };
          this.crates.set(key, state);
        }
        return this.setBox(p, { kind: 'crate', id: key });
      }
      case 'bag': {
        const b = this.bags.get(Number(id));
        if (!b) return;
        this.assertReach(p, b, '', 0.2);
        return this.setBox(p, { kind: 'bag', id: b.id });
      }
      case 'door': {
        const piece = this.bases.pieces.get(Number(id));
        if (!piece?.door) return;
        this.assertReach(
          p,
          this.bases.pieceAt(piece),
          `d${piece.id}`,
          1.2,
          MARE_REACH + 2,
        );
        if (!this.friendly(p, piece.o, this.bases.pieceAt(piece)))
          return fail('Trancada');
        piece.door[2] = piece.door[2] ? 0 : 1;
        this.bases.refreshDoor(piece);
        return this.pieceChanged(piece);
      }
      case 'deploy': {
        const d = this.reachDeploy(p, Number(id));
        if (d.k === 'gate') {
          if (!this.friendly(p, d.o, d)) return fail('Trancado');
          d.on = d.on ? 0 : 1;
          this.bases.refreshDeploy(d);
          return this.deployChanged(d);
        }
        if (d.k === 'rain') return this.drink(p, d);
        if (d.slots.length) return this.setBox(p, { kind: 'deploy', id: d.id });
        return;
      }
      case 'water':
        if (this.space.map.freshWater(p.body.x, p.body.z))
          return this.drink(p, null);
        return fail(
          this.space.map.height(p.body.x, p.body.z) < 0.6
            ? 'Água salgada só dá mais sede'
            : 'Não há água aqui',
        );
      case 'trader':
        return;
    }
  }

  /** Fills an empty bottle when there is one; otherwise drinks. */
  private drink(p: Player, source: Deploy | null): void {
    if (source) {
      if ((source.water ?? 0) < 1000) fail('Ainda não juntou água');
      source.water! -= 1000;
      this.deployChanged(source);
    }
    if (takeItem(p.bag, 'bottle', 1)) return this.gain(p, 'bottle_full', 1);
    p.stats.water = Math.min(100, p.stats.water + 25);
    p.dirty.add('stats');
  }

  private reachDeploy(p: Player, id: number): Deploy {
    const d = this.bases.deploys.get(id);
    if (!d) return fail('Isso não existe mais');
    this.assertReach(p, d, `x${id}`, Math.min(0.9, MARE_DEPLOYS[d.k].h / 2));
    return d;
  }

  // --- Crafting -------------------------------------------------------------

  private benchNear(p: Player): number {
    let best = 0;
    for (const d of this.bases.deploys.values())
      if (d.k.startsWith('bench') && this.within(p, d, 4.5))
        best = Math.max(best, Number(d.k[5]));
    return best;
  }

  private craft(p: Player, item: string, n: number): void {
    const recipe = MARE_ITEMS[item]?.recipe;
    if (!recipe) return fail('Isso não se fabrica');
    if (!mareKnows(item, p.learned))
      fail('Você ainda não aprendeu essa receita');
    p.bench = this.benchNear(p);
    if (recipe.bench > p.bench)
      fail(`Precisa de uma bancada nível ${recipe.bench} por perto`);
    if (p.queue.length >= 8) fail('Fila de produção cheia');
    if (!takeAll(p.bag, recipe.cost, n)) fail('Faltam recursos');
    const total = mareCraftTime(recipe, p.bench);
    p.queue.push({ item, n, left: total, total });
    p.dirty.add('bag').add('queue');
  }

  private learn(p: Player, item: string): void {
    p.learned.push(item);
    p.dirty.add('learned').add('bag');
  }

  private research(p: Player, item: string): void {
    const def = MARE_ITEMS[item];
    if (!def?.recipe || def.research === undefined) return;
    if (p.learned.includes(item)) fail('Você já sabe fazer isso');
    p.bench = this.benchNear(p);
    if (p.bench < Math.max(1, def.recipe.bench))
      fail(`Pesquise numa bancada nível ${Math.max(1, def.recipe.bench)}`);
    if (def.requires && !mareKnows(def.requires, p.learned))
      fail(`Aprenda antes: ${MARE_ITEMS[def.requires].name}`);
    if (!takeItem(p.bag, 'lumen', def.research)) fail('Falta lúmen');
    this.learn(p, item);
  }

  /** Taking the item apart skips the research path, but the item is gone. */
  private study(p: Player, slot: number): void {
    if (
      ![...this.bases.deploys.values()].some(
        (d) => d.k === 'study' && this.within(p, d, 4.5),
      )
    )
      fail('Chegue perto de uma mesa de estudo');
    const s = p.bag[slot];
    if (!s) return;
    if (MARE_ITEMS[s.i].research === undefined)
      fail('Esse item não ensina nada novo');
    if (p.learned.includes(s.i)) fail('Você já sabe fazer isso');
    if (--s.n <= 0) p.bag[slot] = null;
    this.learn(p, s.i);
  }

  // --- Building -------------------------------------------------------------

  /** Who controls the ground here, from this player's point of view. */
  private territory(p: Player, x: number, z: number): 'mine' | 'other' | null {
    let mine = false;
    for (const c of this.bases.cabinetsNear(x, z)) {
      if (!c.allowed.some((pid) => pid === p.pid || this.mates(p, pid)))
        return 'other';
      mine = true;
    }
    return mine ? 'mine' : null;
  }

  private mates(p: Player, pid: number): boolean {
    return p.team > 0 && this.players.get(pid)?.team === p.team;
  }

  private friendly(
    p: Player,
    owner: number,
    at: { x: number; z: number },
  ): boolean {
    return (
      p.pid === owner ||
      this.mates(p, owner) ||
      this.territory(p, at.x, at.z) === 'mine'
    );
  }

  private assertTerritory(p: Player, x: number, z: number): void {
    if (this.territory(p, x, z) === 'other') fail('Este terreno já tem dono');
  }

  private assertHammer(p: Player): void {
    if (!countItem(p.bag, 'hammer')) fail('Você precisa de um martelo de obra');
  }

  private build(p: Player, a: Extract<MareAct, { t: 'build' }>): void {
    this.assertHammer(p);
    const base =
      a.frame === null
        ? null
        : (this.bases.bases.get(a.frame) ?? fail('Essa base não existe mais'));
    const { map } = this.space;
    let frame = base?.frame;
    if (!frame) {
      a.i = a.j = a.l = 0;
      const c = Math.cos(a.yaw) * 1.5;
      const s = Math.sin(a.yaw) * 1.5;
      const top = Math.max(
        map.height(a.x + c + s, a.z - s + c),
        map.height(a.x - c + s, a.z + s + c),
        map.height(a.x + c - s, a.z - s - c),
        map.height(a.x - c - s, a.z + s - c),
        map.height(a.x, a.z),
      );
      frame = {
        id: this.nextId,
        x: a.x,
        y: cm(top + 0.15),
        z: a.z,
        yaw: a.yaw,
      };
    }
    const spot = {
      kind: a.kind,
      i: a.i,
      j: a.j,
      l: a.l,
      e:
        a.kind === 'foundation' || a.kind === 'floor'
          ? 0
          : a.kind === 'stairs' || a.kind === 'ramp'
            ? a.e
            : a.e % 2,
    };
    const c = Math.cos(frame.yaw);
    const s = Math.sin(frame.yaw);
    const at = {
      x: frame.x + spot.i * 3 * c + spot.j * 3 * s,
      y: frame.y + spot.l * 3,
      z: frame.z - spot.i * 3 * s + spot.j * 3 * c,
    };
    if (Math.hypot(at.x - p.body.x, at.y - p.body.y, at.z - p.body.z) > 9)
      fail('Longe demais');
    this.assertTerritory(p, at.x, at.z);
    refuse(this.bases.refuse(base, frame, spot));
    if (spot.kind === 'stairs' || spot.kind === 'floor')
      for (const q of this.players.values())
        if (
          !q.dead &&
          this.present(q) &&
          spot.kind === 'floor' &&
          Math.abs(q.body.y + 1 - at.y) < 0.9 &&
          Math.hypot(q.body.x - at.x, q.body.z - at.z) < 1.9
        )
          fail('Tem alguém no caminho');
    let mine = 0;
    for (const q of this.bases.pieces.values()) if (q.o === p.pid) mine++;
    if (mine >= MAX_PIECES) fail('Você chegou ao limite de peças');
    if (!takeItem(p.bag, 'wood', marePieceCost(spot.kind, 0)))
      fail('Falta madeira');
    p.dirty.add('bag');
    if (!base) {
      this.nextId++;
      this.bases.addFrame(frame);
      (this.delta.frames ??= []).push(frame);
    }
    const { kind, ...where } = spot;
    const piece: Piece = {
      id: this.nextId++,
      f: frame.id,
      k: kind,
      ...where,
      tier: 0,
      hp: MARE_TIERS[0].hp,
      o: p.pid,
    };
    this.bases.addPiece(piece);
    this.pieceChanged(piece);
  }

  private ownPiece(p: Player, id: number): Piece {
    this.assertHammer(p);
    const piece = this.bases.pieces.get(id);
    if (!piece) return fail('Essa peça não existe mais');
    const at = this.bases.pieceAt(piece);
    if (!this.within(p, at, 9)) fail('Longe demais');
    this.assertTerritory(p, at.x, at.z);
    if (!this.friendly(p, piece.o, at)) fail('Essa peça não é sua');
    return piece;
  }

  private upgrade(p: Player, id: number, tier: number): void {
    const piece = this.ownPiece(p, id);
    if (tier <= piece.tier) return;
    const { item, name, hp } = MARE_TIERS[tier];
    if (!takeItem(p.bag, item, marePieceCost(piece.k, tier)))
      fail(
        `Falta ${MARE_ITEMS[item].name.toLowerCase()} para ${name.toLowerCase()}`,
      );
    piece.tier = tier;
    piece.hp = hp;
    p.dirty.add('bag');
    this.pieceChanged(piece);
  }

  private repair(p: Player, id: number): void {
    const piece = this.ownPiece(p, id);
    const { item, hp } = MARE_TIERS[piece.tier];
    const missing = 1 - piece.hp / hp;
    if (missing > 0.001) {
      if (
        !takeItem(
          p.bag,
          item,
          Math.ceil(marePieceCost(piece.k, piece.tier) * missing * 0.4),
        )
      )
        fail(`Falta ${MARE_ITEMS[item].name.toLowerCase()}`);
      piece.hp = hp;
    }
    if (piece.door) piece.door[1] = MARE_DOORS[piece.door[0]].hp;
    p.dirty.add('bag');
    this.pieceChanged(piece);
  }

  private demolish(p: Player, id: number): void {
    const piece = this.ownPiece(p, id);
    if (piece.door) {
      this.give(p, MARE_DOORS[piece.door[0]].item, 1);
      piece.door = undefined;
      this.bases.refreshDoor(piece);
      return this.pieceChanged(piece);
    }
    this.destroyPiece(id);
  }

  private pickUp(p: Player, id: number): void {
    const d = this.reachDeploy(p, id);
    if (!this.friendly(p, d.o, d)) fail('Isso não é seu');
    if (d.slots.some(Boolean)) fail('Esvazie antes de recolher');
    if (d.hp < MARE_DEPLOYS[d.k].hp * 0.5)
      fail('Está quebrado demais para recolher');
    this.destroyDeploy(d);
    this.give(p, MARE_DEPLOYS[d.k].item, 1);
  }

  private hangDoor(p: Player, slot: number, id: number): void {
    const s = p.bag[slot];
    const model = s ? MARE_ITEMS[s.i].door : undefined;
    const piece = this.bases.pieces.get(id);
    if (!s || model === undefined || piece?.k !== 'doorway')
      return fail('Portas vão num vão de porta');
    if (piece.door) fail('Já tem uma porta aí');
    const at = this.bases.pieceAt(piece);
    if (!this.within(p, at, 7)) fail('Longe demais');
    this.assertTerritory(p, at.x, at.z);
    if (!this.friendly(p, piece.o, at)) fail('Essa peça não é sua');
    if (--s.n <= 0) p.bag[slot] = null;
    piece.door = [model, MARE_DOORS[model].hp, 0];
    this.bases.refreshDoor(piece);
    this.pieceChanged(piece);
    p.dirty.add('bag');
  }

  private place(
    p: Player,
    slot: number,
    a: { x: number; y: number; z: number; yaw: number },
  ): void {
    const s = p.bag[slot];
    const kind = s && MARE_ITEMS[s.i].deploy;
    if (!s || !kind) return;
    const { map } = this.space;
    const y = mareGround(this.space, a.x, a.z, a.y);
    const at = { x: cm(a.x), y: cm(y), z: cm(a.z) };
    if (Math.abs(y - a.y) > 0.7) fail('Precisa de chão firme');
    this.assertReach(p, at, '', 0.3, 5);
    if (map.placeAt(at.x, at.z, 15))
      fail('Área protegida: construa mais longe');
    if (y < map.water(at.x, at.z) + 0.05) fail('Dentro da água não');
    this.assertTerritory(p, at.x, at.z);
    if (kind === 'cabinet' && this.bases.cabinetsNear(at.x, at.z).length)
      fail('Já existe um armário protegendo aqui');
    const yaw = cm(a.yaw);
    const def = MARE_DEPLOYS[kind];
    const solid = mareDeployBoxes('new', kind, at.x, at.y, at.z, yaw);
    refuse(
      this.bases.refuseDeploy(
        solid.length
          ? solid
          : [
              {
                id: 'new',
                x: at.x,
                z: at.z,
                y0: at.y,
                y1: at.y + def.h,
                hx: def.hx,
                hz: def.hz,
                c: Math.cos(yaw),
                s: Math.sin(yaw),
              },
            ],
      ),
    );
    let mine = 0;
    for (const d of this.bases.deploys.values()) {
      if (d.o === p.pid) mine++;
      if (
        Math.hypot(d.x - at.x, d.z - at.z) < 0.6 &&
        Math.abs(d.y - at.y) < 0.5
      )
        fail('Tem algo no caminho');
    }
    if (mine >= MAX_DEPLOYS) fail('Você já colocou objetos demais');
    if (--s.n <= 0) p.bag[slot] = null;
    const d = newDeploy(this.nextId++, kind, at, yaw, p.pid);
    this.bases.addDeploy(d);
    this.deployChanged(d);
    p.bench = this.benchNear(p);
    p.dirty.add('bag').add('bench').add('beds').add('owner');
  }

  private allow(p: Player, id: number, on: boolean): void {
    const d = this.reachDeploy(p, id);
    if (d.k !== 'cabinet') return;
    // Whoever gets their hands on the cabinet takes the land: that is what raids are for.
    if (on && !d.allowed.includes(p.pid)) d.allowed.push(p.pid);
    if (!on) d.allowed = d.allowed.filter((x) => x !== p.pid);
    p.dirty.add('owner');
    this.boxChanged('deploy', id);
  }

  private garden(
    p: Player,
    id: number,
    what: 'plant' | 'water' | 'harvest',
    slot?: number,
  ): void {
    const d = this.reachDeploy(p, id);
    if (d.k !== 'planter') return;
    if (what === 'plant') {
      const s = slot === undefined ? null : p.bag[slot];
      if (!s || !MARE_ITEMS[s.i].crop)
        return fail('Escolha uma muda ou semente');
      if (d.crop) fail('O canteiro está ocupado');
      d.crop = s.i;
      d.grow = 0;
      if (--s.n <= 0) p.bag[slot!] = null;
    } else if (what === 'water') {
      if (!takeItem(p.bag, 'bottle_full', 1))
        fail('Você precisa de uma garrafa cheia');
      d.water = Math.min(PLANT_MAX, (d.water ?? 0) + 1000);
      this.give(p, 'bottle', 1);
    } else {
      if (!d.crop || (d.grow ?? 0) < 1) return fail('Ainda não está no ponto');
      const { gives, amount } = MARE_ITEMS[d.crop].crop!;
      this.gain(p, gives, amount * this.config.rate);
      this.gain(p, d.crop, 1);
      d.crop = undefined;
      d.grow = 0;
    }
    p.dirty.add('bag');
    this.deployChanged(d);
  }

  private trade(p: Player, i: number): void {
    const t = MARE_TRADES[i];
    const place = this.space.map.places.find((q) => q.trader);
    if (!t || !place?.trader || !this.within(p, place.trader, 5))
      return fail('Fale com o mercador na Vila da Lagoa');
    const [cost, n] = t.give;
    if (!hasAll(p.bag, { [cost]: n }))
      fail(`Falta ${MARE_ITEMS[cost].name.toLowerCase()}`);
    takeItem(p.bag, cost, n);
    this.gain(p, t.get[0], t.get[1]);
  }

  // --- Life, team, chat -----------------------------------------------------

  private respawn(p: Player, bedId: number | null): void {
    if (!p.dead || this.now < p.respawnAt) return;
    let body = this.beach();
    if (bedId !== null) {
      const bed = this.bases.deploys.get(bedId);
      if (bed?.k !== 'bed' || bed.o !== p.pid)
        return fail('Essa esteira não existe mais');
      if (bed.readyAt > this.now)
        return fail('A esteira ainda está sendo arrumada');
      bed.readyAt = this.now + BED_MS;
      body = this.bodyAt(bed.x, bed.z, bed.y + 0.2);
    }
    p.body = body;
    p.dead = false;
    p.stats = { ...NEW_STATS(), hp: 70 };
    p.held = 0;
    p.trail = [];
    p.inputs = [];
    this.kit(p);
    for (const k of [
      'bag',
      'wear',
      'stats',
      'dead',
      'beds',
      'held',
      'owner',
    ] as const)
      p.dirty.add(k);
  }

  private teamAct(
    p: Player,
    what: 'invite' | 'accept' | 'refuse' | 'leave' | 'kick',
    pid?: number,
  ): void {
    const team = this.teams.get(p.team);
    if (what === 'invite') {
      const other = pid === undefined ? undefined : this.players.get(pid);
      if (!other?.online || other === p) return fail('Jogador não encontrado');
      if (other.team) fail('Esse jogador já tem um clã');
      if (team && team.leader !== p.pid) fail('Só o líder convida');
      if (team && team.members.length >= MARE_TEAM_MAX) fail('Clã cheio');
      const mine = team ?? {
        id: this.nextId++,
        leader: p.pid,
        members: [p.pid],
      };
      if (!team) {
        this.teams.set(mine.id, mine);
        this.setTeam(p, mine.id);
      }
      other.invite = mine.id;
      other.dirty.add('invite');
      return;
    }
    if (what === 'accept') {
      const to = this.teams.get(p.invite);
      p.invite = 0;
      p.dirty.add('invite');
      if (!to || p.team) return fail('Convite expirado');
      if (to.members.length >= MARE_TEAM_MAX) return fail('Clã cheio');
      to.members.push(p.pid);
      this.setTeam(p, to.id);
      return this.teamChanged(to);
    }
    if (what === 'refuse') {
      p.invite = 0;
      return void p.dirty.add('invite');
    }
    if (!team) return;
    if (what === 'kick' && (team.leader !== p.pid || pid === p.pid)) return;
    const out = what === 'kick' ? this.players.get(pid ?? 0) : p;
    if (!out || !team.members.includes(out.pid)) return;
    team.members = team.members.filter((m) => m !== out.pid);
    this.setTeam(out, 0);
    if (team.leader === out.pid) team.leader = team.members[0] ?? 0;
    if (!team.members.length) this.teams.delete(team.id);
    this.teamChanged(team);
  }

  private setTeam(p: Player, id: number): void {
    p.team = id;
    p.dirty.add('team').add('owner');
    this.playerChanged(p);
  }

  private teamChanged(team: Team): void {
    for (const pid of team.members) this.players.get(pid)?.dirty.add('team');
  }

  private chat(p: Player, to: 'all' | 'team', text: string): void {
    const msg = { from: p.name, to, text };
    if (to === 'all') return this.out.send(null, 'mare:chat', msg);
    const team = this.teams.get(p.team);
    if (!team) return fail('Você não está em um clã');
    for (const pid of team.members)
      if (this.players.get(pid)?.online) this.out.send(pid, 'mare:chat', msg);
  }

  private whisper(p: Player, pid: number, text: string): void {
    const other = this.players.get(pid);
    if (!other?.online || other === p) return fail('Jogador não encontrado');
    this.out.send(pid, 'mare:chat', { from: p.name, to: 'me', text });
    this.out.send(p.pid, 'mare:chat', {
      from: `Para ${other.name}`,
      to: 'me',
      text,
    });
  }

  /** Test and admin helper: puts items straight in the backpack. */
  grant(userId: string, item: string, n = 1): void {
    const p = this.byUser.get(userId);
    if (!p) return;
    if (MARE_ITEMS[item].stack === 1)
      for (let i = 0; i < n; i++) giveStack(p.bag, makeStack(item));
    else giveItem(p.bag, item, n);
    p.dirty.add('bag');
  }

  /** Test helper: moves a player. */
  teleport(userId: string, x: number, z: number, y?: number): void {
    const p = this.byUser.get(userId);
    if (p) p.body = this.bodyAt(x, z, y);
  }
}
