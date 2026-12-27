// Maré Brava: wire protocol.
import { z } from 'zod';
import {
  MARE_PIECES,
  type MareDeployKind,
  type MareEquipSlot,
  type MarePieceKind,
} from './mare-items';
import type { MareBody, MareFrame } from './mare-world';
import { roomCodeSchema } from './room';

export const MARE_NAMESPACE = '/mare';
export const MARE_MAX_PLAYERS = 30;
export const MARE_TICK_RATE = 20;
/** Creature and player snapshots per second. */
export const MARE_FRAME_RATE = 10;
/** The client draws others this far in the past; the server rewinds as much on shots. */
export const MARE_INTERP_MS = 150;
export const MARE_VIEW = 170;
export const MARE_SLOTS = 24;
export const MARE_HOTBAR = 6;
export const MARE_TEAM_MAX = 6;
export const MARE_REACH = 3.4;
export const MARE_CABINET_RADIUS = 24;
export const MARE_OFFICIAL_CODE = 'MAREAA';

export const MARE_WIPE_DAYS = [0, 7, 15, 30] as const;
export const MARE_RATES = [1, 2, 5] as const;

// ---------------------------------------------------------------------------
// Client -> server
// ---------------------------------------------------------------------------

export const MareClientEvents = {
  LIST: 'mare:list',
  CREATE: 'mare:create',
  JOIN: 'mare:join',
  LEAVE: 'mare:leave',
  INPUT: 'mare:input',
  ACT: 'mare:act',
} as const;

export const mareEmptySchema = z.object({}).strict();
export const mareCreateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(3, 'Nome com no mínimo 3 letras')
      .max(24, 'Nome com no máximo 24 letras'),
    pvp: z.boolean(),
    rate: z.union([z.literal(1), z.literal(2), z.literal(5)]),
    wipeDays: z.union([
      z.literal(0),
      z.literal(7),
      z.literal(15),
      z.literal(30),
    ]),
    isPublic: z.boolean(),
  })
  .strict();
export type MareCreateInput = z.infer<typeof mareCreateSchema>;
export const mareJoinSchema = z.object({ code: roomCodeSchema }).strict();

export const MareBit = { RUN: 1, JUMP: 2, CROUCH: 4 } as const;

const angle = z.number().min(-1e4).max(1e4);
/** [strafe, forward, yaw, bits] for each fixed step, numbered from `s`. */
export const mareInputSchema = z.object({
  s: z.number().int().min(0),
  m: z
    .array(
      z.tuple([
        z.number().min(-1).max(1),
        z.number().min(-1).max(1),
        angle,
        z.number().int().min(0).max(7),
      ]),
    )
    .min(1)
    .max(12),
  p: z.number().min(-1.6).max(1.6),
});
export type MareInput = z.infer<typeof mareInputSchema>;

const slot = z.number().int().min(0).max(63);
const id = z.number().int().min(0);
const coord = z.number().min(-1000).max(1000);
/** A grid of slots: the backpack, what is worn, or the container that is open. */
const place = z.enum(['bag', 'wear', 'box']);
const itemId = z.string().max(24);

export const mareActSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hold'), slot: z.number().int().min(0).max(5) }),
  z.object({
    t: z.literal('attack'),
    yaw: angle,
    pitch: z.number().min(-1.6).max(1.6),
    at: z.number(),
  }),
  z.object({ t: z.literal('reload') }),
  z.object({ t: z.literal('consume'), slot }),
  /** Touch something: bush, crate, door, chest, body, trader, planter, water. */
  z.object({
    t: z.literal('touch'),
    kind: z.enum(['node', 'crate', 'deploy', 'bag', 'door', 'trader', 'water']),
    id: z.union([id, z.string().max(24)]),
  }),
  z.object({ t: z.literal('close') }),
  z.object({
    t: z.literal('move'),
    from: place,
    a: slot,
    to: place,
    b: slot,
    n: z.number().int().min(1).max(5000).optional(),
  }),
  /** Shift-click: to the other grid, first free space. */
  z.object({ t: z.literal('send'), from: place, a: slot }),
  z.object({ t: z.literal('drop'), from: place, a: slot }),
  z.object({
    t: z.literal('craft'),
    item: itemId,
    n: z.number().int().min(1).max(20),
  }),
  z.object({ t: z.literal('uncraft'), i: z.number().int().min(0).max(20) }),
  z.object({ t: z.literal('research'), item: itemId }),
  z.object({ t: z.literal('study'), slot }),
  z.object({
    t: z.literal('place'),
    slot,
    x: coord,
    z: coord,
    y: coord,
    yaw: angle,
  }),
  z.object({
    t: z.literal('build'),
    kind: z.enum(MARE_PIECES),
    frame: id.nullable(),
    x: coord,
    z: coord,
    yaw: angle,
    i: z.number().int().min(-40).max(40),
    j: z.number().int().min(-40).max(40),
    l: z.number().int().min(0).max(12),
    e: z.number().int().min(0).max(3),
  }),
  z.object({ t: z.literal('door'), slot, piece: id }),
  z.object({
    t: z.literal('upgrade'),
    piece: id,
    tier: z.number().int().min(1).max(3),
  }),
  z.object({ t: z.literal('repair'), piece: id }),
  z.object({ t: z.literal('demolish'), kind: z.enum(['piece', 'deploy']), id }),
  z.object({ t: z.literal('allow'), id, on: z.boolean() }),
  z.object({ t: z.literal('fire'), id, on: z.boolean() }),
  z.object({
    t: z.literal('garden'),
    id,
    what: z.enum(['plant', 'water', 'harvest']),
    slot: slot.optional(),
  }),
  z.object({ t: z.literal('trade'), i: z.number().int().min(0).max(30) }),
  z.object({ t: z.literal('respawn'), bed: id.nullable() }),
  z.object({
    t: z.literal('team'),
    do: z.enum(['invite', 'accept', 'refuse', 'leave', 'kick']),
    pid: id.optional(),
  }),
  z.object({
    t: z.literal('chat'),
    to: z.enum(['all', 'team']),
    text: z.string().trim().min(1).max(140),
  }),
  /** Private message. */
  z.object({
    t: z.literal('whisper'),
    pid: id,
    text: z.string().trim().min(1).max(140),
  }),
]);
export type MareAct = z.infer<typeof mareActSchema>;
export type MarePlaceName = z.infer<typeof place>;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface MareStack {
  i: string;
  n: number;
  /** Durability left. */
  d?: number;
  /** Rounds in the magazine. */
  a?: number;
}
export type MareSlots = (MareStack | null)[];

