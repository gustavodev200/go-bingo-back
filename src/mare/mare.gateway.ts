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
  MARE_NAMESPACE,
  MareClientEvents,
  mareActSchema,
  mareCreateSchema,
  mareEmptySchema,
  mareInputSchema,
  mareJoinSchema,
  type Ack,
  type MareSnapshot,
} from '../contracts';
import { JwtVerifier, type AuthUser } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { RateLimiter } from '../game/rate-limiter';
import { ProfilesService } from '../profiles/profiles.service';
import { SocketMarePublisher } from './mare-publisher';
import { MareWorldsService, type MarePlayer } from './mare-worlds.service';

interface SocketData {
  user: AuthUser;
  /** null until the profile has a nickname. */
  player: MarePlayer | null;
}
type AnyEvents = { [event: string]: (...args: unknown[]) => void };
type MareSocket = Socket<AnyEvents, AnyEvents, AnyEvents, SocketData>;
type AckError = Extract<Ack<never>, { ok: false }>;
interface Rule {
  suffix: string;
  limit: number;
  windowMs: number;
}

const LOBBY_LIMIT: Rule = { suffix: ':lobby', limit: 6, windowMs: 3_000 };
const CREATE_LIMIT: Rule = { suffix: ':create', limit: 2, windowMs: 10_000 };
/** Automatic fire plus inventory taps. */
const ACT_LIMIT: Rule = { suffix: ':act', limit: 25, windowMs: 1_000 };
const CHAT_LIMIT: Rule = { suffix: ':chat', limit: 5, windowMs: 8_000 };
const INPUT_LIMIT: Rule = { suffix: ':input', limit: 40, windowMs: 1_000 };

/**
 * Transport only: authenticates the socket, validates every payload with Zod,
 * rate limits and delegates to MareWorldsService.
 */
@WebSocketGateway({ namespace: MARE_NAMESPACE })
export class MareGateway
  implements OnGatewayInit<Namespace>, OnGatewayDisconnect<MareSocket>
{
  private readonly logger = new Logger(MareGateway.name);
  private readonly limiter = new RateLimiter();

  constructor(
    private readonly verifier: JwtVerifier,
    private readonly profiles: ProfilesService,
    private readonly worlds: MareWorldsService,
    private readonly publisher: SocketMarePublisher,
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
                isGuest: user.isAnonymous,
              }
            : null;
          next();
        })
        .catch(() => next(new Error('UNAUTHENTICATED')));
    });
  }

  handleDisconnect(socket: MareSocket): void {
    this.limiter.forget(socket.id);
    const user = socket.data.user;
    if (user) this.worlds.disconnect(user.id, socket.id);
  }

  @SubscribeMessage(MareClientEvents.LIST)
  onList(@ConnectedSocket() socket: MareSocket, @MessageBody() body: unknown) {
    return this.handle(socket, LOBBY_LIMIT, mareEmptySchema, body, () =>
      this.worlds.list(socket.data.user.id),
    );
  }

  @SubscribeMessage(MareClientEvents.CREATE)
  onCreate(
    @ConnectedSocket() socket: MareSocket,
    @MessageBody() body: unknown,
  ) {
    return this.handle(socket, CREATE_LIMIT, mareCreateSchema, body, (input) =>
      this.worlds.create(this.player(socket), input),
    );
  }

  @SubscribeMessage(MareClientEvents.JOIN)
  onJoin(@ConnectedSocket() socket: MareSocket, @MessageBody() body: unknown) {
    return this.handle(
      socket,
      LOBBY_LIMIT,
      mareJoinSchema,
      body,
      async ({ code }): Promise<MareSnapshot> => {
        const player = this.player(socket);
        const snapshot = await this.worlds.join(code, player, socket.id);
        // Dropped while the world was loading: do not leave a ghost behind.
        if (!socket.connected) this.worlds.disconnect(player.userId, socket.id);
        return snapshot;
      },
    );
  }

  @SubscribeMessage(MareClientEvents.LEAVE)
  onLeave(@ConnectedSocket() socket: MareSocket, @MessageBody() body: unknown) {
    return this.handle(socket, LOBBY_LIMIT, mareEmptySchema, body, () => {
      this.worlds.disconnect(socket.data.user.id, socket.id);
      return null;
    });
  }

  @SubscribeMessage(MareClientEvents.ACT)
  onAct(@ConnectedSocket() socket: MareSocket, @MessageBody() body: unknown) {
    return this.handle(socket, ACT_LIMIT, mareActSchema, body, (action) => {
      if (
        (action.t === 'chat' || action.t === 'whisper') &&
        !this.allow(socket, CHAT_LIMIT)
      )
        throw new DomainError('RATE_LIMITED', 'Calma! Muitas mensagens');
      this.worlds.act(socket.data.user.id, action);
      return null;
    });
  }

  /** Hot path: no ack, invalid or excess inputs are dropped silently. */
  @SubscribeMessage(MareClientEvents.INPUT)
  onInput(@ConnectedSocket() socket: MareSocket, @MessageBody() body: unknown) {
    if (!this.allow(socket, INPUT_LIMIT)) return;
    const parsed = mareInputSchema.safeParse(body);
    if (parsed.success) this.worlds.input(socket.data.user.id, parsed.data);
  }

  private allow(socket: MareSocket, rule: Rule): boolean {
    return this.limiter.allow(
      socket.id + rule.suffix,
      rule.limit,
      rule.windowMs,
    );
  }

  private player(socket: MareSocket): MarePlayer {
    const player = socket.data.player;
    if (!player)
      throw new DomainError(
        'NICKNAME_REQUIRED',
        'Escolha um apelido antes de jogar',
      );
    return player;
  }

  private async handle<S extends z.ZodType, R>(
    socket: MareSocket,
    rule: Rule,
    schema: S,
    body: unknown,
    fn: (payload: z.infer<S>) => Promise<R> | R,
  ): Promise<Ack<R>> {
    if (!this.allow(socket, rule))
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
        error: {
          code: 'INVALID_PAYLOAD',
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos',
        },
      };
    try {
      return { ok: true, data: await fn(parsed.data) };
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
