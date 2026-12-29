import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import * as Sentry from '@sentry/nestjs';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';
import {
  BRAWL_NAMESPACE,
  BrawlClientEvents,
  brawlCreateSchema,
  brawlEmptySchema,
  brawlHeroSchema,
  brawlInputSchema,
  brawlJoinSchema,
  BrawlServerEvents,
  brawlSettingsSchema,
  brawlSwitchTeamSchema,
  brawlToggleBotSchema,
  roomChannel,
  userChannel,
  type Ack,
} from '../contracts';
import { JwtVerifier, type AuthUser } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { RateLimiter } from '../game/rate-limiter';
import { ProfilesService } from '../profiles/profiles.service';
import { SocketArenaBrawlPublisher } from './arena-brawl.publisher';
import { ArenaBrawlService, type BrawlUser } from './arena-brawl.service';

interface SocketData {
  user: AuthUser;
  /** null until the profile has a nickname. */
  player: BrawlUser | null;
}
type AnyEvents = { [event: string]: (...args: unknown[]) => void };
type BrawlSocket = Socket<AnyEvents, AnyEvents, AnyEvents, SocketData>;
type AckError = Extract<Ack<never>, { ok: false }>;

const DEFAULT_LIMIT = { suffix: '', limit: 10, windowMs: 1_000 };
const ENTER_LIMIT = { suffix: ':enter', limit: 5, windowMs: 10_000 };
/** Inputs arrive at the tick rate (20/s); this leaves room for jitter bursts. */
const INPUT_LIMIT = { suffix: ':input', limit: 40, windowMs: 1_000 };

/**
 * Transport only: authenticates the socket, validates every payload with Zod, rate limits and
 * delegates to ArenaBrawlService. Failures go both to the ack (when there is one) and to `arena:error`.
 */
