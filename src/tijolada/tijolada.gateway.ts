import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import * as Sentry from '@sentry/nestjs';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';
import {
  TIJO_NAMESPACE,
  TIJO_PUBLIC_ROOMS_CHANNEL,
  TijoClientEvents,
  tijoAddBotSchema,
  tijoBuySchema,
  tijoCreateSchema,
  tijoEmptySchema,
  tijoInputSchema,
  tijoJoinSchema,
  tijoReadySchema,
  tijoRemoveBotSchema,
  tijoSetRulesSchema,
  tijoTeamSchema,
  tijoVisibilitySchema,
  roomChannel,
  userChannel,
  setStakeSchema,
  type Ack,
  type TijoSnapshot,
} from '../contracts';
import { JwtVerifier, type AuthUser } from '../core/auth/jwt-verifier';
import { ArenaService } from '../arena/arena.service';
import { DomainError } from '../core/domain-error';
import { RateLimiter } from '../game/rate-limiter';
import { ProfilesService } from '../profiles/profiles.service';
import { SocketTijoladaPublisher } from './tijolada-publisher';
import {
  TijoladaRoomsService,
  type TijoPlayer,
} from './tijolada-rooms.service';

interface SocketData {
  user: AuthUser;
  /** null until the profile has a nickname. */
  player: TijoPlayer | null;
}
type AnyEvents = { [event: string]: (...args: unknown[]) => void };
type TijoladaSocket = Socket<AnyEvents, AnyEvents, AnyEvents, SocketData>;
type Limit = 'default' | 'create';
type AckError = Extract<Ack<never>, { ok: false }>;

const LIMITS: Record<
  Limit,
  { suffix: string; limit: number; windowMs: number }
> = {
  default: { suffix: '', limit: 10, windowMs: 1_000 },
  create: { suffix: ':create', limit: 3, windowMs: 10_000 },
};
/** Inputs arrive at the tick rate (30/s); this leaves room for jitter bursts. */
const INPUT_LIMIT = { suffix: ':input', limit: 60, windowMs: 1_000 };

/**
 * Transport only: authenticates the socket, validates every payload with Zod,
 * rate limits and delegates to TijoladaRoomsService, the single authority over rooms.
 */