export interface MarePieceState {
  id: number;
  /** Frame id. */
  f: number;
  k: MarePieceKind;
  i: number;
  j: number;
  l: number;
  e: number;
  tier: number;
  hp: number;
  /** Door leaf: [model, hp, open]. */
  door?: [number, number, 0 | 1];
}

export interface MareDeployState {
  id: number;
  k: MareDeployKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  /** Player who placed it. */
  o: number;
  /** Burning or open. */
  on?: 0 | 1;
  /** Planter: crop item, growth 0..1, water ml. */
  crop?: string;
  grow?: number;
  water?: number;
}

export interface MareBagState {
  id: number;
  x: number;
  y: number;
  z: number;
  /** Whose body; empty for dropped items and supply boxes. */
  name: string;
  kind: 'body' | 'drop' | 'supply';
}

export interface MarePlayerInfo {
  pid: number;
  name: string;
  online: boolean;
  team: number;
}

export interface MareStats {
  hp: number;
  food: number;
  water: number;
  /** Body comfort in °C felt. */
  temp: number;
  bleed: number;
  poison: number;
  rad: number;
}

export interface MareQueueItem {
  item: string;
  n: number;
  /** Seconds left for the unit in progress, and its full time. */
  left: number;
  total: number;
}

export interface MareBoxView {
  kind: MareDeployKind | 'crate' | 'bag';
  id: number | string;
  title: string;
  slots: MareSlots;
  on?: boolean;
  /** Cabinet: who may build, and hours of upkeep left. */
  allowed?: { pid: number; name: string }[];
  upkeepHours?: number;
  upkeepCost?: Record<string, number>;
}

/** Only its owner receives this. */
export interface MareMe {
  bag: MareSlots;
  wear: Record<MareEquipSlot, MareStack | null>;
  held: number;
  learned: string[];
  queue: MareQueueItem[];
  box: MareBoxView | null;
  /** Bench level within reach. */
  bench: number;
  stats: MareStats;
  dead: boolean;
  beds: { id: number; x: number; z: number; readyIn: number }[];
  team: { id: number; members: number[]; leader: number } | null;
  invite: { team: number; from: string } | null;
  /** Building allowed at this spot: null = nobody owns it. */
  owner: 'mine' | 'other' | null;
}

export interface MareWorldInfo {
  code: string;
  name: string;
  owner: string | null;
  official: boolean;
  isPublic: boolean;
  pvp: boolean;
  rate: number;
  wipeDays: number;
  /** Epoch ms, null = never. */
  wipeAt: number | null;
  online: number;
}

export interface MareSnapshot {
  info: MareWorldInfo;
  seed: number;
  pid: number;
  /** Server milliseconds of this world, base of frame times. */
  now: number;
  /** Day clock, seconds. */
  clock: number;
  body: MareBody;
  yaw: number;
  /** Next input number the server expects. */
  seq: number;
  me: MareMe;
  players: MarePlayerInfo[];
  frames: MareFrame[];
  pieces: MarePieceState[];
  deploys: MareDeployState[];
  bags: MareBagState[];
  /** Nodes that are gone until they grow back. */
  gone: number[];
  /** Crates already emptied. */
  empty: string[];
}

