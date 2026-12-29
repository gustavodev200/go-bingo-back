import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ArenaService } from '../arena/arena.service';
import { MatchTracker, rankSeats } from '../arena/match-tracker';
import { cpuUserId } from '../arena/cpu';
import {
  BRAWL_CODE_LENGTH,
  BRAWL_HERO_IDS,
  BRAWL_HEROES,
  BRAWL_MAPS,
  BRAWL_SOLO_DEFAULT_SLOTS,
  BRAWL_TICK_MS,
  BrawlServerEvents,
  brawlMapsFor,
  ROOM_CODE_ALPHABET,
  type BrawlCreatePayload,
  type BrawlEvent,
  type BrawlHeroId,
  type BrawlInput,
  type BrawlJoined,
  type BrawlJoinPayload,
  type BrawlMapId,
  type BrawlMatchEnd,
  type BrawlMatchStart,
  type BrawlMode,
  type BrawlRemovedReason,
  type BrawlRoomState,
  type BrawlSettingsPayload,
  type BrawlSlot,
  type BrawlTeamSize,
  type BrawlVisibility,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { RANDOM_INT, type RandomInt } from '../core/random';
import { DRAW_TIMER, type DrawTimer } from '../game/draw-timer';
import {
  ARENA_BRAWL_PUBLISHER,
  type ArenaBrawlPublisher,
} from './arena-brawl.publisher';
import { ArenaEngine } from './arena-engine';

export interface ArenaBrawlConfig {
  /** Quanto tempo o personagem de quem caiu espera (jogando como CPU). */
  reconnectGraceMs: number;
  /** Espera por gente na partida pública antes de completar com CPU. */
  fillMs: number;
  /** Limite de salas em memória. */
  maxRooms: number;
  /** Relógio dos prazos (injetável nos testes). */
  now?: () => number;
}
export const ARENA_BRAWL_CONFIG = Symbol('ARENA_BRAWL_CONFIG');

/** Identidade vem do token verificado; nome e personagem, do perfil salvo. */
export interface BrawlUser {
  userId: string;
  nickname: string;
  character: string | null;
}

/** Tudo que quem (re)conecta precisa para desenhar a tela certa. */
export interface BrawlResume extends BrawlJoined {
  matchStart: BrawlMatchStart | null;
  matchEnd: BrawlMatchEnd | null;
}

interface Seat extends BrawlUser {
  heroId: BrawlHeroId;
  bot: boolean;
  sockets: Set<string>;
  reconnectDeadline: number | null;
  expiryTimer: unknown;
  wantsRematch: boolean;
}

interface Room {
  code: string;
  hostId: string;
  visibility: BrawlVisibility;
  mode: BrawlMode;
  teamSize: BrawlTeamSize;
  mapId: BrawlMapId;
  phase: BrawlRoomState['phase'];
  slots: (Seat | null)[];
  engine: ArenaEngine | null;
  end: BrawlMatchEnd | null;
  /** Só em sala pública: privada não vale moedas nem ranking. */
  tracker: MatchTracker | null;
  version: number;
  botCount: number;
  tickTimer: unknown;
  /** Hora em que o próximo tick devia rodar. */
  tickDue: number;
  autoStartAt: number | null;
  autoStartTimer: unknown;
  rematchTimer: unknown;
}

/** Engasgo maior que isto não é compensado: o jogo só continua dali. */
const MAX_CATCH_UP = 6;
/** Pública: depois do primeiro pedido de revanche, quanto os outros têm para aceitar. */
export const REMATCH_WINDOW_MS = 15_000;

const CPU_NAMES = [
  'Trovoada',
  'Pimenta',
  'Cascudo',
  'Foguete',
  'Marreta',
  'Vagalume',
  'Relâmpago',
  'Bigorna',
  'Sanfona',
  'Quebra-Coco',
];

/**
 * Salas do Arena Brawl em memória, autoritativas. Todo método é síncrono, então dois eventos nunca
 * se intercalam dentro de uma sala. Reiniciar o servidor derruba as salas.
 *
 * - um jogador só está em uma sala; quem volta recebe o mesmo lugar;
 * - quem cai no meio da partida é substituído pela CPU por `reconnectGraceMs`; se não voltar (ou se
 *   sair), a CPU fica com o lugar até o fim e a partida conta como abandono;
 * - privada: código de 5 caracteres, o anfitrião configura e inicia;
 * - pública: fila por modo e tamanho; completa com CPU depois de `fillMs`;
 * - a sala some quando o último humano sai.
 */
@Injectable()
export class ArenaBrawlService implements OnModuleDestroy {
  private readonly rooms = new Map<string, Room>();
  private readonly userRoom = new Map<string, string>();

  constructor(
    @Inject(ARENA_BRAWL_PUBLISHER)
    private readonly publisher: ArenaBrawlPublisher,
    @Inject(ARENA_BRAWL_CONFIG) private readonly config: ArenaBrawlConfig,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
    @Inject(DRAW_TIMER) private readonly timer: DrawTimer,
    private readonly arena: ArenaService,
  ) {}

  roomOf(userId: string): string | undefined {
    return this.userRoom.get(userId);
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  // -------------------------------------------------------------------------
  // Entrar e sair
  // -------------------------------------------------------------------------

  create(user: BrawlUser, p: BrawlCreatePayload, socketId: string) {
    this.assertFree(user.userId);
    const room = this.open(user, p);
    return this.sit(room, user, p.heroId, socketId);
  }

  join(user: BrawlUser, p: BrawlJoinPayload, socketId: string): BrawlJoined {
    const current = this.userRoom.get(user.userId);
    if (p.roomCode !== undefined) {
      if (current === p.roomCode) return this.resume(user.userId, socketId)!;
      this.assertFree(user.userId);
      const room = this.rooms.get(p.roomCode);
      if (!room) throw new DomainError('NOT_FOUND', 'Sala não encontrada');
      if (room.phase !== 'lobby')
        throw new DomainError('GAME_IN_PROGRESS', 'A partida já começou');
      return this.sit(room, user, p.heroId, socketId);
    }
    this.assertFree(user.userId);
    const mode = p.mode!;
    const teamSize = p.teamSize!;
    this.assertFormat(mode, teamSize);
    const waiting = [...this.rooms.values()]
      .filter(
        (r) =>
          r.visibility === 'public' &&
          r.phase === 'lobby' &&
          r.mode === mode &&
          r.teamSize === teamSize &&
          this.freeSlot(r) !== null,
      )
      .sort((a, b) => this.humans(b).length - this.humans(a).length)[0];
    const room =
      waiting ??
      this.open(user, {
        mode,
        teamSize,
        visibility: 'public',
        heroId: p.heroId,
      });
    return this.sit(room, user, p.heroId, socketId);
  }

  /** Mesma pessoa de novo (reconexão, recarga ou outra aba); null = não está em sala nenhuma. */
  resume(userId: string, socketId: string): BrawlResume | null {
    const room = this.rooms.get(this.userRoom.get(userId) ?? '');
    if (!room) return null;
    const slot = this.slotOf(room, userId);
    const seat = room.slots[slot]!;
    seat.sockets.add(socketId);
    room.engine?.resetInput(slot);
    if (seat.reconnectDeadline !== null) {
      this.timer.clear(seat.expiryTimer);
      seat.expiryTimer = undefined;
      seat.reconnectDeadline = null;
      room.engine?.setBot(slot, false);
    }
    this.publish(room);
    return {
      room: this.view(room),
      mySlot: slot,
      matchStart: room.phase === 'playing' ? this.matchStart(room, slot) : null,
      matchEnd: room.end,
    };
  }

  leave(userId: string): string {
    const room = this.requireRoom(userId);
    this.removeHuman(room, userId, 'left');
    return room.code;
  }

  /** Um socket fechou. Só o último socket da pessoa abre a janela de reconexão. */
  disconnect(userId: string, socketId: string): void {
    const room = this.rooms.get(this.userRoom.get(userId) ?? '');
    if (!room) return;
    const slot = this.slotOf(room, userId);
    const seat = room.slots[slot]!;
    if (!seat.sockets.delete(socketId) || seat.sockets.size > 0) return;
    seat.reconnectDeadline = this.now() + this.config.reconnectGraceMs;
    seat.expiryTimer = this.timer.set(
      () => this.removeHuman(room, userId, 'expired'),
      this.config.reconnectGraceMs,
    );
    room.engine?.setBot(slot, true);
    this.passHost(room);
    if (this.checkRematch(room)) return;
    this.publish(room);
  }

  // -------------------------------------------------------------------------
  // Lobby
  // -------------------------------------------------------------------------

  selectHero(userId: string, heroId: BrawlHeroId): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'lobby');
    room.slots[this.slotOf(room, userId)]!.heroId = heroId;
    this.publish(room);
  }

  /** Troca de time; com o outro cheio, troca de lugar com uma CPU dele. */
  switchTeam(userId: string, team: 0 | 1, slotIndex?: number): void {
    const room = this.requirePrivateLobby(userId);
    if (room.mode === 'solo_showdown')
      throw new DomainError('INVALID_STATE', 'No solo não há times');
    const mine = this.slotOf(room, userId);
    const from = slotIndex ?? mine;
    if (from !== mine && room.hostId !== userId)
      throw new DomainError('NOT_HOST', 'Só o anfitrião move os outros');
    if (!room.slots[from])
      throw new DomainError('INVALID_STATE', 'Esse lugar está vazio');
    if (this.teamOf(room, from) === team) return;
    const side = room.slots.flatMap((_, i) =>
      this.teamOf(room, i) === team ? [i] : [],
    );
    const to =
      side.find((i) => !room.slots[i]) ?? side.find((i) => room.slots[i]!.bot);
    if (to === undefined)
      throw new DomainError('ROOM_FULL', 'Esse time está completo');
    [room.slots[from], room.slots[to]] = [room.slots[to], room.slots[from]];
    this.publish(room);
  }

  toggleBot(userId: string, slotIndex: number, enabled: boolean): void {
    const room = this.requireHostLobby(userId);
    if (slotIndex >= room.slots.length)
      throw new DomainError('INVALID_PAYLOAD', 'Esse lugar não existe');
    const seat = room.slots[slotIndex];
    if (seat && !seat.bot)
      throw new DomainError('INVALID_STATE', 'Tem uma pessoa nesse lugar');
    if (Boolean(seat) === enabled) return;
    room.slots[slotIndex] = enabled ? this.newBot(room) : null;
    this.publish(room);
  }

  /** Modo, tamanho, mapa e lugares. Gente é reacomodada; CPU que não couber sai. */
  updateSettings(userId: string, p: BrawlSettingsPayload): void {
    const room = this.requireHostLobby(userId);
    const mode = p.mode ?? room.mode;
    const teamSize =
      p.teamSize ??
      (mode === 'solo_showdown' ? 1 : room.teamSize === 1 ? 2 : room.teamSize);
    this.assertFormat(mode, teamSize);
    const mapId =
      p.mapId ?? (mode === room.mode ? room.mapId : this.anyMap(mode));
    this.assertMap(mode, mapId);
    const total =
      mode === 'solo_showdown'
        ? (p.maxPlayers ??
          (room.mode === mode ? room.slots.length : BRAWL_SOLO_DEFAULT_SLOTS))
        : teamSize * 2;
    if (this.humans(room).length > total)
      throw new DomainError(
        'INVALID_STATE',
        'Tem gente demais na sala para esse formato',
      );
    const resized = total !== room.slots.length || teamSize !== room.teamSize;
    room.mode = mode;
    room.teamSize = teamSize;
    room.mapId = mapId;
    if (resized) {
      const seated = room.slots.filter((s) => s !== null);
      const people = seated.filter((s) => !s.bot);
      const bots = seated.filter((s) => s.bot);
      room.slots = Array.from({ length: total }, () => null);
      for (const s of [...people, ...bots]) {
        const free = this.freeSlot(room);
        if (free !== null) room.slots[free] = s;
      }
    }
    this.publish(room);
  }

  start(userId: string): void {
    const room = this.requireHostLobby(userId);
    if (!this.enough(room))
      throw new DomainError(
        'NOT_ENOUGH_PLAYERS',
        room.mode === 'solo_showdown'
          ? 'Precisa de pelo menos 2 jogadores (ligue uma CPU)'
          : 'Cada time precisa de pelo menos 1 jogador (ligue uma CPU)',
      );
    this.begin(room);
  }

  /** Privada: o anfitrião (ou todos juntos) volta ao lobby. Pública: volta à fila quem aceitar. */
  requestRematch(userId: string): void {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'match_end');
    room.slots[this.slotOf(room, userId)]!.wantsRematch = true;
    if (room.visibility === 'private' && room.hostId === userId) {
      this.toLobby(room);
      return;
    }
    if (this.checkRematch(room)) return;
    if (room.visibility === 'public')
      room.rematchTimer ??= this.timer.set(
        () => this.toLobby(room),
        REMATCH_WINDOW_MS,
      );
    this.publish(room);
  }

  /** Comando do próximo tick; ignorado fora da partida. */
  input(userId: string, input: BrawlInput): void {
    const room = this.rooms.get(this.userRoom.get(userId) ?? '');
    if (room?.phase !== 'playing') return;
    room.engine!.pushInput(this.slotOf(room, userId), input);
  }

  onModuleDestroy(): void {
    for (const room of this.rooms.values()) this.clearTimers(room);
    this.rooms.clear();
    this.userRoom.clear();
  }

  // -------------------------------------------------------------------------
  // Partida
  // -------------------------------------------------------------------------

  private begin(room: Room): void {
    this.timer.clear(room.autoStartTimer);
    room.autoStartTimer = undefined;
    room.autoStartAt = null;
    if (room.visibility === 'public')
      // Um de cada vez: o próximo nome precisa ver os que já sentaram.
      room.slots.forEach((s, i) => {
        room.slots[i] = s ?? this.newBot(room);
      });
    room.phase = 'playing';
    room.end = null;
    room.tracker =
      room.visibility === 'public'
        ? new MatchTracker(
            room.slots.flatMap((s, seat) =>
              s && !s.bot ? [{ seat, userId: s.userId }] : [],
            ),
            this.now(),
          )
        : null;
    room.engine = new ArenaEngine({
      mode: room.mode,
      teamSize: room.teamSize,
      map: BRAWL_MAPS[room.mapId],
      players: room.slots.flatMap((s, slot) =>
        s
          ? [
              {
                slot,
                heroId: s.heroId,
                bot: s.bot || s.reconnectDeadline !== null,
              },
            ]
          : [],
      ),
      rand: () => this.random(0, 1_000_000) / 1_000_000,
    });
    this.publish(room);
    room.slots.forEach((s, slot) => {
      if (s && s.sockets.size > 0)
        this.publisher.toUser(
          s.userId,
          BrawlServerEvents.MATCH_START,
          this.matchStart(room, slot),
        );
    });
    this.schedule(room, room.engine);
  }

  private matchStart(room: Room, slot: number): BrawlMatchStart {
    return {
      mySlot: slot,
      mode: room.mode,
      teamSize: room.teamSize,
      mapData: room.engine!.mapNow(),
      initialSnapshot: room.engine!.snapshotFor(slot),
      heroesConfig: BRAWL_HEROES,
    };
  }

  /**
   * Timer encadeado sempre atrasa um pouco e o jogo rodaria abaixo de 20 Hz. O próximo tick é marcado
   * pela hora em que o anterior devia ter rodado.
   */
  private schedule(room: Room, engine: ArenaEngine): void {
    const now = this.now();
    let late = now - room.tickDue;
    if (late < -BRAWL_TICK_MS / 2 || late > BRAWL_TICK_MS * MAX_CATCH_UP)
      late = 0;
    room.tickDue = now - late + BRAWL_TICK_MS;
    room.tickTimer = this.timer.set(
      () => {
        room.tickTimer = undefined;
        if (this.rooms.get(room.code) !== room || room.engine !== engine)
          return;
        this.tick(room, engine);
      },
      Math.max(0, BRAWL_TICK_MS - late),
    );
  }

  private tick(room: Room, engine: ArenaEngine): void {
    const events = new Map<number, BrawlEvent[]>();
    const advance = () => {
      engine.step();
      room.slots.forEach((s, slot) => {
        if (s && s.sockets.size > 0)
          events.set(slot, [
            ...(events.get(slot) ?? []),
            ...engine.eventsFor(slot),
          ]);
      });
    };
    advance();
    // Atrasou mais de um tick: roda os que faltam e manda um snapshot só.
    while (
      !engine.result &&
      room.tickDue + BRAWL_TICK_MS <= this.now() &&
      this.now() - room.tickDue <= BRAWL_TICK_MS * MAX_CATCH_UP
    ) {
      room.tickDue += BRAWL_TICK_MS;
      advance();
    }
    // O snapshot (volátil) vai antes dos eventos: atrás de outro envio o Socket.IO o descartaria.
    for (const [slot, list] of events) {
      const { userId } = room.slots[slot]!;
      this.publisher.snapshot(userId, engine.snapshotFor(slot));
      for (const e of list)
        this.publisher.toUser(userId, BrawlServerEvents.EVENT, e);
    }
    if (engine.result) this.finish(room, engine);
    else this.schedule(room, engine);
  }

  private finish(room: Room, engine: ArenaEngine): void {
    const { winner, score, placements } = engine.result!;
    room.phase = 'match_end';
    room.end = {
      winner,
      score,
      placements: engine.players
        .map((p) => {
          const s = room.slots[p.slot]!;
          return {
            slot: p.slot,
            team: p.team,
            placement: placements.get(p.slot)!,
            userId: s.userId,
            name: s.nickname,
            heroId: s.heroId,
            isBot: s.bot,
          };
        })
        .sort((a, b) => a.placement - b.placement || a.slot - b.slot),
      stats: engine.stats(),
      rankedEligible: room.visibility === 'public',
    };
    this.settle(room, engine);
    room.engine = null;
    this.publisher.toRoom(room.code, BrawlServerEvents.MATCH_END, room.end);
    this.publish(room);
  }

  /**
   * Só partida pública. Havendo humanos em lados opostos, eles disputam moedas e pontos entre si (a CPU
   * só completa a mesa). Sem adversário humano vira partida contra a CPU: agrado fixo, sem ranking.
   */
  private settle(room: Room, engine: ArenaEngine): void {
    const tracker = room.tracker;
    room.tracker = null;
    const { winner, placements } = engine.result!;
    // Empate não paga nem pontua ninguém, como nas Damas.
    if (!tracker || winner === null) return;
    const seats = tracker.seatList();
    const rivals = new Set(seats.map((s) => engine.teamOf(s))).size > 1;
    const best = Math.min(...seats.map((s) => placements.get(s)!));
    const placeOf = rivals
      ? rankSeats(
          seats,
          (s) => -placements.get(s)!,
          new Set(seats.filter((s) => placements.get(s) === best)),
        )
      : (s: number) => placements.get(s)!;
    void this.arena.settleSafe({
      matchId: tracker.matchId,
      game: 'ARENA_BRAWL',
      durationMs: tracker.durationMs(this.now()),
      participants: tracker.participants(placeOf),
      cpuPlayers: rivals ? 0 : engine.players.length - seats.length,
    });
  }

  // -------------------------------------------------------------------------
  // Revanche
  // -------------------------------------------------------------------------

  /** Todos os conectados aceitaram: volta ao lobby. */
  private checkRematch(room: Room): boolean {
    if (room.phase !== 'match_end') return false;
    const online = this.humans(room).filter((s) => s.sockets.size > 0);
    if (online.length === 0 || online.some((s) => !s.wantsRematch))
      return false;
    this.toLobby(room);
    return true;
  }

  private toLobby(room: Room): void {
    this.timer.clear(room.rematchTimer);
    room.rematchTimer = undefined;
    if (room.visibility === 'public') {
      const staying = this.humans(room).some((s) => s.wantsRematch);
      if (!staying) return this.publish(room);
    }
    room.phase = 'lobby';
    room.end = null;
    if (room.visibility === 'public') {
      room.slots = room.slots.map((s) => (s?.bot ? null : s));
      for (const s of this.humans(room))
        if (!s.wantsRematch) this.detach(room, s, 'no_rematch');
      this.passHost(room);
    }
    for (const s of this.humans(room)) s.wantsRematch = false;
    this.afterSeating(room);
  }

  // -------------------------------------------------------------------------
  // Salas e lugares
  // -------------------------------------------------------------------------

  private open(host: BrawlUser, p: BrawlCreatePayload): Room {
    this.assertFormat(p.mode, p.teamSize);
    if (this.rooms.size >= this.config.maxRooms)
      throw new DomainError(
        'INVALID_STATE',
        'Muitas salas abertas agora. Tente daqui a pouco',
      );
    const mapId = p.mapId ?? this.anyMap(p.mode);
    this.assertMap(p.mode, mapId);
    let code: string;
    do code = this.newCode();
    while (this.rooms.has(code));
    const room: Room = {
      code,
      hostId: host.userId,
      visibility: p.visibility,
      mode: p.mode,
      teamSize: p.teamSize,
      mapId,
      phase: 'lobby',
      slots: Array.from(
        {
          length:
            p.mode === 'solo_showdown'
              ? (p.maxPlayers ?? BRAWL_SOLO_DEFAULT_SLOTS)
              : p.teamSize * 2,
        },
        () => null,
      ),
      engine: null,
      end: null,
      tracker: null,
      version: 0,
      botCount: 0,
      tickTimer: undefined,
      tickDue: 0,
      autoStartAt: null,
      autoStartTimer: undefined,
      rematchTimer: undefined,
    };
    this.rooms.set(code, room);
    return room;
  }

  private sit(
    room: Room,
    user: BrawlUser,
    heroId: BrawlHeroId,
    socketId: string,
  ): BrawlJoined {
    // Privada cheia de CPU ainda recebe gente: a pessoa toma o lugar de uma.
    const free =
      this.freeSlot(room) ?? room.slots.findIndex((s) => s?.bot ?? false);
    if (free < 0) throw new DomainError('ROOM_FULL', 'A sala está cheia');
    room.slots[free] = {
      ...user,
      heroId,
      bot: false,
      sockets: new Set([socketId]),
      reconnectDeadline: null,
      expiryTimer: undefined,
      wantsRematch: false,
    };
    this.userRoom.set(user.userId, room.code);
    this.passHost(room);
    // O estado do ack vem depois: com a sala completa a partida já começou.
    this.afterSeating(room);
    return { room: this.view(room), mySlot: free };
  }

  /** Pública: começa na hora se encheu, ou marca o prazo para completar com CPU. */
  private afterSeating(room: Room): void {
    if (room.visibility === 'public') {
      if (room.slots.every((s) => s !== null)) {
        this.begin(room);
        return;
      }
      if (room.autoStartAt === null) {
        room.autoStartAt = this.now() + this.config.fillMs;
        room.autoStartTimer = this.timer.set(
          () => this.begin(room),
          this.config.fillMs,
        );
      }
    }
    this.publish(room);
  }

  private newBot(room: Room): Seat {
    const used = new Set(room.slots.map((s) => s?.nickname));
    const names = CPU_NAMES.filter((n) => !used.has(n));
    return {
      userId: cpuUserId(++room.botCount),
      nickname: names[this.random(0, names.length)],
      character: null,
      heroId: BRAWL_HERO_IDS[this.random(0, BRAWL_HERO_IDS.length)],
      bot: true,
      sockets: new Set(),
      reconnectDeadline: null,
      expiryTimer: undefined,
      wantsRematch: false,
    };
  }

  /** Solta a pessoa da sala (o lugar é problema de quem chama, fora do lobby). */
  private detach(room: Room, seat: Seat, reason: BrawlRemovedReason): void {
    this.timer.clear(seat.expiryTimer);
    room.slots[room.slots.indexOf(seat)] = null;
    this.userRoom.delete(seat.userId);
    this.publisher.toUser(seat.userId, BrawlServerEvents.REMOVED, {
      code: room.code,
      reason,
    });
    this.publisher.removeFromRoom(seat.userId, room.code);
  }

  private removeHuman(
    room: Room,
    userId: string,
    reason: BrawlRemovedReason,
  ): void {
    if (this.userRoom.get(userId) !== room.code) return;
    const slot = this.slotOf(room, userId);
    const { heroId } = room.slots[slot]!;
    this.detach(room, room.slots[slot]!, reason);
    if (this.humans(room).length === 0) {
      this.clearTimers(room);
      this.rooms.delete(room.code);
      return;
    }
    if (room.phase === 'playing') {
      // A CPU assume o personagem até o fim, para o time não ficar desfalcado.
      room.tracker?.markLeft(slot);
      room.slots[slot] = { ...this.newBot(room), heroId };
      room.engine!.setBot(slot, true);
    }
    this.passHost(room);
    if (this.checkRematch(room)) return;
    this.publish(room);
  }

  /** O anfitrião é sempre um humano, de preferência conectado. */
  private passHost(room: Room): void {
    const humans = this.humans(room);
    const host = humans.find((s) => s.userId === room.hostId);
    if (host && host.sockets.size > 0) return;
    const next = humans.find((s) => s.sockets.size > 0) ?? host ?? humans[0];
    room.hostId = next.userId;
  }

  private publish(room: Room): void {
    room.version++;
    this.publisher.toRoom(
      room.code,
      BrawlServerEvents.ROOM_STATE,
      this.view(room),
    );
  }

  private view(room: Room): BrawlRoomState {
    return {
      code: room.code,
      version: room.version,
      visibility: room.visibility,
      hostId: room.hostId,
      mode: room.mode,
      teamSize: room.teamSize,
      mapId: room.mapId,
      phase: room.phase,
      slots: room.slots.map((s, slotIndex): BrawlSlot => ({
        slotIndex,
        team: this.teamOf(room, slotIndex),
        player: s && {
          userId: s.userId,
          name: s.nickname,
          character: s.character,
          heroId: s.heroId,
          isBot: s.bot,
          connected: s.reconnectDeadline === null,
          reconnectDeadline: s.reconnectDeadline,
          wantsRematch: s.wantsRematch,
        },
      })),
      canStart:
        room.visibility === 'private' &&
        room.phase === 'lobby' &&
        this.enough(room),
      autoStartAt: room.autoStartAt,
      serverTime: this.now(),
    };
  }

  private teamOf(room: Room, slot: number): number {
    if (room.mode === 'solo_showdown') return slot;
    return slot < room.teamSize ? 0 : 1;
  }

  private count(room: Room, team: number): number {
    return room.slots.filter((s, i) => s && this.teamOf(room, i) === team)
      .length;
  }

  /** Vaga no time com menos gente; no solo, a primeira. */
  private freeSlot(room: Room): number | null {
    const free = room.slots.flatMap((s, i) => (s ? [] : [i]));
    if (free.length === 0) return null;
    if (room.mode === 'solo_showdown') return free[0];
    const small = this.count(room, 1) < this.count(room, 0) ? 1 : 0;
    return free.find((i) => this.teamOf(room, i) === small) ?? free[0];
  }

  private enough(room: Room): boolean {
    if (room.mode === 'solo_showdown')
      return room.slots.filter((s) => s !== null).length >= 2;
    return this.count(room, 0) > 0 && this.count(room, 1) > 0;
  }

  private humans(room: Room): Seat[] {
    return room.slots.filter((s): s is Seat => s !== null && !s.bot);
  }

  private slotOf(room: Room, userId: string): number {
    return room.slots.findIndex((s) => s?.userId === userId);
  }

  private anyMap(mode: BrawlMode): BrawlMapId {
    const maps = brawlMapsFor(mode);
    return maps[this.random(0, maps.length)];
  }

  private newCode(): string {
    return Array.from(
      { length: BRAWL_CODE_LENGTH },
      () => ROOM_CODE_ALPHABET[this.random(0, ROOM_CODE_ALPHABET.length)],
    ).join('');
  }

  private now(): number {
    return (this.config.now ?? Date.now)();
  }

  // -------------------------------------------------------------------------
  // Validações
  // -------------------------------------------------------------------------

  private assertFormat(mode: BrawlMode, teamSize: BrawlTeamSize): void {
    if ((mode === 'solo_showdown') !== (teamSize === 1))
      throw new DomainError(
        'INVALID_PAYLOAD',
        'Solo usa teamSize 1; os outros modos, 2 ou 3',
      );
  }

  private assertMap(mode: BrawlMode, mapId: BrawlMapId): void {
    if (BRAWL_MAPS[mapId].mode !== mode)
      throw new DomainError('INVALID_PAYLOAD', 'Esse mapa é de outro modo');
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
    const room = this.rooms.get(this.userRoom.get(userId) ?? '');
    if (!room)
      throw new DomainError('NOT_IN_ROOM', 'Você não está em uma sala');
    return room;
  }

  private requirePhase(room: Room, phase: Room['phase']): void {
    if (room.phase !== phase)
      throw new DomainError('INVALID_STATE', 'Ação indisponível agora');
  }

  private requirePrivateLobby(userId: string): Room {
    const room = this.requireRoom(userId);
    this.requirePhase(room, 'lobby');
    if (room.visibility !== 'private')
      throw new DomainError('INVALID_STATE', 'Só em sala privada');
    return room;
  }

  private requireHostLobby(userId: string): Room {
    const room = this.requirePrivateLobby(userId);
    if (room.hostId !== userId)
      throw new DomainError('NOT_HOST', 'Só o anfitrião pode fazer isso');
    return room;
  }

  private clearTimers(room: Room): void {
    this.timer.clear(room.tickTimer);
    this.timer.clear(room.autoStartTimer);
    this.timer.clear(room.rematchTimer);
    for (const s of room.slots) if (s) this.timer.clear(s.expiryTimer);
  }
}
