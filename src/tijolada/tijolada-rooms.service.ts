import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  TIJO_SEATS,
  TIJO_TEAM_SIZE,
  TIJO_TICK_MS,
  TijoServerEvents,
  DEFAULT_TIJO_RULES,
  tijoTeamOf,
  type TijoFrame,
  type TijoInput,
  type TijoLeftReason,
  type TijoMatchResult,
  type TijoPublicRoom,
  type TijoRoomPhase,
  type TijoRoomState,
  type TijoRules,
  type TijoSeatPlayer,
  type TijoServerEventName,
  type TijoServerEventPayloads,
  type TijoSnapshot,
  minStake,
  stakeLevel,
} from '../contracts';
import { ArenaService } from '../arena/arena.service';
import { MatchTracker, rankSeats } from '../arena/match-tracker';
import { DomainError } from '../core/domain-error';
import { RANDOM_INT, type RandomInt } from '../core/random';
import { DRAW_TIMER, type DrawTimer } from '../game/draw-timer';
import { generateRoomCode } from '../rooms/room-code';
import {
  TIJOLADA_PUBLISHER,
  type TijoladaPublisher,
} from './tijolada-publisher';
import { TijoMatch, type TijoKill } from './engine/match';

export interface TijoladaConfig {
  /** Quanto tempo o lugar de quem caiu fica reservado. */
  reconnectGraceMs: number;
  /** Limite de salas em memória. */
  maxRooms: number;
  /** Relógio dos prazos (injetável nos testes). */
  now?: () => number;
}
export const TIJOLADA_CONFIG = Symbol('TIJOLADA_CONFIG');

/** Identidade vem do token verificado; apelido/personagem do perfil salvo. */
export interface TijoPlayer {
  userId: string;
  nickname: string;
  character: string | null;
}

interface SeatState extends TijoPlayer {
  bot: boolean;
  ready: boolean;
  /** Entrou com a partida andando: joga, mas ela não vale moedas para ele. */
  late: boolean;
  sockets: Set<string>;
  reconnectDeadline: number | null;
  expiryTimer: unknown;
}

/** Engasgo maior que isto não é compensado: o jogo só continua dali. */
const MAX_CATCH_UP = 6;

interface Room {
  code: string;
  hostId: string;
  isPublic: boolean;
  /** Aposta de cada jogador (Arena); só muda no lobby. */
  stake: number;
  rules: TijoRules;
  phase: TijoRoomPhase;
  seats: (SeatState | null)[];
  match: TijoMatch | null;
  /** Lugares de quem começou a partida e saiu (perdem mesmo que outro sente ali). */
  left: Set<number>;
  /** Último quadro enviado, repetido (sem eventos) para quem reconecta. */
  lastFrame: TijoFrame | null;
  result: TijoMatchResult | null;
  /** Só humanos; com CPU na mesa a Arena liquida como partida contra a CPU (sem ranking). */
  tracker: MatchTracker | null;
  seq: number;
  version: number;
  tickTimer: unknown;
  /** Hora em que o próximo tick devia rodar. */
  tickDue: number;
  botCount: number;
}

type Announcement = {
  [E in TijoServerEventName]: {
    event: E;
    payload: Omit<TijoServerEventPayloads[E], 'seq'>;
  };
}[TijoServerEventName];

/** Uma por lugar da mesa. */
const CPU_NAMES = [
  'Zé Pino',
  'Tijolinho',
  'Dona Laje',
  'Rebite',
  'Cimentão',
  'Encaixe',
  'Seu Prumo',
  'Betoneira',
  'Azulejo',
  'Andaime',
];

const teamSeats = (team: number) =>
  Array.from({ length: TIJO_TEAM_SIZE }, (_, i) => team * TIJO_TEAM_SIZE + i);

