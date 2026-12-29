import { z } from 'zod';
import { ROOM_CODE_ALPHABET } from './room';
import {
  BRAWL_HERO_IDS,
  type BrawlHeroConfig,
  type BrawlHeroId,
} from './arena-brawl-heroes';
import {
  BRAWL_MAP_IDS,
  type BrawlMapData,
  type BrawlMapId,
} from './arena-brawl-maps';

/**
 * Arena Brawl: arena vista de cima, 2 a 6 jogadores, servidor autoritativo.
 * Tipos, constantes, schemas e eventos do namespace `/arena`.
 *
 * Não confundir com `arena.ts` (moedas e ranking de todos os jogos).
 */

export const BRAWL_NAMESPACE = '/arena';

export const BRAWL_MODES = ['solo_showdown', 'knockout', 'brawl_ball'] as const;
export type BrawlMode = (typeof BRAWL_MODES)[number];

/** 1 = solo (cada um por si), 2 = 2x2, 3 = 3x3. */
export const BRAWL_TEAM_SIZES = [1, 2, 3] as const;
export type BrawlTeamSize = (typeof BRAWL_TEAM_SIZES)[number];

export type BrawlVisibility = 'public' | 'private';

export const BRAWL_CODE_LENGTH = 5;
export const BRAWL_MAX_SLOTS = 6;
export const BRAWL_SOLO_DEFAULT_SLOTS = 4;

/** Simulação e snapshots rodam no mesmo passo: 20 por segundo. */
export const BRAWL_TICK_MS = 50;
export const BRAWL_DT = BRAWL_TICK_MS / 1000;

/** Medidas em unidades do mapa (1 bloco = 1) e tempos em segundos. */
export const BRAWL = {
  playerRadius: 0.45,
  maxAmmo: 3,
  superMax: 100,
  /** Cura passiva: começa depois deste tempo sem atacar nem tomar dano. */
  healDelay: 3,
  /** Fração do HP máximo curada por segundo. */
  healPerSecond: 0.13,
  bushRevealRadius: 2.5,
  bushRevealTime: 1,
  countdown: 3,
  roundEnd: 2.5,
  /** Cada cubo de energia. */
  cubeHp: 400,
  cubeDamage: 0.1,
  cubeRadius: 0.8,
  crateHp: 2000,
  stormInterval: 0.5,
  /** Dano por segundo fora do círculo; aumenta a cada segundo depois que ele fecha. */
  stormDps: 700,
  stormRamp: 250,
  soloStormStart: 30,
  soloStormShrink: 90,
  knockoutStormStart: 45,
  knockoutStormShrink: 35,
  knockoutWins: 2,
  ballTime: 150,
  ballOvertime: 60,
  ballGoals: 2,
  ballRespawn: 4,
  ballRadius: 0.35,
  ballPickup: 0.95,
  /** Quem chutou não pega a bola de volta antes disto. */
  ballKickLock: 0.4,
  ballKickSpeed: 14,
  ballSuperKickSpeed: 21,
  /** Quem leva a bola anda mais devagar (fração da velocidade do herói). */
  ballCarrySpeed: 0.75,
  ballFriction: 1.15,
  ballBounce: 0.7,
} as const;

// ---------------------------------------------------------------------------
// Cliente -> servidor
// ---------------------------------------------------------------------------

export const BrawlClientEvents = {
  CREATE_ROOM: 'arena:create_room',
  JOIN_ROOM: 'arena:join_room',
  LEAVE_ROOM: 'arena:leave_room',
  SELECT_HERO: 'arena:select_hero',
  SWITCH_TEAM: 'arena:switch_team',
  TOGGLE_BOT: 'arena:toggle_bot',
  UPDATE_SETTINGS: 'arena:update_settings',
  START_MATCH: 'arena:start_match',
  INPUT: 'arena:input',
  REQUEST_REMATCH: 'arena:request_rematch',
} as const;

