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
import {
  PELEJA_NAMESPACE,
  PELEJA_OPS,
  pelejaCallSchema,
  PelejaEvents,
  userChannel,
  type Ack,
  type PelejaOp,
  type PelejaOutput,
  type PelejaParsed,
} from '../contracts';
import { JwtVerifier, type AuthUser } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { RateLimiter } from '../game/rate-limiter';
import { ProfilesService } from '../profiles/profiles.service';
import * as eco from './economy';
import { PelejaMatchService } from './match.service';
import { PelejaHub } from './peleja-hub';
import { PelejaPlayerService } from './player.service';

interface SocketData {
  user: AuthUser;
}
type AnyEvents = { [event: string]: (...args: unknown[]) => void };
type PelejaSocket = Socket<AnyEvents, AnyEvents, AnyEvents, SocketData>;
type Handlers = {
  [K in PelejaOp]: (
    userId: string,
    input: PelejaParsed<K>,
  ) => Promise<PelejaOutput<K>>;
};

const LIMIT = { limit: 20, windowMs: 1_000 };
const STRICT: Partial<Record<PelejaOp, { limit: number; windowMs: number }>> = {
  hello: { limit: 8, windowMs: 5_000 },
  emote: { limit: 3, windowMs: 5_000 },
  friend_add: { limit: 10, windowMs: 60_000 },
  challenge: { limit: 5, windowMs: 20_000 },
  room_join: { limit: 10, windowMs: 30_000 },
  ranking: { limit: 10, windowMs: 10_000 },
  train: { limit: 5, windowMs: 20_000 },
  duo_queue: { limit: 8, windowMs: 20_000 },
  duo_bots: { limit: 5, windowMs: 20_000 },
  party_create: { limit: 8, windowMs: 20_000 },
  party_join: { limit: 10, windowMs: 30_000 },
  party_invite: { limit: 8, windowMs: 20_000 },
  party_start: { limit: 5, windowMs: 20_000 },
};

