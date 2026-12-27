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
  REINOS_NAMESPACE,
  REINOS_OPS,
  reinosCallSchema,
  ReinosEvents,
  type Ack,
  type ReinosOp,
  type ReinosOutput,
  type ReinosParsed,
} from '../contracts';
import { JwtVerifier, type AuthUser } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { RateLimiter } from '../game/rate-limiter';
import { ProfilesService } from '../profiles/profiles.service';
import { BattleService } from './battle.service';
import { ClanService } from './clan.service';
import * as rules from './engine/village';
import { ReinosHub } from './reinos-hub';
import { SocialService } from './social.service';
import { VillageService } from './village.service';
import { WarService } from './war.service';

interface SocketData {
  user: AuthUser;
}
type AnyEvents = { [event: string]: (...args: unknown[]) => void };
type ReinosSocket = Socket<AnyEvents, AnyEvents, AnyEvents, SocketData>;
type Handlers = {
  [K in ReinosOp]: (
    userId: string,
    input: ReinosParsed<K>,
  ) => Promise<ReinosOutput<K>>;
};

const LIMIT = { limit: 15, windowMs: 1_000 };
/** Operações caras ou que incomodam os outros têm limite próprio. */
const STRICT: Partial<Record<ReinosOp, { limit: number; windowMs: number }>> = {
  find: { limit: 8, windowMs: 10_000 },
  battle_start: { limit: 3, windowMs: 10_000 },
  battle_finish: { limit: 6, windowMs: 10_000 },
  chat_send: { limit: 4, windowMs: 8_000 },
  friend_add: { limit: 10, windowMs: 60_000 },
  clan_create: { limit: 3, windowMs: 60_000 },
  ranking: { limit: 10, windowMs: 10_000 },
};

/**
 * Só transporte: autentica, valida com Zod, limita a frequência e entrega ao
 * serviço certo. Um evento só (`reinos:call`), com a operação no corpo.
 */