const modeSchema = z.enum(BRAWL_MODES);
const teamSizeSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const heroSchema = z.enum(BRAWL_HERO_IDS);
const mapSchema = z.enum(BRAWL_MAP_IDS);
const maxPlayersSchema = z.number().int().min(2).max(BRAWL_MAX_SLOTS);
/** Aceito por conveniência e ignorado: o nome exibido é sempre o do perfil logado. */
const playerNameSchema = z.string().max(60).optional();

export const brawlCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(
    (c) =>
      c.length === BRAWL_CODE_LENGTH &&
      [...c].every((ch) => ROOM_CODE_ALPHABET.includes(ch)),
    'Código inválido',
  );

export const brawlCreateSchema = z.object({
  mode: modeSchema,
  teamSize: teamSizeSchema,
  visibility: z.enum(['public', 'private']),
  /** Ausente = sorteado entre os mapas do modo. */
  mapId: mapSchema.optional(),
  heroId: heroSchema,
  playerName: playerNameSchema,
  /** Só no solo: quantos lugares (2 a 6, padrão 4). */
  maxPlayers: maxPlayersSchema.optional(),
});
export type BrawlCreatePayload = z.infer<typeof brawlCreateSchema>;

/** Com `roomCode` entra naquela sala; sem ele, procura partida pública de `mode` + `teamSize`. */
export const brawlJoinSchema = z
  .object({
    roomCode: brawlCodeSchema.optional(),
    mode: modeSchema.optional(),
    teamSize: teamSizeSchema.optional(),
    heroId: heroSchema,
    playerName: playerNameSchema,
  })
  .refine((p) => p.roomCode !== undefined || (p.mode && p.teamSize), {
    message: 'Informe roomCode, ou mode e teamSize',
  });
export type BrawlJoinPayload = z.infer<typeof brawlJoinSchema>;

const slotSchema = z
  .number()
  .int()
  .min(0)
  .max(BRAWL_MAX_SLOTS - 1);
export const brawlEmptySchema = z.object({});
export const brawlHeroSchema = z.object({ heroId: heroSchema });
/** `slotIndex`: só o anfitrião, para mover outra pessoa ou uma CPU. */
export const brawlSwitchTeamSchema = z.object({
  team: z.union([z.literal(0), z.literal(1)]),
  slotIndex: slotSchema.optional(),
});
export const brawlToggleBotSchema = z.object({
  slotIndex: slotSchema,
  enabled: z.boolean(),
});
export const brawlSettingsSchema = z.object({
  mode: modeSchema.optional(),
  teamSize: teamSizeSchema.optional(),
  mapId: mapSchema.optional(),
  maxPlayers: maxPlayersSchema.optional(),
});
export type BrawlSettingsPayload = z.infer<typeof brawlSettingsSchema>;

/** Fora de [-1, 1] é cortado; NaN e infinito são recusados pelo próprio `z.number()`. */
const axis = z.number().transform((v) => Math.max(-1, Math.min(1, v)));
export const brawlInputSchema = z.object({
  /** Cresce a cada comando; volta em `lastProcessedSeq`. */
  seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  moveX: axis,
  moveZ: axis,
  /** Direção da mira. O tamanho (0 a 1) é a distância do salto ou da torreta. */
  aimX: axis,
  aimZ: axis,
  fire: z.boolean(),
  super: z.boolean(),
  autoAim: z.boolean(),
});
export type BrawlInput = z.infer<typeof brawlInputSchema>;

// ---------------------------------------------------------------------------
// Servidor -> cliente
// ---------------------------------------------------------------------------

export const BrawlServerEvents = {
  ROOM_STATE: 'arena:room_state',
  MATCH_START: 'arena:match_start',
  SNAPSHOT: 'arena:snapshot',
  EVENT: 'arena:event',
  MATCH_END: 'arena:match_end',
  REMOVED: 'arena:removed',
  ERROR: 'arena:error',
} as const;