/**
 * Salas da Tijolada em memória, autoritativas. Todo método é síncrono, então dois
 * eventos nunca se intercalam dentro de uma sala.
 *
 * Mesma política do Futebol de Botão, com uma diferença: dá para entrar com a partida andando
 * (no lugar de uma CPU ou num lugar vago); quem entra assim joga sem apostar nem pontuar.
 * - uma sala por usuário; quem volta recebe o mesmo lugar (e o mesmo time);
 * - quem cai fica com o lugar por `reconnectGraceMs` (o boneco fica parado no mapa). Depois,
 *   ou ao sair, está fora: no lobby o lugar vaga; na partida o boneco some e, se o time ficar
 *   vazio, o outro vence por W.O.;
 * - CPU entra a pedido do anfitrião e nunca segura a sala viva;
 * - o anfitrião passa para um humano conectado; a sala some quando o último humano sai.
 * Nada é persistido: reiniciar o servidor derruba as salas.
 */
@Injectable()
export class TijoladaRoomsService implements OnModuleDestroy {
  private readonly rooms = new Map<string, Room>();
  private readonly userRoom = new Map<string, string>();

  constructor(
    @Inject(TIJOLADA_PUBLISHER) private readonly publisher: TijoladaPublisher,
    @Inject(TIJOLADA_CONFIG) private readonly config: TijoladaConfig,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
    @Inject(DRAW_TIMER) private readonly timer: DrawTimer,
    private readonly arena: ArenaService,
  ) {}

  private now(): number {
    return (this.config.now ?? Date.now)();
  }

  private rand = (): number => this.random(0, 1_000_000) / 1_000_000;

  roomOf(userId: string): string | undefined {
    return this.userRoom.get(userId);
  }

  create(player: TijoPlayer, socketId: string, isPublic = true): TijoSnapshot {
    this.assertFree(player.userId);
    if (this.rooms.size >= this.config.maxRooms)
      throw new DomainError(
        'INVALID_STATE',
        'Muitas salas abertas agora. Tente daqui a pouco',
      );
    let code: string;
    do code = generateRoomCode(this.random);
    while (this.rooms.has(code));
    const room: Room = {
      code,
      hostId: player.userId,
      isPublic,
      stake: minStake('TIJOLADA'),
      rules: { ...DEFAULT_TIJO_RULES },
      phase: 'LOBBY',
      seats: Array.from({ length: TIJO_SEATS }, () => null),
      match: null,
      left: new Set(),
      lastFrame: null,
      result: null,
      tracker: null,
      seq: 0,
      version: 0,
      tickTimer: undefined,
      tickDue: 0,
      botCount: 0,
    };
    room.seats[0] = this.newSeat(player, socketId);
    this.rooms.set(code, room);
    this.userRoom.set(player.userId, code);
    this.publish(room, []);
    return this.snapshot(room, player.userId);
  }

  join(code: string, player: TijoPlayer, socketId: string): TijoSnapshot {
    const current = this.userRoom.get(player.userId);
    if (current && current !== code) this.assertFree(player.userId);
    const room = this.rooms.get(code);
    if (!room) throw new DomainError('NOT_FOUND', 'Sala não encontrada');

    const seat = this.seatOf(room, player.userId);
    const out: Announcement[] = [];
    if (seat !== null) {
      // Mesmo usuário de novo (reconexão ou outra aba): nunca um segundo lugar.
      const state = room.seats[seat]!;
      state.sockets.add(socketId);
      room.match?.resetInput(seat);
      if (state.reconnectDeadline !== null) {
        this.timer.clear(state.expiryTimer);
        state.reconnectDeadline = null;
        state.expiryTimer = undefined;
        out.push({ event: 'tijolada:player_reconnected', payload: { seat } });
      }
    } else {
      if (room.phase === 'FINISHED')
        throw new DomainError(
          'GAME_IN_PROGRESS',
          'A partida acabou de terminar. Tente de novo em instantes',
        );
      const late = room.phase === 'PLAYING';
      const free = this.openSeat(room);
      if (free === null)
        throw new DomainError('ROOM_FULL', 'A sala está cheia');
      const bot = room.seats[free];
      if (bot)
        out.push({
          event: 'tijolada:player_left',
          payload: { seat: free, userId: bot.userId, reason: 'removed' },
        });
      room.seats[free] = { ...this.newSeat(player, socketId), late };
      this.userRoom.set(player.userId, code);
      if (late) {
        // Entra antes de tirar a CPU: o time nunca fica vazio no meio da troca.
        room.match!.replace(free);
      }
      out.push({
        event: 'tijolada:player_joined',
        payload: { player: this.seatView(room, free)! },
      });
    }
    this.ensureConnectedHost(room);
    this.publish(room, out);
    return this.snapshot(room, player.userId);
  }