@WebSocketGateway({ namespace: TIJO_NAMESPACE })
export class TijoladaGateway
  implements OnGatewayInit<Namespace>, OnGatewayDisconnect<TijoladaSocket>
{
  private readonly logger = new Logger(TijoladaGateway.name);
  private readonly limiter = new RateLimiter();

  constructor(
    private readonly verifier: JwtVerifier,
    private readonly profiles: ProfilesService,
    private readonly rooms: TijoladaRoomsService,
    private readonly publisher: SocketTijoladaPublisher,
    private readonly arena: ArenaService,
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

  handleDisconnect(socket: TijoladaSocket): void {
    this.limiter.forget(socket.id);
    const user = socket.data.user;
    if (user) this.rooms.disconnect(user.id, socket.id);
  }

  @SubscribeMessage(TijoClientEvents.CREATE)
  onCreate(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'create',
      tijoCreateSchema,
      body,
      async (_, { isPublic }) => {
        const snapshot = this.rooms.create(
          this.player(socket),
          socket.id,
          isPublic,
        );
        await socket.join(roomChannel(snapshot.state.code));
        this.logger.log({
          event: 'tijolada_room_created',
          roomCode: snapshot.state.code,
        });
        return snapshot;
      },
    );
  }

  /** Lobby screen: current public rooms now, then `tijolada:rooms_updated` on every change. */
  @SubscribeMessage(TijoClientEvents.WATCH_ROOMS)
  onWatchRooms(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, 'default', tijoEmptySchema, body, async () => {
      await socket.join(TIJO_PUBLIC_ROOMS_CHANNEL);
      return this.rooms.listPublic();
    });
  }

  @SubscribeMessage(TijoClientEvents.UNWATCH_ROOMS)
  onUnwatchRooms(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, 'default', tijoEmptySchema, body, async () => {
      await socket.leave(TIJO_PUBLIC_ROOMS_CHANNEL);
      return null;
    });
  }

  @SubscribeMessage(TijoClientEvents.SET_VISIBILITY)
  onSetVisibility(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoVisibilitySchema,
      body,
      (user, { isPublic }) =>
        this.run(() => this.rooms.setVisibility(user.id, isPublic)),
    );
  }

  @SubscribeMessage(TijoClientEvents.SET_RULES)
  onSetRules(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoSetRulesSchema,
      body,
      (user, { rules }) => this.run(() => this.rooms.setRules(user.id, rules)),
    );
  }

  /** Host only: the bet of the next match. The host must be able to cover it. */
  @SubscribeMessage(TijoClientEvents.SET_STAKE)
  onSetStake(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      setStakeSchema,
      body,
      async (user, { stake }) => {
        await this.arena.assertStake('TIJOLADA', stake, [user.id]);
        return this.run(() => this.rooms.setStake(user.id, stake));
      },
    );
  }

  @SubscribeMessage(TijoClientEvents.JOIN)
  onJoin(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoJoinSchema,
      body,
      async (_, { code }): Promise<TijoSnapshot> => {
        const player = this.player(socket);
        const stake = this.rooms.stakeToJoin(code, player.userId);
        if (stake !== null)
          await this.arena.assertStake('TIJOLADA', stake, [player.userId]);
        const snapshot = this.rooms.join(code, player, socket.id);
        await socket.join(roomChannel(code));
        return snapshot;
      },
    );
  }

  @SubscribeMessage(TijoClientEvents.SYNC)
  onSync(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, 'default', tijoEmptySchema, body, (user) =>
      Promise.resolve(this.rooms.sync(user.id)),
    );
  }

  @SubscribeMessage(TijoClientEvents.LEAVE)
  onLeave(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, 'default', tijoEmptySchema, body, (user) =>
      this.run(() => this.rooms.leave(user.id)),
    );
  }

  @SubscribeMessage(TijoClientEvents.READY)
  onReady(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoReadySchema,
      body,
      (user, { ready }) => this.run(() => this.rooms.setReady(user.id, ready)),
    );
  }

  @SubscribeMessage(TijoClientEvents.SET_TEAM)
  onSetTeam(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoTeamSchema,
      body,
      (user, { team }) => this.run(() => this.rooms.setTeam(user.id, team)),
    );
  }

  @SubscribeMessage(TijoClientEvents.ADD_BOT)
  onAddBot(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoAddBotSchema,
      body,
      (user, { team, fill }) =>
        this.run(() => this.rooms.addBot(user.id, team, fill)),
    );
  }

  @SubscribeMessage(TijoClientEvents.REMOVE_BOT)
  onRemoveBot(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoRemoveBotSchema,
      body,
      (user, { seat }) => this.run(() => this.rooms.removeBot(user.id, seat)),
    );
  }

  @SubscribeMessage(TijoClientEvents.START)
  onStart(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoEmptySchema,
      body,
      async (user) => {
        const check = this.rooms.stakeCheck(user.id);
        await this.arena.assertStake('TIJOLADA', check.stake, check.userIds);
        return this.run(() => {
          this.rooms.start(user.id);
          this.logger.log({
            event: 'tijolada_match_started',
            roomCode: this.rooms.roomOf(user.id),
          });
        });
      },
    );
  }

  @SubscribeMessage(TijoClientEvents.REMATCH)
  onRematch(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, 'default', tijoEmptySchema, body, (user) =>
      this.run(() => this.rooms.rematch(user.id)),
    );
  }

  @SubscribeMessage(TijoClientEvents.BUY)
  onBuy(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(
      socket,
      'default',
      tijoBuySchema,
      body,
      (user, { items }) => this.run(() => this.rooms.buy(user.id, items)),
    );
  }

  /** Hot path: no ack, invalid or excess inputs are dropped silently. */
  @SubscribeMessage(TijoClientEvents.INPUT)
  onInput(
    @ConnectedSocket() socket: TijoladaSocket,
    @MessageBody() body: unknown,
  ) {
    const user = socket.data.user;
    if (
      !this.limiter.allow(
        socket.id + INPUT_LIMIT.suffix,
        INPUT_LIMIT.limit,
        INPUT_LIMIT.windowMs,
      )
    )
      return;
    const parsed = tijoInputSchema.safeParse(body);
    if (parsed.success) this.rooms.input(user.id, parsed.data);
  }

  private player(socket: TijoladaSocket): TijoPlayer {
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
    socket: TijoladaSocket,
    limit: Limit,
    schema: S,
    body: unknown,
    fn: (user: AuthUser, payload: z.infer<S>) => Promise<R>,
  ): Promise<Ack<R>> {
    const rule = LIMITS[limit];
    if (!this.limiter.allow(socket.id + rule.suffix, rule.limit, rule.windowMs))
      return {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Calma! Muitas ações seguidas',
        },
      };
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success)
      return {
        ok: false,
        error: { code: 'INVALID_PAYLOAD', message: 'Dados inválidos' },
      };
    try {
      return { ok: true, data: await fn(socket.data.user, parsed.data) };
    } catch (error) {
      return this.toError(error);
    }
  }

  private toError(error: unknown): AckError {
    if (error instanceof DomainError)
      return { ok: false, error: { code: error.code, message: error.message } };
    this.logger.error(error);
    Sentry.captureException(error);
    return { ok: false, error: { code: 'INTERNAL', message: 'Erro interno' } };
  }
}
