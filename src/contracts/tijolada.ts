import { z } from 'zod';
import { roomCodeSchema } from './room';
import { TIJO_ITEM_IDS } from './tijolada-items';
import { TIJO_SLOTS } from './tijolada-sim';

// ---------------------------------------------------------------------------
// Mesa e regras
// ---------------------------------------------------------------------------

/** Lugares 0..4 são do time vermelho, 5..9 do azul (em todos contra todos o lado não importa). */
export const TIJO_TEAM_SIZE = 5;
export const TIJO_SEATS = TIJO_TEAM_SIZE * 2;

/** Todo mundo parado comprando antes de valer. */
export const TIJO_COUNTDOWN = 6;
export const TIJO_END_PAUSE = 3;
export const TIJO_RESPAWN = 3.5;
/** Tempo de compra depois de nascer. */
export const TIJO_BUY_TIME = 12;
/** Ninguém machuca quem acabou de nascer (acaba antes se atirar). */
export const TIJO_PROTECT = 2;
/** Empate no fim do tempo: a prorrogação dura no máximo isto. */
export const TIJO_OVERTIME = 60;

export const TIJO_HE_RADIUS = 6.5;
export const TIJO_SMOKE_RADIUS = 2.4;
export const TIJO_SMOKE_TIME = 12;

export const TIJO_TEAMS = [
  { id: 'red', name: 'Vermelho', color: '#e5483c', dark: '#7d1f18' },
  { id: 'blue', name: 'Azul', color: '#3b82f6', dark: '#1b3d80' },
] as const;
/** Cor de cada lugar em todos contra todos. */
export const TIJO_SEAT_COLORS = [
  '#e5483c',
  '#3b82f6',
  '#f5c22b',
  '#3da14a',
  '#ef7f24',
  '#9b5de5',
  '#14b8a6',
  '#ec4899',
  '#f3f1ea',
  '#8a5a34',
] as const;

export const tijoTeamOf = (seat: number) => (seat < TIJO_TEAM_SIZE ? 0 : 1);

export const TIJO_MODES = ['team', 'ffa'] as const;
export type TijoMode = (typeof TIJO_MODES)[number];
export const TIJO_MODE_NAMES: Record<TijoMode, string> = {
  team: 'Times',
  ffa: 'Todos contra todos',
};
export const TIJO_MINUTES = [3, 5, 10] as const;
/** 0 = sem limite (só o tempo decide). */
export const TIJO_KILL_LIMITS = [15, 30, 50, 0] as const;
export const TIJO_CPU_LEVELS = ['easy', 'normal', 'hard'] as const;
export type TijoCpuLevel = (typeof TIJO_CPU_LEVELS)[number];
export const TIJO_CPU_NAMES: Record<TijoCpuLevel, string> = {
  easy: 'Fácil',
  normal: 'Normal',
  hard: 'Difícil',
};

export const tijoRulesSchema = z
  .object({
    mode: z.enum(TIJO_MODES),
    minutes: z.union([z.literal(3), z.literal(5), z.literal(10)]),
    /** Eliminações para vencer na hora (do time ou do jogador). */
    kills: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(50)]),
    cpu: z.enum(TIJO_CPU_LEVELS),
  })
  .strict();
export type TijoRules = z.infer<typeof tijoRulesSchema>;
export const DEFAULT_TIJO_RULES: TijoRules = {
  mode: 'team',
  minutes: 5,
  kills: 30,
  cpu: 'normal',
};

// ---------------------------------------------------------------------------
// Estado da sala
// ---------------------------------------------------------------------------

export const TIJO_ROOM_PHASES = ['LOBBY', 'PLAYING', 'FINISHED'] as const;
export type TijoRoomPhase = (typeof TIJO_ROOM_PHASES)[number];
export type TijoLobbyStatus = 'WAITING_PLAYERS' | 'READY_TO_START';

export interface TijoSeatPlayer {
  seat: number;
  /** CPU tem id sintético (`cpu:N`). */
  userId: string;
  nickname: string;
  character: string | null;
  bot: boolean;
  ready: boolean;
  connected: boolean;
  /** Epoch ms em que o lugar reservado é liberado; null enquanto conectado. */
  reconnectDeadline: number | null;
}

export interface TijoScoreRow {
  seat: number;
  nickname: string;
  bot: boolean;
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
}

export interface TijoMatchResult {
  mode: TijoMode;
  /** Time campeão (0 vermelho, 1 azul) ou, em todos contra todos, o lugar. */
  winner: number;
  score: [number, number];
  /** Do melhor para o pior. */
  table: TijoScoreRow[];
  /** O outro lado ficou sem ninguém. */
  walkover: boolean;
}