  /** Salas públicas que ainda aceitam gente (no lobby ou jogando), as mais cheias primeiro. */
  listPublic(): TijoPublicRoom[] {
    const out: TijoPublicRoom[] = [];
    for (const room of this.rooms.values()) {
      const humans = room.seats.filter((s) => s && !s.bot).length;
      if (!room.isPublic || room.phase === 'FINISHED' || humans >= TIJO_SEATS)
        continue;
      const host = room.seats.find((s) => s?.userId === room.hostId)!;
      out.push({
        code: room.code,
        hostNickname: host.nickname,
        hostCharacter: host.character,
        stake: room.stake,
        playing: room.phase === 'PLAYING',
        humans,
        bots: room.seats.filter((s) => s?.bot).length,
        rules: { ...room.rules },
      });
    }
    return out.sort((a, b) => b.humans - a.humans);
  }

  /** Aposta da próxima partida; só no lobby. Com valor novo, todo mundo confirma de novo. */
  setStake(userId: string, stake: number): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'LOBBY');
    if (room.hostId !== userId)
      throw new DomainError('NOT_HOST', 'Só o anfitrião muda a aposta');
    if (!stakeLevel('TIJOLADA', stake))
      throw new DomainError(
        'INVALID_PAYLOAD',
        'Aposta inválida para este jogo',
      );
    if (room.stake === stake) return;
    room.stake = stake;
    for (const s of room.seats) if (s && !s.bot) s.ready = false;
    this.publish(room, []);
  }

  /** Aposta que quem chega precisa cobrir; null = já tem lugar aqui (reconexão), a mesa não existe ou a partida já anda (não aposta). */
  stakeToJoin(code: string, userId: string): number | null {
    const room = this.rooms.get(code);
    if (!room || room.phase !== 'LOBBY') return null;
    if (this.seatOf(room, userId) !== null) return null;
    return room.stake;
  }

  /** Quem aposta se a partida começar agora: os humanos sentados (com CPU não vale nada). */
  stakeCheck(userId: string): { stake: number; userIds: string[] } {
    const room = this.requireRoom(userId);
    if (room.seats.some((s) => s?.bot))
      return { stake: room.stake, userIds: [] };
    const userIds = room.seats.flatMap((s) => (s && !s.bot ? [s.userId] : []));
    return { stake: room.stake, userIds: userIds.length >= 2 ? userIds : [] };
  }

  setVisibility(userId: string, isPublic: boolean): void {
    const room = this.requireHost(userId, 'Só o anfitrião muda a visibilidade');
    room.isPublic = isPublic;
    this.publish(room, []);
  }

  setRules(userId: string, rules: TijoRules): void {
    const room = this.requireHost(userId, 'Só o anfitrião muda as regras');
    this.requirePhase(room, 'LOBBY');
    room.rules = { ...rules };
    this.publish(room, []);
  }

  /** Vai para o primeiro lugar livre do outro time. */
  setTeam(userId: string, team: number): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'LOBBY');
    const seat = this.seatOf(room, userId)!;
    if (tijoTeamOf(seat) === team) return;
    const free = this.freeSeat(room, team);
    if (free === null)
      throw new DomainError('ROOM_FULL', 'Esse time está completo');
    room.seats[free] = room.seats[seat];
    room.seats[seat] = null;
    this.publish(room, []);
  }

  /** Uma CPU, ou (com `fill`) CPU em todos os lugares vagos. */
  addBot(userId: string, team?: number, fill = false): void {
    const room = this.requireHost(userId, 'Só o anfitrião chama a CPU');
    this.requirePhase(room, 'LOBBY');
    const out: Announcement[] = [];
    do {
      const free = this.freeSeat(room, team ?? this.smallerTeam(room));
      if (free === null) {
        if (out.length) break;
        throw new DomainError(
          'ROOM_FULL',
          team === undefined ? 'A sala está cheia' : 'Esse time está completo',
        );
      }
      const used = new Set(room.seats.map((s) => s?.nickname));
      room.seats[free] = {
        userId: `cpu:${++room.botCount}`,
        nickname: CPU_NAMES.find((n) => !used.has(n))!,
        character: null,
        bot: true,
        ready: true,
        late: false,
        sockets: new Set(),
        reconnectDeadline: null,
        expiryTimer: undefined,
      };
      out.push({
        event: 'tijolada:player_joined',
        payload: { player: this.seatView(room, free)! },
      });
    } while (fill);
    this.publish(room, out);
  }

  removeBot(userId: string, seat: number): void {
    const room = this.requireHost(userId, 'Só o anfitrião tira a CPU');
    this.requirePhase(room, 'LOBBY');
    const bot = room.seats[seat];
    if (!bot?.bot)
      throw new DomainError('INVALID_STATE', 'Esse lugar não é da CPU');
    room.seats[seat] = null;
    this.publish(room, [
      {
        event: 'tijolada:player_left',
        payload: { seat, userId: bot.userId, reason: 'removed' },
      },
    ]);
  }

  sync(userId: string): TijoSnapshot {
    return this.snapshot(this.requireRoom(userId), userId);
  }

  leave(userId: string): string {
    const room = this.requireRoom(userId);
    this.removePlayer(room, userId, 'left');
    return room.code;
  }

  /** Um socket fechou. Só o último socket do usuário abre a janela de reconexão. */
  disconnect(userId: string, socketId: string): void {
    const code = this.userRoom.get(userId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return;
    const seat = this.seatOf(room, userId)!;
    const state = room.seats[seat]!;
    if (!state.sockets.delete(socketId) || state.sockets.size > 0) return;
    state.reconnectDeadline = this.now() + this.config.reconnectGraceMs;
    state.expiryTimer = this.timer.set(() => {
      if (this.rooms.get(room.code) !== room) return;
      if (this.seatOf(room, userId) === null) return;
      this.removePlayer(room, userId, 'expired');
    }, this.config.reconnectGraceMs);
    this.ensureConnectedHost(room);
    this.publish(room, [
      {
        event: 'tijolada:player_disconnected',
        payload: { seat, reconnectDeadline: state.reconnectDeadline },
      },
    ]);
  }

  setReady(userId: string, ready: boolean): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'LOBBY');
    room.seats[this.seatOf(room, userId)!]!.ready = ready;
    this.publish(room, []);
  }

  start(userId: string): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'LOBBY');
    if (room.hostId !== userId)
      throw new DomainError('NOT_HOST', 'Só o anfitrião inicia a partida');
    if (!this.enough(room))
      throw new DomainError(
        'NOT_ENOUGH_PLAYERS',
        room.rules.mode === 'ffa'
          ? 'Precisa de pelo menos 2 jogadores (chame a CPU)'
          : 'Cada time precisa de pelo menos 1 jogador (chame a CPU)',
      );
    const seated = room.seats.filter((s): s is SeatState => s !== null);
    if (seated.some((s) => s.reconnectDeadline !== null))
      throw new DomainError('INVALID_STATE', 'Espere todo mundo se reconectar');
    if (seated.some((s) => !s.ready))
      throw new DomainError('INVALID_STATE', 'Todos precisam estar prontos');
    room.phase = 'PLAYING';
    room.result = null;
    room.left.clear();
    room.tracker = new MatchTracker(
      room.seats.flatMap((s, i) =>
        s && !s.bot ? [{ seat: i, userId: s.userId }] : [],
      ),
      this.now(),
      room.seats.filter((s) => s?.bot).length,
    );
    const match = new TijoMatch(
      room.seats.flatMap((s, seat) => (s ? [{ seat, bot: s.bot }] : [])),
      room.rules,
      this.rand,
    );
    room.match = match;
    room.lastFrame = match.frame();
    this.publish(room, [{ event: 'tijolada:match_started', payload: {} }]);
    this.sendFrame(room, match);
    this.scheduleTick(room, match);
  }

  /** De volta ao lobby com os mesmos lugares; todo mundo confirma de novo. */
  rematch(userId: string): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'FINISHED');
    room.phase = 'LOBBY';
    room.match = null;
    room.lastFrame = null;
    room.result = null;
    for (const s of room.seats)
      if (s) {
        s.late = false;
        if (!s.bot) s.ready = false;
      }
    this.publish(room, []);
  }

  buy(userId: string, items: readonly string[]): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'PLAYING');
    const problem = room.match!.buy(this.seatOf(room, userId)!, items);
    if (problem) throw new DomainError('INVALID_STATE', problem);
  }

  /** Comando do próximo tick; ignorado fora da partida. */
  input(userId: string, input: TijoInput): void {
    const code = this.userRoom.get(userId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room?.match || room.phase !== 'PLAYING') return;
    room.match.pushInput(this.seatOf(room, userId)!, input);
  }

  onModuleDestroy(): void {
    for (const room of this.rooms.values()) this.clearTimers(room);
    this.rooms.clear();
    this.userRoom.clear();
  }

  /**
   * Timer encadeado sempre atrasa um pouco e o jogo rodaria abaixo de 30 Hz, enchendo a fila de comandos
   * de quem joga. Aqui o próximo tick é marcado pela hora em que o anterior devia ter rodado.
   */
  private scheduleTick(room: Room, match: TijoMatch): void {
    const now = this.now();
    let late = now - room.tickDue;
    if (late < -TIJO_TICK_MS / 2 || late > TIJO_TICK_MS * MAX_CATCH_UP)
      late = 0;
    room.tickDue = now - late + TIJO_TICK_MS;
    room.tickTimer = this.timer.set(
      () => {
        room.tickTimer = undefined;
        if (this.rooms.get(room.code) !== room || room.match !== match) return;
        this.tick(room, match);
      },
      Math.max(0, TIJO_TICK_MS - late),
    );
  }

  /** Para cada humano: o mundo e o próprio estado. */
  private sendFrame(room: Room, match: TijoMatch): void {
    room.lastFrame = match.frame();
    const frame = room.lastFrame;
    room.seats.forEach((s, seat) => {
      if (!s || s.bot || s.sockets.size === 0) return;
      const me = match.me(seat);
      if (me) this.publisher.frame(s.userId, { ...frame, me });
    });
  }

  /** Confiável, ao contrário dos quadros: alimenta a lista de eliminações. */
  private announceKills(room: Room, kills: TijoKill[]): void {
    for (const kill of kills)
      this.publisher.toRoom(room.code, TijoServerEvents.KILL, {
        seq: ++room.seq,
        ...kill,
      });
  }

  private tick(room: Room, match: TijoMatch): void {
    match.tick();
    // Atrasou mais de um tick: roda os que faltam e manda um quadro só (o segundo volátil seria descartado).
    while (
      !match.result &&
      room.tickDue + TIJO_TICK_MS <= this.now() &&
      this.now() - room.tickDue <= TIJO_TICK_MS * MAX_CATCH_UP
    ) {
      room.tickDue += TIJO_TICK_MS;
      match.tick();
    }
    this.sendFrame(room, match);
    this.announceKills(room, match.drainKills());
    if (match.result) this.finish(room, match, []);
    else this.scheduleTick(room, match);
  }

  private finish(room: Room, match: TijoMatch, out: Announcement[]): void {
    this.timer.clear(room.tickTimer);
    room.tickTimer = undefined;
    room.phase = 'FINISHED';
    room.result = {
      mode: room.rules.mode,
      winner: match.result!.winner,
      score: [match.score[0], match.score[1]],
      table: match.table().map((row) => ({
        ...row,
        nickname: room.seats[row.seat]?.nickname ?? '?',
        bot: room.seats[row.seat]?.bot ?? false,
      })),
      walkover: match.result!.walkover,
    };
    out.push({ event: 'tijolada:match_over', payload: { ...room.result } });
    this.settle(room, room.result);
    this.publish(room, out);
  }

  /**
   * Moedas e ranking só de quem começou a partida. Times: o campeão divide o pote. Todos contra
   * todos: por eliminações; se quem venceu entrou no meio, o melhor dos que começaram leva.
   */
  private settle(room: Room, result: TijoMatchResult): void {
    const tracker = room.tracker;
    room.tracker = null;
    if (!tracker) return;
    const seats = tracker.seatList();
    let winners: number[];
    let scoreOf: (seat: number) => number = () => 0;
    if (result.mode === 'team')
      winners = seats.filter((s) => tijoTeamOf(s) === result.winner);
    else {
      const order = result.table.map((r) => r.seat);
      scoreOf = (seat) =>
        room.left.has(seat) || !order.includes(seat)
          ? -1
          : order.length - order.indexOf(seat);
      const best = seats
        .filter((s) => scoreOf(s) >= 0)
        .sort((a, b) => scoreOf(b) - scoreOf(a))[0];
      const first = tracker.cpuPlayers > 0 ? result.winner : best;
      winners = seats.filter((s) => s === first && !room.left.has(s));
    }
    const placeOf = rankSeats(seats, scoreOf, new Set(winners));
    void this.arena.settleSafe({
      matchId: tracker.matchId,
      game: 'TIJOLADA',
      stake: room.stake,
      durationMs: tracker.durationMs(this.now()),
      participants: tracker.participants(placeOf),
      cpuPlayers: tracker.cpuPlayers,
    });
  }

  private removePlayer(
    room: Room,
    userId: string,
    reason: TijoLeftReason,
  ): void {
    const seat = this.seatOf(room, userId)!;
    const state = room.seats[seat]!;
    this.timer.clear(state.expiryTimer);
    room.seats[seat] = null;
    this.userRoom.delete(userId);
    this.publisher.removeFromRoom(userId, room.code);
    if (room.phase === 'PLAYING' && !state.late) {
      room.tracker?.markLeft(seat);
      room.left.add(seat);
    }
    room.match?.remove(seat);

    if (!room.seats.some((s) => s && !s.bot)) {
      this.clearTimers(room);
      this.rooms.delete(room.code);
      this.publisher.publicRoomsChanged(() => this.listPublic());
      return;
    }
    if (room.hostId === userId) {
      const humans = room.seats.filter((s): s is SeatState => !!s && !s.bot);
      room.hostId = (
        humans.find((s) => s.sockets.size > 0) ?? humans[0]
      ).userId;
    }
    const out: Announcement[] = [
      { event: 'tijolada:player_left', payload: { seat, userId, reason } },
    ];
    // Time vazio no meio da partida: o outro leva por W.O. na hora.
    if (room.phase === 'PLAYING' && room.match?.result) {
      this.finish(room, room.match, out);
      return;
    }
    this.publish(room, out);
  }

  /** Mantém o anfitrião com um humano que consegue apertar "iniciar". */
  private ensureConnectedHost(room: Room): void {
    const host = room.seats.find((s) => s?.userId === room.hostId);
    if (host && host.sockets.size > 0) return;
    const next = room.seats.find((s) => s && !s.bot && s.sockets.size > 0);
    if (next) room.hostId = next.userId;
  }

  /** Anúncios primeiro (com seq), depois o estado da sala. */
  private publish(room: Room, out: Announcement[]): void {
    for (const a of out)
      this.publisher.toRoom(room.code, a.event, {
        seq: ++room.seq,
        ...a.payload,
      });
    room.version++;
    this.publisher.publicRoomsChanged(() => this.listPublic());
    this.publisher.toRoom(
      room.code,
      TijoServerEvents.STATE,
      this.publicState(room),
    );
  }

  private publicState(room: Room): TijoRoomState {
    const seated = room.seats.filter((s) => s !== null);
    const ready =
      this.enough(room) &&
      seated.every((s) => s.ready && s.reconnectDeadline === null);
    return {
      code: room.code,
      version: room.version,
      hostId: room.hostId,
      isPublic: room.isPublic,
      stake: room.stake,
      rules: { ...room.rules },
      phase: room.phase,
      lobbyStatus:
        room.phase === 'LOBBY'
          ? ready
            ? 'READY_TO_START'
            : 'WAITING_PLAYERS'
          : null,
      seats: room.seats.map((_, i) => this.seatView(room, i)),
      result: room.result,
    };
  }

  private seatView(room: Room, seat: number): TijoSeatPlayer | null {
    const s = room.seats[seat];
    if (!s) return null;
    return {
      seat,
      userId: s.userId,
      nickname: s.nickname,
      character: s.character,
      bot: s.bot,
      ready: s.ready,
      connected: s.reconnectDeadline === null,
      reconnectDeadline: s.reconnectDeadline,
    };
  }

  private snapshot(room: Room, userId: string): TijoSnapshot {
    return {
      state: this.publicState(room),
      mySeat: this.seatOf(room, userId)!,
      frame:
        room.phase === 'PLAYING' && room.lastFrame
          ? { ...room.lastFrame, ev: [] }
          : null,
      late: room.seats[this.seatOf(room, userId)!]!.late,
    };
  }

  private newSeat(player: TijoPlayer, socketId: string): SeatState {
    return {
      ...player,
      bot: false,
      ready: false,
      late: false,
      sockets: new Set([socketId]),
      reconnectDeadline: null,
      expiryTimer: undefined,
    };
  }

  private countTeam(room: Room, team: number): number {
    return teamSeats(team).filter((i) => room.seats[i] !== null).length;
  }

  private enough(room: Room): boolean {
    if (room.rules.mode === 'ffa')
      return room.seats.filter((s) => s !== null).length >= 2;
    return this.countTeam(room, 0) > 0 && this.countTeam(room, 1) > 0;
  }

  /**
   * Lugar para quem chega: vago no time com menos gente ou, com a mesa cheia (ou a partida
   * andando), o de uma CPU do time com menos humanos.
   */
  private openSeat(room: Room): number | null {
    const free = this.freeSeat(room, this.smallerTeam(room));
    const humans = (team: number) =>
      teamSeats(team).filter((i) => room.seats[i] && !room.seats[i].bot).length;
    const order = humans(1) < humans(0) ? [1, 0] : [0, 1];
    const cpu = order
      .flatMap((team) => teamSeats(team))
      .find((i) => room.seats[i]?.bot);
    return (room.phase === 'PLAYING' ? (cpu ?? free) : (free ?? cpu)) ?? null;
  }

  /** Time com menos gente (empate: vermelho). */
  private smallerTeam(room: Room): number {
    return this.countTeam(room, 1) < this.countTeam(room, 0) ? 1 : 0;
  }

  /** Primeiro lugar livre do time, ou null se estiver completo. */
  private freeSeat(room: Room, team: number): number | null {
    const free = teamSeats(team).find((i) => room.seats[i] === null);
    return free ?? null;
  }

  private seatOf(room: Room, userId: string): number | null {
    const i = room.seats.findIndex((s) => s?.userId === userId);
    return i < 0 ? null : i;
  }

  private assertFree(userId: string): void {
    const code = this.userRoom.get(userId);
    if (code)
      throw new DomainError(
        'INVALID_STATE',
        `Você já está na sala ${code}. Saia dela antes`,
      );
  }

  private requireRoom(userId: string): Room {
    const code = this.userRoom.get(userId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room)
      throw new DomainError('NOT_IN_ROOM', 'Você não está em uma sala');
    return room;
  }

  private requireHost(userId: string, message: string): Room {
    const room = this.requireRoom(userId);
    if (room.hostId !== userId) throw new DomainError('NOT_HOST', message);
    return room;
  }

  private requirePhase(room: Room, phase: TijoRoomPhase): void {
    if (room.phase !== phase)
      throw new DomainError('INVALID_STATE', 'Ação indisponível agora');
  }

  private clearTimers(room: Room): void {
    this.timer.clear(room.tickTimer);
    for (const s of room.seats) if (s) this.timer.clear(s.expiryTimer);
  }
}