@WebSocketGateway({ namespace: BRAWL_NAMESPACE })
export class ArenaBrawlGateway
  implements
    OnGatewayInit<Namespace>,
    OnGatewayConnection<BrawlSocket>,
    OnGatewayDisconnect<BrawlSocket>
{
  private readonly logger = new Logger(ArenaBrawlGateway.name);
  private readonly limiter = new RateLimiter();

  constructor(
    private readonly verifier: JwtVerifier,
    private readonly profiles: ProfilesService,
    private readonly rooms: ArenaBrawlService,
    private readonly publisher: SocketArenaBrawlPublisher,
  ) {}

  afterInit(server: Namespace): void {
    this.publisher.attach(server);
    server.use((socket, next) => {
      const token: unknown = socket.handshake.auth?.token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      this.verifier
        .verify(token)
        .then(async (user) => {
          const profile = await this.profiles.ensure(user);
          const data = socket.data as SocketData;
          data.user = user;
          data.player = profile.nickname
            ? {
                userId: user.id,
                nickname: profile.nickname,
                character: profile.character,
              }
            : null;
          await socket.join(userChannel(user.id));
          next();
        })
        .catch(() => next(new Error('UNAUTHENTICATED')));
    });
  }

  /** Whoever still has a seat gets it back right away, with everything needed to draw the screen. */
  async handleConnection(socket: BrawlSocket): Promise<void> {
    const code = this.rooms.roomOf(socket.data.user.id);
    if (!code) return;
    await socket.join(roomChannel(code));
    // The socket may have closed, or the seat expired, while joining the channel.
    const back = socket.connected
      ? this.rooms.resume(socket.data.user.id, socket.id)
      : null;
    if (!back) return;
    socket.emit(BrawlServerEvents.ROOM_STATE, back.room);
    if (back.matchStart)
      socket.emit(BrawlServerEvents.MATCH_START, back.matchStart);
    if (back.matchEnd) socket.emit(BrawlServerEvents.MATCH_END, back.matchEnd);
  }

  handleDisconnect(socket: BrawlSocket): void {
    this.limiter.forget(socket.id);
    const user = socket.data.user;
    if (user) this.rooms.disconnect(user.id, socket.id);
  }

  @SubscribeMessage(BrawlClientEvents.CREATE_ROOM)
  onCreate(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, ENTER_LIMIT, brawlCreateSchema, body, (_, p) =>
      this.enter(socket, () =>
        this.rooms.create(this.player(socket), p, socket.id),
      ),
    );
  }

  @SubscribeMessage(BrawlClientEvents.JOIN_ROOM)
  onJoin(@ConnectedSocket() socket: BrawlSocket, @MessageBody() body: unknown) {
    return this.handle(socket, ENTER_LIMIT, brawlJoinSchema, body, (_, p) =>
      this.enter(socket, () =>
        this.rooms.join(this.player(socket), p, socket.id),
      ),
    );
  }

  @SubscribeMessage(BrawlClientEvents.LEAVE_ROOM)
  onLeave(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, DEFAULT_LIMIT, brawlEmptySchema, body, (user) =>
      this.run(() => this.rooms.leave(user.id)),
    );
  }

  @SubscribeMessage(BrawlClientEvents.SELECT_HERO)
  onSelectHero(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      DEFAULT_LIMIT,
      brawlHeroSchema,
      body,
      (user, { heroId }) =>
        this.run(() => this.rooms.selectHero(user.id, heroId)),
    );
  }

  @SubscribeMessage(BrawlClientEvents.SWITCH_TEAM)
  onSwitchTeam(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      DEFAULT_LIMIT,
      brawlSwitchTeamSchema,
      body,
      (user, { team, slotIndex }) =>
        this.run(() => this.rooms.switchTeam(user.id, team, slotIndex)),
    );
  }

  @SubscribeMessage(BrawlClientEvents.TOGGLE_BOT)
  onToggleBot(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      DEFAULT_LIMIT,
      brawlToggleBotSchema,
      body,
      (user, { slotIndex, enabled }) =>
        this.run(() => this.rooms.toggleBot(user.id, slotIndex, enabled)),
    );
  }

  @SubscribeMessage(BrawlClientEvents.UPDATE_SETTINGS)
  onUpdateSettings(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      DEFAULT_LIMIT,
      brawlSettingsSchema,
      body,
      (user, p) => this.run(() => this.rooms.updateSettings(user.id, p)),
    );
  }

  @SubscribeMessage(BrawlClientEvents.START_MATCH)
  onStart(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, DEFAULT_LIMIT, brawlEmptySchema, body, (user) =>
      this.run(() => this.rooms.start(user.id)),
    );
  }

  @SubscribeMessage(BrawlClientEvents.REQUEST_REMATCH)
  onRematch(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, DEFAULT_LIMIT, brawlEmptySchema, body, (user) =>
      this.run(() => this.rooms.requestRematch(user.id)),
    );
  }

  /** Hot path: no ack, invalid or excess inputs are dropped silently. */
  @SubscribeMessage(BrawlClientEvents.INPUT)
  onInput(
    @ConnectedSocket() socket: BrawlSocket,
    @MessageBody() body: unknown,
  ) {
    if (
      !this.limiter.allow(
        socket.id + INPUT_LIMIT.suffix,
        INPUT_LIMIT.limit,
        INPUT_LIMIT.windowMs,
      )
    )
      return;
    const parsed = brawlInputSchema.safeParse(body);
    if (parsed.success) this.rooms.input(socket.data.user.id, parsed.data);
  }

  /** The seat may start the match at once, so match_start already went to the user channel. */
  private async enter<T extends { room: { code: string } }>(
    socket: BrawlSocket,
    seat: () => T,
  ): Promise<T> {
    const joined = seat();
    await socket.join(roomChannel(joined.room.code));
    socket.emit(BrawlServerEvents.ROOM_STATE, joined.room);
    return joined;
  }

  private player(socket: BrawlSocket): BrawlUser {
    const player = socket.data.player;
    if (!player)
      throw new DomainError(
        'NICKNAME_REQUIRED',
        'Escolha um apelido antes de jogar',
      );
    return player;
  }

  private run(fn: () => unknown): Promise<null> {
    fn();
    return Promise.resolve(null);
  }

  private async handle<S extends z.ZodType, R>(
    socket: BrawlSocket,
    rule: typeof DEFAULT_LIMIT,
    schema: S,
    body: unknown,
    fn: (user: AuthUser, payload: z.infer<S>) => Promise<R>,
  ): Promise<Ack<R>> {
    const fail = (error: AckError['error']): AckError => {
      socket.emit(BrawlServerEvents.ERROR, error);
      return { ok: false, error };
    };
    if (!this.limiter.allow(socket.id + rule.suffix, rule.limit, rule.windowMs))
      return fail({
        code: 'RATE_LIMITED',
        message: 'Calma! Muitas ações seguidas',
      });
    // Without a payload Nest hands over the ack function or undefined.
    const parsed = schema.safeParse(
      typeof body === 'object' && body ? body : {},
    );
    if (!parsed.success)
      return fail({ code: 'INVALID_PAYLOAD', message: 'Dados inválidos' });
    try {
      return { ok: true, data: await fn(socket.data.user, parsed.data) };
    } catch (error) {
      if (error instanceof DomainError)
        return fail({ code: error.code, message: error.message });
      this.logger.error(error);
      Sentry.captureException(error);
      return fail({ code: 'INTERNAL', message: 'Erro interno' });
    }
  }
}