/** Estado da sala (lobby e resultado). O jogo em si viaja nos quadros. */
export interface TijoRoomState {
  code: string;
  version: number;
  hostId: string;
  isPublic: boolean;
  /** Aposta de cada jogador nesta mesa (Arena). */
  stake: number;
  rules: TijoRules;
  phase: TijoRoomPhase;
  lobbyStatus: TijoLobbyStatus | null;
  seats: (TijoSeatPlayer | null)[];
  result: TijoMatchResult | null;
}

export interface TijoSnapshot {
  state: TijoRoomState;
  mySeat: number;
  frame: TijoFrame | null;
  /** Entrou com a partida andando: joga, mas esta não vale moedas nem ranking. */
  late: boolean;
}

export interface TijoPublicRoom {
  code: string;
  hostNickname: string;
  hostCharacter: string | null;
  stake: number;
  playing: boolean;
  humans: number;
  bots: number;
  rules: TijoRules;
}

export const TIJO_PUBLIC_ROOMS_CHANNEL = 'tijolada-public-rooms';

// ---------------------------------------------------------------------------
// Quadros (um por tick enquanto a partida roda)
// ---------------------------------------------------------------------------

/** countdown: parados, comprando; play: valendo; ending: apito final; over: acabou. */
export type TijoMatchPhase = 'countdown' | 'play' | 'ending' | 'over';

export const TijoFlag = {
  ALIVE: 1,
  GROUND: 2,
  HELMET: 4,
  PROTECTED: 8,
  RELOADING: 16,
  ARMOR: 32,
} as const;

/** [lugar, x, y, z (cm), yaw, pitch (mrad), agachado 0-100, flags, na mão (tijoHeldIndex), eliminações, mortes] */
export type TijoFramePlayer = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
/** [id, tipo (0 granada, 1 clarão, 2 fumaça), x, y, z (cm)] */
export type TijoFrameGrenade = [number, number, number, number, number];
/** [id, x, y, z (cm), segundos que faltam] */
export type TijoFrameSmoke = [number, number, number, number, number];

export type TijoFrameEvent =
  /** `e` = onde cada projétil parou (cm, x y z em sequência); `f` = bits dos que pegaram em alguém. */
  | { k: 'shot'; p: number; w: number; e: number[]; f: number }
  | { k: 'boom'; g: number; x: number; y: number; z: number }
  | { k: 'reload'; p: number }
  | { k: 'throw'; p: number }
  | { k: 'whistle' }
  | { k: 'end' };

export interface TijoFrame {
  tick: number;
  phase: TijoMatchPhase;
  /** Segundos que faltam da contagem ou do apito final. */
  left: number;
  /** Segundos de jogo que faltam; na prorrogação, segundos jogados nela. */
  clock: number;
  overtime: boolean;
  /** Eliminações por time. */
  score: [number, number];
  p: TijoFramePlayer[];
  g: TijoFrameGrenade[];
  sm: TijoFrameSmoke[];
  ev: TijoFrameEvent[];
}

export type TijoMeEvent =
  /** Acertei alguém. */
  | { k: 'hit'; dmg: number; head: boolean; kill: boolean }
  /** Fui atingido; vem de (x, z) em metros. */
  | { k: 'hurt'; dmg: number; x: number; z: number }
  /** Nasci olhando para `yaw`. */
  | { k: 'spawn'; yaw: number };

/** Só do dono: estado completo do boneco (base da previsão), vida, dinheiro. */
export interface TijoMe {
  tick: number;
  /** Último comando processado. */
  seq: number;
  /** tijoPack do corpo. */
  b: number[];
  hp: number;
  armor: number;
  helmet: boolean;
  money: number;
  /** Segundos para renascer; 0 = vivo. */
  dead: number;
  /** Segundos de compra que faltam (morto e na contagem sempre pode). */
  buy: number;
  /** Segundos de cegueira do clarão. */
  blind: number;
  ev: TijoMeEvent[];
}

/** Vai num pacote só: o segundo pacote volátil do mesmo tick seria descartado pelo Socket.IO. */
export type TijoFrameMessage = TijoFrame & { me: TijoMe };

// ---------------------------------------------------------------------------
// Socket.IO (namespace /tijolada)
// ---------------------------------------------------------------------------

export const TIJO_NAMESPACE = '/tijolada';

export const TijoClientEvents = {
  CREATE: 'tijolada:create',
  WATCH_ROOMS: 'tijolada:watch_rooms',
  UNWATCH_ROOMS: 'tijolada:unwatch_rooms',
  SET_VISIBILITY: 'tijolada:set_visibility',
  /** Só o anfitrião, só no lobby: quanto cada um aposta. */
  SET_STAKE: 'tijolada:set_stake',
  SET_RULES: 'tijolada:set_rules',
  JOIN: 'tijolada:join',
  SYNC: 'tijolada:sync',
  LEAVE: 'tijolada:leave',
  READY: 'tijolada:ready',
  /** Troca de time no lobby (vai para o primeiro lugar livre do outro lado). */
  SET_TEAM: 'tijolada:set_team',
  ADD_BOT: 'tijolada:add_bot',
  REMOVE_BOT: 'tijolada:remove_bot',
  START: 'tijolada:start',
  REMATCH: 'tijolada:rematch',
  /** Itens em ordem; compra o que der. */
  BUY: 'tijolada:buy',
  /** Sem ack, um por tick do cliente. */
  INPUT: 'tijolada:input',
} as const;