export const MARE_CREATURES = {
  galinha: {
    name: 'Galinha',
    hp: 25,
    speed: 3,
    damage: 0,
    hostile: false,
    r: 0.25,
    h: 0.5,
    gives: { raw_meat: 1, fiber: 5 },
  },
  veado: {
    name: 'Veado',
    hp: 70,
    speed: 7.2,
    damage: 0,
    hostile: false,
    r: 0.45,
    h: 1.4,
    gives: { raw_meat: 5, hide: 50 },
  },
  javali: {
    name: 'Javali',
    hp: 110,
    speed: 5.2,
    damage: 14,
    hostile: false,
    r: 0.45,
    h: 0.9,
    gives: { raw_meat: 6, hide: 45 },
  },
  lobo: {
    name: 'Lobo-guará',
    hp: 90,
    speed: 6.6,
    damage: 13,
    hostile: true,
    r: 0.4,
    h: 1.1,
    gives: { raw_meat: 4, hide: 45 },
  },
  onca: {
    name: 'Onça',
    hp: 220,
    speed: 6.4,
    damage: 28,
    hostile: true,
    r: 0.5,
    h: 1,
    gives: { raw_meat: 8, hide: 100 },
  },
  sentinela: {
    name: 'Sentinela',
    hp: 140,
    speed: 3.4,
    damage: 11,
    hostile: true,
    r: 0.4,
    h: 2,
    gives: { parts: 8, lumen: 10, metal: 30 },
  },
} as const satisfies Record<
  string,
  {
    name: string;
    hp: number;
    speed: number;
    damage: number;
    hostile: boolean;
    r: number;
    h: number;
    gives: Record<string, number>;
  }
>;
export type MareCreatureKind = keyof typeof MARE_CREATURES;
export const MARE_CREATURE_KINDS = Object.keys(
  MARE_CREATURES,
) as MareCreatureKind[];

export const MareFlag = {
  RUN: 1,
  CROUCH: 2,
  SWIM: 4,
  AIR: 8,
  SLEEP: 16,
} as const;

/**
 * Moving things near the player:
 * players   [0, pid, x, y, z, yaw, pitch, flags, hp%, held item, body armour, head]
 * creatures [1, id, x, y, z, yaw, kind index, state (0 idle, 1 walk, 2 run, 3 attack), hp%]
 */
export type MareEntity =
  | [
      0,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      string,
      string,
      string,
    ]
  | [1, number, number, number, number, number, number, number, number];

export interface MareFrameMsg {
  t: number;
  /** Next input the server will process. */
  s: number;
  b: [number, number, number, number, number, number, number, number];
  e: MareEntity[];
}

export function marePackBody(b: MareBody): MareFrameMsg['b'] {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return [
    r(b.x),
    r(b.y),
    r(b.z),
    r(b.vx),
    r(b.vy),
    r(b.vz),
    (b.ground ? 1 : 0) + (b.swim ? 2 : 0),
    r(b.stamina),
  ];
}
export function mareUnpackBody(p: MareFrameMsg['b']): MareBody {
  return {
    x: p[0],
    y: p[1],
    z: p[2],
    vx: p[3],
    vy: p[4],
    vz: p[5],
    ground: (p[6] & 1) > 0,
    swim: (p[6] & 2) > 0,
    stamina: p[7],
  };
}

export type MareFx =
  | { k: 'swing'; pid: number }
  | { k: 'chop'; node: number; x: number; y: number; z: number }
  | { k: 'fall'; node: number; yaw: number }
  | { k: 'hit'; x: number; y: number; z: number; flesh: boolean }
  | {
      k: 'shot';
      from: [number, number, number];
      to: [number, number, number];
      gun: string;
      pid: number;
    }
  | {
      k: 'arrow';
      from: [number, number, number];
      v: [number, number, number];
      pid: number;
    }
  | { k: 'boom'; x: number; y: number; z: number }
  | { k: 'fuse'; x: number; y: number; z: number; s: number; item: string }
  /** Personal: your blow landed / you got hurt from a direction. */
  | { k: 'mark'; head: boolean; kill: boolean }
  | { k: 'hurt'; from: number | null }
  | { k: 'gain'; item: string; n: number };

export interface MareDelta {
  frames?: MareFrame[];
  pieces?: MarePieceState[];
  unpieces?: number[];
  deploys?: MareDeployState[];
  undeploys?: number[];
  bags?: MareBagState[];
  unbags?: number[];
  gone?: number[];
  back?: number[];
  empty?: string[];
  refill?: string[];
  players?: MarePlayerInfo[];
}

export interface MareChatMsg {
  from: string;
  to: 'all' | 'team' | 'me' | 'system';
  text: string;
}

export const MareServerEvents = {
  FRAME: 'mare:frame',
  ME: 'mare:me',
  WORLD: 'mare:world',
  FX: 'mare:fx',
  CHAT: 'mare:chat',
  DEAD: 'mare:dead',
  /** The world restarted or closed: join again. */
  RESET: 'mare:reset',
} as const;

export interface MareServerPayloads {
  'mare:frame': MareFrameMsg;
  'mare:me': Partial<MareMe>;
  'mare:world': MareDelta;
  'mare:fx': MareFx[];
  'mare:chat': MareChatMsg;
  'mare:dead': { by: string; seconds: number };
  'mare:reset': { message: string };
}
export type MareServerEvent = keyof MareServerPayloads;

export interface MareClientAckData {
  'mare:list': MareWorldInfo[];
  'mare:create': { code: string };
  'mare:join': MareSnapshot;
  'mare:leave': null;
  'mare:act': null;
}