/** Time: 0 = A (embaixo, z positivo), 1 = B. No solo cada um é o próprio time (team = slot). */
export interface BrawlSlot {
  slotIndex: number;
  team: number;
  /** null = vaga aberta. */
  player: {
    /** Id do perfil; CPU usa `cpu:N`. */
    userId: string;
    name: string;
    character: string | null;
    heroId: BrawlHeroId;
    isBot: boolean;
    connected: boolean;
    /** Relógio do servidor (ms). Preenchido enquanto espera a pessoa voltar. */
    reconnectDeadline: number | null;
    wantsRematch: boolean;
  } | null;
}

export interface BrawlRoomState {
  code: string;
  /** Cresce a cada mudança; ignore estado com versão menor que a já recebida. */
  version: number;
  visibility: BrawlVisibility;
  hostId: string;
  mode: BrawlMode;
  teamSize: BrawlTeamSize;
  mapId: BrawlMapId;
  phase: 'lobby' | 'playing' | 'match_end';
  slots: BrawlSlot[];
  /** Privada, no lobby, com gente (ou CPU) suficiente para o anfitrião iniciar. */
  canStart: boolean;
  /** Pública: quando as vagas viram CPU e a partida começa (relógio do servidor, ms). */
  autoStartAt: number | null;
  /** Relógio do servidor agora, para calcular os prazos sem depender do relógio do celular. */
  serverTime: number;
}

/** Resposta (ack) de criar e entrar. */
export interface BrawlJoined {
  room: BrawlRoomState;
  mySlot: number;
}

export type BrawlPhase =
  'lobby' | 'countdown' | 'playing' | 'round_end' | 'match_end';

/** Inimigo escondido em arbusto simplesmente não vem na lista; abatido vem com `alive: false`. */
export interface BrawlPlayerSnap {
  slot: number;
  x: number;
  z: number;
  /** Para onde olha, em radianos: atan2(x, z). */
  rot: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** Dentro de um arbusto (para desenhar translúcido no próprio time). */
  inBush: boolean;
  /** No ar, no salto do titan: 0 a 1; null no chão. */
  leap: number | null;
  cubes: number;
  /** Segundos até voltar (só brawl_ball). */
  respawnIn: number;
  /** Só do próprio jogador e do time: munição (fração = recarga) e barra de super (0 a 100). */
  ammo?: number;
  super?: number;
}

export interface BrawlProjectileSnap {
  id: number;
  slot: number;
  kind: BrawlProjectileKind;
  x: number;
  z: number;
  vx: number;
  vz: number;
  r: number;
}
export type BrawlProjectileKind =
  'pellet' | 'super_pellet' | 'spark' | 'wave' | 'turret_shot';

export interface BrawlTurretSnap {
  id: number;
  slot: number;
  x: number;
  z: number;
  rot: number;
  hp: number;
  maxHp: number;
}

export interface BrawlBallSnap {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Quem carrega; desenhe a bola à frente dele. */
  holder: number | null;
}

export interface BrawlSnapshot {
  tick: number;
  phase: BrawlPhase;
  /** Segundos que faltam: da fase, do tempo de jogo (bola) ou até a nuvem fechar toda. */
  timer: number;
  /** Prorrogação com gol de ouro. */
  overtime: boolean;
  round: number;
  /** Raio seguro a partir do centro (0, 0); null no brawl_ball. */
  stormRadius: number | null;
  /** Último `seq` aplicado do destinatário. */
  lastProcessedSeq: number;
  players: BrawlPlayerSnap[];
  projectiles: BrawlProjectileSnap[];
  turrets: BrawlTurretSnap[];
  powerCubes: { id: number; x: number; z: number }[];
  ball: BrawlBallSnap | null;
  /** Rodadas (knockout) ou gols (brawl_ball) de A e B; [0, 0] no solo. */
  score: [number, number];
  /** Sobe a cada bloco quebrado; as mudanças vêm em `wall_break` e `round_start`. */
  mapVersion: number;
}