export const TijoServerEvents = {
  STATE: 'tijolada:state',
  FRAME: 'tijolada:frame',
  ROOMS_UPDATED: 'tijolada:rooms_updated',
  ROOM_CLOSED: 'tijolada:room_closed',
  PLAYER_JOINED: 'tijolada:player_joined',
  PLAYER_LEFT: 'tijolada:player_left',
  PLAYER_DISCONNECTED: 'tijolada:player_disconnected',
  PLAYER_RECONNECTED: 'tijolada:player_reconnected',
  MATCH_STARTED: 'tijolada:match_started',
  KILL: 'tijolada:kill',
  MATCH_OVER: 'tijolada:match_over',
} as const;

const teamSchema = z.union([z.literal(0), z.literal(1)]);

export const tijoEmptySchema = z.object({}).strict();
export const tijoCreateSchema = z
  .object({ isPublic: z.boolean().default(true) })
  .strict();
export const tijoVisibilitySchema = z.object({ isPublic: z.boolean() });
export const tijoSetRulesSchema = z.object({ rules: tijoRulesSchema });
export const tijoJoinSchema = z.object({ code: roomCodeSchema });
export const tijoReadySchema = z.object({ ready: z.boolean() });
export const tijoTeamSchema = z.object({ team: teamSchema });
/** Sem time: a CPU entra no lado com menos gente. `fill` completa todos os lugares. */
export const tijoAddBotSchema = z.object({
  team: teamSchema.optional(),
  fill: z.boolean().optional(),
});
export const tijoBuySchema = z.object({
  items: z
    .array(z.enum(TIJO_ITEM_IDS as [string, ...string[]]))
    .min(1)
    .max(8),
});
export const tijoRemoveBotSchema = z.object({
  seat: z
    .number()
    .int()
    .min(0)
    .max(TIJO_SEATS - 1),
});
const axis = z.number().min(-1).max(1);
export const tijoInputSchema = z.object({
  /** Número de sequência do cliente, devolvido em TijoMe.seq para a previsão. */
  s: z.number().int().min(0).max(2_147_483_647),
  mx: axis,
  mz: axis,
  yaw: z.number().min(-7).max(7),
  pitch: z.number().min(-1.56).max(1.56),
  /** TijoBit somados. */
  b: z.number().int().min(0).max(63),
  w: z
    .number()
    .int()
    .min(0)
    .max(TIJO_SLOTS - 1),
  /** Tick (com fração) em que o cliente estava vendo os outros: base da compensação de lag. */
  t: z.number().min(0).max(1e9),
});
export type TijoInput = z.infer<typeof tijoInputSchema>;

export type TijoLeftReason = 'left' | 'expired' | 'removed';

/** Anúncios levam um número de sequência da sala para o cliente descartar repetidos. */
export interface TijoServerEventPayloads {
  'tijolada:state': TijoRoomState;
  'tijolada:frame': TijoFrameMessage;
  'tijolada:rooms_updated': { rooms: TijoPublicRoom[] };
  'tijolada:room_closed': { reason: 'empty' };
  'tijolada:player_joined': { seq: number; player: TijoSeatPlayer };
  'tijolada:player_left': {
    seq: number;
    seat: number;
    userId: string;
    reason: TijoLeftReason;
  };
  'tijolada:player_disconnected': {
    seq: number;
    seat: number;
    reconnectDeadline: number;
  };
  'tijolada:player_reconnected': { seq: number; seat: number };
  'tijolada:match_started': { seq: number };
  'tijolada:kill': {
    seq: number;
    killer: number;
    victim: number;
    assist: number | null;
    /** Índice em TIJO_WEAPONS; -2 = granada. */
    weapon: number;
    head: boolean;
  };
  'tijolada:match_over': { seq: number } & TijoMatchResult;
}
export type TijoServerEventName = keyof TijoServerEventPayloads;

export interface TijoClientAckData {
  'tijolada:create': TijoSnapshot;
  'tijolada:watch_rooms': TijoPublicRoom[];
  'tijolada:unwatch_rooms': null;
  'tijolada:set_visibility': null;
  'tijolada:set_stake': null;
  'tijolada:set_rules': null;
  'tijolada:join': TijoSnapshot;
  'tijolada:sync': TijoSnapshot;
  'tijolada:leave': null;
  'tijolada:ready': null;
  'tijolada:set_team': null;
  'tijolada:add_bot': null;
  'tijolada:remove_bot': null;
  'tijolada:buy': null;
  'tijolada:start': null;
  'tijolada:rematch': null;
}