@WebSocketGateway({ namespace: REINOS_NAMESPACE })
export class ReinosGateway
  implements
    OnGatewayInit<Namespace>,
    OnGatewayConnection<ReinosSocket>,
    OnGatewayDisconnect<ReinosSocket>
{
  private readonly logger = new Logger(ReinosGateway.name);
  private readonly limiter = new RateLimiter();
  private readonly handlers: Handlers;

  constructor(
    private readonly verifier: JwtVerifier,
    private readonly profiles: ProfilesService,
    private readonly hub: ReinosHub,
    private readonly villages: VillageService,
    private readonly clans: ClanService,
    battles: BattleService,
    wars: WarService,
    social: SocialService,
  ) {
    this.handlers = {
      load: (id) => villages.act(id, () => undefined, true),
      build: (id, i) =>
        villages.act(id, (v, now) => rules.build(v, i.type, i.x, i.y, now)),
      move: (id, i) => villages.act(id, (v) => rules.move(v, i.id, i.x, i.y)),
      upgrade: (id, i) =>
        villages.act(id, (v, now) => rules.upgrade(v, i.id, now)),
      cancel: (id, i) => villages.act(id, (v) => rules.cancel(v, i.id)),
      rush: (id, i) => villages.rush(id, i),
      collect: (id, i) =>
        villages.act(id, (v, now) => rules.collect(v, i.id, now)),
      train: (id, i) =>
        villages.act(id, (v, now) => rules.train(v, i.unit, i.count, now)),
      untrain: (id, i) =>
        villages.act(id, (v, now) => rules.untrain(v, i.index, now)),
      research: (id, i) =>
        villages.act(id, (v, now) => rules.research(v, i.troop, now)),
      hero: (id, i) =>
        villages.act(id, (v, now) => rules.raiseHero(v, i.hero, now)),
      buy_theme: (id, i) => villages.act(id, (v) => rules.buyTheme(v, i.theme)),
      buy_shield: (id) => villages.buyShield(id),
      claim: (id, i) => villages.act(id, (v) => rules.claimGoal(v, i.id)),
      tutorial_done: (id) => villages.act(id, (v) => rules.finishTutorial(v)),
      find: (id) => battles.find(id),
      battle_start: (id, i) => battles.start(id, i.warSlot),
      battle_commands: (id, i) =>
        battles.commands(id, i.battleId, i.from, i.commands),
      battle_finish: (id, i) => battles.finish(id, i.battleId),
      battle_resume: (id) => battles.resume(id),
      history: (id) => battles.history(id),
      replay: (id, i) => battles.replay(id, i.battleId),
      war_scout: async (id, i) => (await wars.target(id, i.slot)).opponent,
      ranking: (id, i) => social.ranking(id, i.scope),
      visit: (_, i) => social.visit(i.userId),
      friends: (id) => social.friends(id),
      friend_add: (id, i) => social.addFriend(id, i.tag),
      friend_accept: (id, i) => social.acceptFriend(id, i.userId),
      friend_remove: (id, i) => social.removeFriend(id, i.userId),
      chat_list: (id, i) => social.messages(id, i.channel),
      chat_send: (id, i) => social.say(id, i.channel, i.text),
      notices: (id) => social.notices(id),
      clan_create: (id, i) => clans.create(id, i),
      clan_edit: (id, i) => clans.edit(id, i),
      clan_search: (_, i) => clans.search(i.query),
      clan_view: (id, i) => clans.view(id, i.clanId),
      clan_join: (id, i) => clans.join(id, i.clanId),
      clan_decide: (id, i) => clans.decide(id, i.userId, i.accept),
      clan_leave: (id) => clans.leave(id),
      clan_kick: (id, i) => clans.kick(id, i.userId),
      clan_role: (id, i) => clans.role(id, i.userId, i.role),
      donate_ask: (id) => clans.ask(id),
      donate: (id, i) => clans.donate(id, i.requestId, i.troop),
      war: (id) => wars.view(id),
      war_search: (id) => wars.search(id, true),
      war_cancel: (id) => wars.search(id, false),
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
          await this.villages.ensure(user.id);
          (socket.data as SocketData).user = user;
          const clanId = await this.clans.clanIdOf(user.id);
          await socket.join(this.hub.channels(user.id, clanId));
          next();
        })
        .catch((error: unknown) => {
          if (!(error instanceof DomainError)) this.logger.error(error);
          next(new Error('UNAUTHENTICATED'));
        });
    });
  }

  handleConnection(socket: ReinosSocket): void {
    this.hub.enter(socket.data.user.id);
  }

  handleDisconnect(socket: ReinosSocket): void {
    const userId = socket.data.user?.id;
    if (!userId) return;
    this.hub.leave(userId);
    if (!this.hub.isOnline(userId)) this.limiter.forget(userId);
  }

  @SubscribeMessage(ReinosEvents.CALL)
  async onCall(
    @ConnectedSocket() socket: ReinosSocket,
    @MessageBody() body: unknown,
  ): Promise<Ack<unknown>> {
    const call = reinosCallSchema.safeParse(body);
    if (!call.success || !Object.hasOwn(REINOS_OPS, call.data.op))
      return refuse('INVALID_PAYLOAD', 'Operação inválida');
    const op = call.data.op as ReinosOp;
    const userId = socket.data.user.id;
    const strict = STRICT[op];
    if (
      !this.limiter.allow(userId, LIMIT.limit, LIMIT.windowMs) ||
      (strict &&
        !this.limiter.allow(`${userId}:${op}`, strict.limit, strict.windowMs))
    )
      return refuse('RATE_LIMITED', 'Calma! Tente de novo em instantes');
    const input = REINOS_OPS[op].safeParse(call.data.data ?? {});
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
        `reinos ${op} falhou`,
        error instanceof Error ? error.stack : String(error),
      );
      Sentry.captureException(error);
      return refuse('INTERNAL', 'Erro interno');
    }
  }
}

function refuse(
  code: Extract<Ack<never>, { ok: false }>['error']['code'],
  message: string,
): Ack<never> {
  return { ok: false, error: { code, message } };
}