export interface BrawlMatchStart {
  mySlot: number;
  mode: BrawlMode;
  teamSize: BrawlTeamSize;
  /** Mapa como está agora (quem reconecta já recebe os blocos quebrados). */
  mapData: BrawlMapData;
  initialSnapshot: BrawlSnapshot;
  heroesConfig: Record<BrawlHeroId, BrawlHeroConfig>;
}

export type BrawlHitTarget =
  | { kind: 'player'; slot: number }
  | { kind: 'turret'; id: number }
  | { kind: 'crate'; tile: number };

/** Acontecimentos para efeitos e sons. Entrega garantida e em ordem, ao contrário do snapshot. */
export type BrawlEvent =
  | {
      type: 'attack';
      slot: number;
      heroId: BrawlHeroId;
      x: number;
      z: number;
      rot: number;
    }
  | {
      type: 'hit';
      /** null = nuvem tóxica. */
      by: number | null;
      target: BrawlHitTarget;
      damage: number;
      x: number;
      z: number;
    }
  | { type: 'kill'; by: number | null; slot: number; x: number; z: number }
  | {
      type: 'wall_break';
      /** Índices em `rows`: linha * largura + coluna. Todos viram chão. */
      tiles: number[];
      mapVersion: number;
    }
  | {
      type: 'super_used';
      slot: number;
      heroId: BrawlHeroId;
      x: number;
      z: number;
      rot: number;
    }
  /** Fim do salto do titan. */
  | { type: 'super_land'; slot: number; x: number; z: number; radius: number }
  | { type: 'heal'; by: number; slot: number; amount: number }
  | { type: 'cube_taken'; slot: number; id: number }
  | { type: 'turret_down'; id: number; x: number; z: number }
  | { type: 'ball_kick'; slot: number; power: boolean }
  | {
      type: 'goal';
      /** Time que marcou. */
      team: number;
      /** Último a tocar; pode ser do outro time (gol contra). */
      by: number | null;
      score: [number, number];
    }
  /** Começo da contagem de cada rodada ou saída de bola. `rows` = mapa inteiro de novo. */
  | { type: 'round_start'; round: number; rows: string[]; mapVersion: number }
  | {
      type: 'round_end';
      round: number;
      winner: number;
      score: [number, number];
    }
  | { type: 'overtime' }
  | { type: 'respawn'; slot: number };

export interface BrawlPlayerStats {
  slot: number;
  kills: number;
  deaths: number;
  damage: number;
  healing: number;
  goals: number;
  cubes: number;
}

export interface BrawlPlacement {
  slot: number;
  team: number;
  /** 1 = melhor; no time todos dividem o lugar. Empate no brawl_ball = todos em 1. */
  placement: number;
  userId: string;
  name: string;
  heroId: BrawlHeroId;
  isBot: boolean;
}

export interface BrawlMatchEnd {
  /** Time vencedor (no solo, o slot); null = empate, só no brawl_ball. */
  winner: number | null;
  score: [number, number];
  placements: BrawlPlacement[];
  stats: BrawlPlayerStats[];
  /** Sala pública = true; privada = false (não vale moedas nem ranking). */
  rankedEligible: boolean;
}

export type BrawlRemovedReason = 'left' | 'expired' | 'no_rematch';

export interface BrawlServerEventPayloads {
  [BrawlServerEvents.ROOM_STATE]: BrawlRoomState;
  [BrawlServerEvents.MATCH_START]: BrawlMatchStart;
  [BrawlServerEvents.SNAPSHOT]: BrawlSnapshot;
  [BrawlServerEvents.EVENT]: BrawlEvent;
  [BrawlServerEvents.MATCH_END]: BrawlMatchEnd;
  [BrawlServerEvents.REMOVED]: { code: string; reason: BrawlRemovedReason };
}