/** Só transporte: autentica, valida com Zod, limita a frequência e entrega ao serviço certo. */
@WebSocketGateway({ namespace: PELEJA_NAMESPACE })
export class PelejaGateway
  implements
    OnGatewayInit<Namespace>,
    OnGatewayConnection<PelejaSocket>,
    OnGatewayDisconnect<PelejaSocket>
{
  private readonly logger = new Logger(PelejaGateway.name);
  private readonly limiter = new RateLimiter();
  private readonly handlers: Handlers;

  constructor(
    private readonly verifier: JwtVerifier,
    private readonly profiles: ProfilesService,
    private readonly hub: PelejaHub,
    private readonly players: PelejaPlayerService,
    private readonly matches: PelejaMatchService,
  ) {
    const friends = (id: string) =>
      players.friends(id, (f) => matches.isBusy(f));
    this.handlers = {
      hello: async (id) => {
        const me = await players.me(id);
        return { me, ...matches.status(id) };
      },
      tutorial_done: (id) =>
        players.act(id, (p) => {
          p.state.tutorial = true;
        }),
      deck_save: (id, i) =>
        players.act(id, (p) => eco.saveDeck(p, i.index, i.cards)),
      deck_use: (id, i) =>
        players.act(id, (p) => {
          p.state.deck = i.index;
        }),
      upgrade: (id, i) => players.act(id, (p) => eco.upgrade(p, i.card)),
      open: (id, i) => players.open(id, i.pack),
      daily: (id) => players.act(id, (p) => eco.claimDaily(p)),
      buy: (id, i) => players.act(id, (p) => eco.buy(id, p, i.slot)),
      ranking: (id, i) => players.ranking(id, i.scope),
      history: (id) => players.history(id),
      friends,
      friend_add: async (id, i) => {
        await players.addFriend(id, i.tag);
        return friends(id);
      },
      friend_accept: async (id, i) => {
        await players.acceptFriend(id, i.userId);
        return friends(id);
      },
      friend_remove: async (id, i) => {
        await players.removeFriend(id, i.userId);
        return friends(id);
      },
      queue: (id) => matches.enqueue(id).then(() => null),
      leave: (id) => done(() => matches.leave(id)),
      train: (id) => matches.train(id).then(() => null),
      room_create: (id) => Promise.resolve().then(() => matches.createRoom(id)),
      room_join: (id, i) => matches.joinRoom(id, i.code).then(() => null),
      duo_queue: (id) => matches.duoQueue(id).then(() => null),
      duo_bots: (id) => matches.duoBots(id).then(() => null),
      party_create: (id) => matches.createParty(id),
      party_join: (id, i) => matches.joinParty(id, i.code).then(() => null),
      party_invite: (id, i) =>
        matches.inviteParty(id, i.userId).then(() => null),
      party_mix: (id) => done(() => matches.mixParty(id)),
      party_start: (id) => matches.startParty(id).then(() => null),
      challenge: (id, i) => matches.challenge(id, i.userId).then(() => null),
      challenge_answer: (id, i) =>
        matches.answer(id, i.from, i.accept).then(() => null),
      play: (id, i) => done(() => matches.play(id, i.card, i.x, i.y)),
      emote: (id, i) => done(() => matches.emote(id, i.id)),
      surrender: (id) => done(() => matches.surrender(id)),
    };
  }

  afterInit(server: Namespace): void {
    this.hub.attach(server);
    server.use((socket, next) => {
      const token: unknown = socket.handshake.auth?.token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      this.verifier
        .verify(token)
        .then(async (user) => {
          const profile = await this.profiles.ensure(user);
          if (!profile.nickname) return next(new Error('NICKNAME_REQUIRED'));
          await this.players.ensure(user.id);
          (socket.data as SocketData).user = user;
          await socket.join(userChannel(user.id));
          next();
        })
        .catch((error: unknown) => {
          if (!(error instanceof DomainError)) this.logger.error(error);
          next(new Error('UNAUTHENTICATED'));
        });
    });
  }

  handleConnection(socket: PelejaSocket): void {
    const { id } = socket.data.user;
    this.hub.enter(id);
    this.matches.linkChanged(id);
  }
  handleDisconnect(socket: PelejaSocket): void {
    const id = socket.data.user?.id;
    if (!id) return;
    this.hub.leave(id);
    if (this.hub.isOnline(id)) return;
    this.limiter.forget(id);
    this.matches.linkChanged(id);
  }

  @SubscribeMessage(PelejaEvents.CALL)
  async onCall(
    @ConnectedSocket() socket: PelejaSocket,
    @MessageBody() body: unknown,
  ): Promise<Ack<unknown>> {
    const call = pelejaCallSchema.safeParse(body);
    if (!call.success || !Object.hasOwn(PELEJA_OPS, call.data.op))
      return refuse('INVALID_PAYLOAD', 'Operação inválida');
    const op = call.data.op as PelejaOp;
    const userId = socket.data.user.id;
    const strict = STRICT[op];
    if (
      !this.limiter.allow(userId, LIMIT.limit, LIMIT.windowMs) ||
      (strict &&
        !this.limiter.allow(`${userId}:${op}`, strict.limit, strict.windowMs))
    )
      return refuse('RATE_LIMITED', 'Calma! Tente de novo em instantes');
    const input = PELEJA_OPS[op].safeParse(call.data.data ?? {});
    if (!input.success)
      return refuse(
        'INVALID_PAYLOAD',
        input.error.issues[0]?.message ?? 'Dados inválidos',
      );
    try {
      const run = this.handlers[op] as (
        id: string,
        data: unknown,
      ) => Promise<unknown>;
      return { ok: true, data: await run(userId, input.data) };
    } catch (error) {
      if (error instanceof DomainError)
        return refuse(error.code, error.message);
      this.logger.error(
        `peleja ${op} falhou`,
        error instanceof Error ? error.stack : String(error),
      );
      Sentry.captureException(error);
      return refuse('INTERNAL', 'Erro interno');
    }
  }
}

/** Ação imediata: o que ela lançar vira recusa, como nas assíncronas. */
const done = (fn: () => void): Promise<null> =>
  Promise.resolve().then(() => {
    fn();
    return null;
  });
function refuse(
  code: Extract<Ack<never>, { ok: false }>['error']['code'],
  message: string,
): Ack<never> {
  return { ok: false, error: { code, message } };
}
