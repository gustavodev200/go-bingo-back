import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  PELEJA_CARD_IDS,
  PELEJA_CARDS,
  PELEJA_FRIENDLY_LEVEL,
  PELEJA_ODDS,
  PELEJA_TICK_MS,
  pelejaRank,
  PelejaEvents,
  PelejaSim,
  type PelejaCardId,
  type PelejaEnd,
  type PelejaHand,
  type PelejaLive,
  type PelejaMe,
  type PelejaMode,
  type PelejaMove,
  type PelejaRival,
  type PelejaSide,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { RANDOM_INT, type RandomInt } from '../core/random';
import { botThink } from './bot';
import { PelejaHub } from './peleja-hub';
import { PelejaPlayerService } from './player.service';

/** Folga entre a jogada chegar e valer: tempo de alcançar os dois aparelhos. */
const LEAD_TICKS = 6;
const COUNTDOWN_MS = 3_200;
const BEAT_TICKS = 10;
const ROOM_TTL_MS = 15 * 60_000;
const CHALLENGE_TTL_MS = 45_000;
/** Sem ninguém conectado por este tempo, a partida em andamento é entregue. */
const GONE_MS = 60_000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['Boneco de Mestre Zuza', 'Espantalho Valente', 'Mamulengo Teimoso', 'Boneca de Pano Brava']; // prettier-ignore

interface Seat {
  userId: string | null;
  info: PelejaRival;
  levels: Partial<Record<PelejaCardId, number>>;
  /** Mão (4 primeiras) e fila de compra. */
  pile: PelejaCardId[];
  goneSince: number | null;
}
interface Match {
  id: string;
  mode: PelejaMode;
  sim: PelejaSim;
  seats: [Seat, Seat];
  log: PelejaMove[];
  startsAt: number;
  botAt: number;
  gaveUp: boolean;
  closing: boolean;
}
interface Waiting {
  me: PelejaMe;
  since: number;
}

/** Partidas ao vivo, fila, salas e desafios. Tudo em memória, com o servidor como juiz. */
@Injectable()
export class PelejaMatchService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(PelejaMatchService.name);
  private readonly matches = new Map<string, Match>();
  private readonly byUser = new Map<string, Match>();
  private readonly queue = new Map<string, Waiting>();
  private readonly rooms = new Map<string, { host: string; at: number }>();
  private readonly challenges = new Map<string, number>();
  /** Quem está no meio de entrar numa partida (evita entrada dupla). */
  private readonly entering = new Set<string>();
  private loop: ReturnType<typeof setInterval> | null = null;
  private lastPairing = 0;

  constructor(
    private readonly players: PelejaPlayerService,
    private readonly hub: PelejaHub,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
  ) {}

  onApplicationBootstrap(): void {
    this.loop = setInterval(() => this.pulse(), PELEJA_TICK_MS);
  }
  onApplicationShutdown(): void {
    if (this.loop) clearInterval(this.loop);
  }

  // ----- Entrada ------------------------------------------------------------

  isBusy(userId: string): boolean {
    return this.byUser.has(userId);
  }
  status(userId: string) {
    const match = this.byUser.get(userId);
    return {
      live: match ? this.view(match, this.sideOf(match, userId)) : null,
      queued: this.queue.has(userId),
      room: this.roomOf(userId),
    };
  }

  async enqueue(userId: string): Promise<void> {
    this.mustBeFree(userId);
    this.leave(userId);
    const me = await this.players.me(userId);
    this.mustBeFree(userId);
    if (this.hub.isOnline(userId))
      this.queue.set(userId, { me, since: Date.now() });
  }
  /** Sai da fila e desfaz a sala; não mexe em partida em andamento. */
  leave(userId: string): void {
    this.queue.delete(userId);
    const code = this.roomOf(userId);
    if (code) this.rooms.delete(code);
    for (const key of this.challenges.keys())
      if (key.startsWith(`${userId}:`)) this.challenges.delete(key);
  }

  async train(userId: string): Promise<void> {
    await this.enter([userId], async () => {
      const me = await this.players.me(userId);
      const seat = this.seat(me, 'cpu');
      this.start('cpu', [seat, this.botSeat(me, seat.info.towers)]);
    });
  }

  createRoom(userId: string): { code: string } {
    this.mustBeFree(userId);
    const known = this.roomOf(userId);
    if (known) return { code: known };
    this.leave(userId);
    let code: string;
    do
      code = Array.from(
        { length: 5 },
        () => CODE_CHARS[this.random(0, CODE_CHARS.length)],
      ).join('');
    while (this.rooms.has(code));
    this.rooms.set(code, { host: userId, at: Date.now() });
    return { code };
  }
  async joinRoom(userId: string, code: string): Promise<void> {
    const room = this.rooms.get(code);
    if (!room || !this.hub.isOnline(room.host))
      throw new DomainError('NOT_FOUND', 'Sala não encontrada ou já encerrada');
    if (room.host === userId)
      throw new DomainError('INVALID_STATE', 'Essa sala é sua: mande o código para alguém'); // prettier-ignore
    await this.friendly(room.host, userId);
  }

  async challenge(userId: string, targetId: string): Promise<void> {
    this.mustBeFree(userId);
    if (!(await this.players.areFriends(userId, targetId)))
      throw new DomainError('INVALID_STATE', 'Só dá para desafiar amigos');
    if (!this.hub.isOnline(targetId))
      throw new DomainError('INVALID_STATE', 'Seu amigo não está com a Peleja aberta'); // prettier-ignore
    if (this.isBusy(targetId))
      throw new DomainError('GAME_IN_PROGRESS', 'Seu amigo está no meio de uma peleja'); // prettier-ignore
    const me = await this.players.me(userId);
    this.challenges.set(`${userId}:${targetId}`, Date.now());
    this.hub.send(targetId, PelejaEvents.CHALLENGE, {
      from: userId,
      name: me.name,
      trophies: me.trophies,
    });
  }
  async answer(userId: string, from: string, accept: boolean): Promise<void> {
    const key = `${from}:${userId}`;
    const at = this.challenges.get(key);
    this.challenges.delete(key);
    if (!at || Date.now() - at > CHALLENGE_TTL_MS) {
      if (accept) throw new DomainError('NOT_FOUND', 'O desafio já expirou');
      return;
    }
    if (!accept) {
      this.hub.send(from, PelejaEvents.ROOM, { refused: true });
      return;
    }
    if (!this.hub.isOnline(from))
      throw new DomainError('NOT_FOUND', 'Quem desafiou já saiu');
    await this.friendly(from, userId);
  }

  private friendly(a: string, b: string): Promise<void> {
    return this.enter([a, b], async () => {
      const [ma, mb] = await Promise.all([
        this.players.me(a),
        this.players.me(b),
      ]);
      this.start('friend', [this.seat(ma, 'friend'), this.seat(mb, 'friend')]);
    });
  }

  private mustBeFree(userId: string): void {
    if (this.isBusy(userId) || this.entering.has(userId))
      throw new DomainError('GAME_IN_PROGRESS', 'Termine a peleja atual primeiro'); // prettier-ignore
  }
  private async enter(ids: string[], open: () => Promise<void>): Promise<void> {
    for (const id of ids)
      if (this.isBusy(id) || this.entering.has(id))
        throw new DomainError('GAME_IN_PROGRESS', 'Alguém já está em outra peleja'); // prettier-ignore
    for (const id of ids) this.entering.add(id);
    try {
      await open();
      for (const id of ids) this.leave(id);
    } finally {
      for (const id of ids) this.entering.delete(id);
    }
  }
  private roomOf(userId: string): string | null {
    for (const [code, room] of this.rooms)
      if (room.host === userId) return code;
    return null;
  }

  // ----- Montagem -----------------------------------------------------------

  private seat(me: PelejaMe, mode: PelejaMode): Seat {
    const deck = me.state.decks[me.state.deck];
    const even = mode === 'friend';
    const levels = Object.fromEntries(
      deck.map((c) => [
        c,
        even ? PELEJA_FRIENDLY_LEVEL : (me.state.cards[c]?.l ?? 1),
      ]),
    );
    const sum = deck.reduce((n, c) => n + (levels[c] ?? 1), 0);
    return {
      userId: me.userId,
      info: {
        userId: me.userId,
        name: me.name,
        trophies: me.trophies,
        towers: Math.round(sum / deck.length),
      },
      levels,
      pile: this.shuffle(deck),
      goneSince: this.hub.isOnline(me.userId) ? null : Date.now(),
    };
  }
  private botSeat(me: PelejaMe, level: number): Seat {
    const { tier } = pelejaRank(me.best);
    const open = PELEJA_CARD_IDS.filter(
      (c) => PELEJA_ODDS[PELEJA_CARDS[c].rarity].tier <= tier,
    );
    const of = (kind: string, n: number) =>
      this.shuffle(open.filter((c) => PELEJA_CARDS[c].kind === kind)).slice(0, n); // prettier-ignore
    const deck = [...of('troop', 6), ...of('building', 1), ...of('spell', 1)];
    return {
      userId: null,
      info: {
        userId: null,
        name: BOT_NAMES[this.random(0, BOT_NAMES.length)],
        trophies: me.trophies,
        towers: level,
      },
      levels: Object.fromEntries(deck.map((c) => [c, level])),
      pile: this.shuffle(deck),
      goneSince: null,
    };
  }
  private shuffle<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.random(0, i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  private start(mode: PelejaMode, seats: [Seat, Seat]): Match {
    const match: Match = {
      id: randomUUID(),
      mode,
      sim: new PelejaSim([seats[0].info.towers, seats[1].info.towers]),
      seats,
      log: [],
      startsAt: Date.now() + COUNTDOWN_MS,
      botAt: 60,
      gaveUp: false,
      closing: false,
    };
    this.matches.set(match.id, match);
    for (const s of seats) if (s.userId) this.byUser.set(s.userId, match);
    seats.forEach((s, side) => {
      if (s.userId)
        this.hub.send(s.userId, PelejaEvents.MATCH, this.view(match, side as PelejaSide)); // prettier-ignore
    });
    return match;
  }

  private view(m: Match, side: PelejaSide): PelejaLive {
    return {
      id: m.id,
      mode: m.mode,
      side,
      players: [m.seats[0].info, m.seats[1].info],
      tick: (Date.now() - m.startsAt) / PELEJA_TICK_MS,
      log: m.log,
      hand: handOf(m.seats[side]),
    };
  }
  private sideOf(m: Match, userId: string): PelejaSide {
    return m.seats[0].userId === userId ? 0 : 1;
  }

  // ----- Jogadas ------------------------------------------------------------

  play(userId: string, card: PelejaCardId, x: number, y: number): void {
    const m = this.current(userId);
    this.commit(m, this.sideOf(m, userId), card, Math.round(x), Math.round(y));
  }
  private commit(
    m: Match,
    side: PelejaSide,
    card: PelejaCardId,
    x: number,
    y: number,
  ): void {
    const seat = m.seats[side];
    const { sim } = m;
    if (sim.verdict || Date.now() < m.startsAt)
      throw new DomainError('INVALID_STATE', 'A peleja não está valendo');
    const slot = seat.pile.indexOf(card);
    if (slot < 0 || slot > 3)
      throw new DomainError('INVALID_MOVE', 'Essa carta não está na sua mão');
    if (sim.spare(side) < PELEJA_CARDS[card].cost * 1000)
      throw new DomainError('INVALID_MOVE', 'Falta fôlego');
    if (!sim.canDrop(side, card, x, y))
      throw new DomainError('INVALID_MOVE', 'Não dá para soltar aí');
    // A carta jogada vai para o fim; a próxima ocupa o lugar dela na mão.
    seat.pile[slot] = seat.pile[4];
    seat.pile.splice(4, 1);
    seat.pile.push(card);
    const move: PelejaMove = {
      t: sim.tick + LEAD_TICKS,
      side,
      card,
      level: seat.levels[card] ?? 1,
      x,
      y,
    };
    sim.add(move);
    m.log.push(move);
    this.tell(m, PelejaEvents.MOVE, move);
    if (seat.userId)
      this.hub.send(seat.userId, PelejaEvents.HAND, handOf(seat));
  }
  emote(userId: string, id: number): void {
    const m = this.current(userId);
    this.tell(m, PelejaEvents.EMOTE, { side: this.sideOf(m, userId), id });
  }
  surrender(userId: string): void {
    const m = this.current(userId);
    this.forfeit(m, this.sideOf(m, userId));
  }
  private forfeit(m: Match, loser: PelejaSide): void {
    if (m.sim.verdict) return;
    const crowns = m.sim.crowns();
    const winner: PelejaSide = loser === 0 ? 1 : 0;
    crowns[winner] = 3;
    m.gaveUp = true;
    m.sim.verdict = { winner, crowns, tick: m.sim.tick };
    void this.close(m);
  }
  private current(userId: string): Match {
    const m = this.byUser.get(userId);
    if (!m) throw new DomainError('NOT_FOUND', 'Nenhuma peleja em andamento');
    return m;
  }

  /** Conexão do jogador mudou: avisa o rival e marca a ausência. */
  linkChanged(userId: string): void {
    const online = this.hub.isOnline(userId);
    if (!online) this.leave(userId);
    const m = this.byUser.get(userId);
    if (!m) return;
    const side = this.sideOf(m, userId);
    m.seats[side].goneSince = online ? null : Date.now();
    const rival = m.seats[1 - side].userId;
    if (rival) this.hub.send(rival, PelejaEvents.LINK, { online });
  }

  // ----- Relógio ------------------------------------------------------------

  pulse(now = Date.now()): void {
    for (const m of this.matches.values()) {
      try {
        this.advance(m, now);
      } catch (error) {
        // Uma partida com defeito não pode parar as outras.
        this.logger.error(error);
        Sentry.captureException(error);
        this.drop(m);
      }
    }
    if (now - this.lastPairing < 1_000) return;
    this.lastPairing = now;
    this.pair(now);
    for (const [code, room] of this.rooms)
      if (now - room.at > ROOM_TTL_MS) this.rooms.delete(code);
    for (const [key, at] of this.challenges)
      if (now - at > CHALLENGE_TTL_MS) this.challenges.delete(key);
  }

  private advance(m: Match, now: number): void {
    const { sim } = m;
    if (m.closing) return;
    const goal = Math.floor((now - m.startsAt) / PELEJA_TICK_MS);
    // Depois de um engasgo, recupera aos poucos em vez de travar todo mundo.
    for (let n = 0; n < 40 && sim.tick < goal && !sim.verdict; n++) {
      sim.step();
      sim.fx.length = 0;
      if (sim.tick % BEAT_TICKS === 0)
        this.tell(m, PelejaEvents.TICK, { t: sim.tick, h: sim.hash() });
      this.runBots(m);
    }
    if (!sim.verdict)
      for (const side of [0, 1] as const) {
        const gone = m.seats[side].goneSince;
        if (gone && now - gone > GONE_MS) return this.forfeit(m, side);
      }
    if (sim.verdict) void this.close(m);
  }

  private runBots(m: Match): void {
    if (m.sim.tick < m.botAt || m.sim.verdict) return;
    m.botAt = m.sim.tick + this.random(24, 50);
    m.seats.forEach((seat, i) => {
      if (seat.userId) return;
      const side = i as PelejaSide;
      const move = botThink(m.sim, side, seat.pile.slice(0, 4), this.random);
      if (move)
        this.commit(m, side, move.card, Math.round(move.x), Math.round(move.y));
    });
  }

  /** Junta por troféus; a faixa cresce com a espera até aceitar qualquer um. */
  private pair(now: number): void {
    const list = [...this.queue.values()].sort((a, b) => a.since - b.since);
    const used = new Set<string>();
    for (const a of list) {
      if (used.has(a.me.userId) || !this.queue.has(a.me.userId)) continue;
      const range = (w: Waiting) => 120 + ((now - w.since) / 1000) * 40;
      const b = list
        .filter((w) => w !== a && !used.has(w.me.userId))
        .map((w) => ({ w, gap: Math.abs(w.me.trophies - a.me.trophies) }))
        .filter(({ w, gap }) => gap <= Math.max(range(a), range(w)))
        .sort((x, y) => x.gap - y.gap)[0]?.w;
      if (!b) continue;
      const ids = [a.me.userId, b.me.userId];
      ids.forEach((id) => {
        used.add(id);
        this.queue.delete(id);
      });
      this.enter(ids, async () => {
        // Relê: o baralho pode ter mudado durante a espera.
        const [ma, mb] = await Promise.all(
          ids.map((id) => this.players.me(id)),
        );
        this.start('ranked', [
          this.seat(ma, 'ranked'),
          this.seat(mb, 'ranked'),
        ]);
      }).catch((error: unknown) => {
        this.logger.error(error);
        Sentry.captureException(error);
        for (const id of ids)
          this.hub.send(id, PelejaEvents.ROOM, { failed: true });
      });
    }
  }

  private async close(m: Match): Promise<void> {
    if (m.closing) return;
    m.closing = true;
    const verdict = m.sim.verdict!;
    const finish = () =>
      this.players.finish({
        id: m.id,
        mode: m.mode,
        users: [m.seats[0].userId, m.seats[1].userId],
        names: [m.seats[0].info.name, m.seats[1].info.name],
        verdict,
      });
    let prizes: Awaited<ReturnType<typeof finish>> | null = null;
    try {
      // Uma segunda chance para tropeço de banco; o id da partida impede pagar duas vezes.
      prizes = await finish().catch(() => finish());
    } catch (error) {
      this.logger.error(error);
      Sentry.captureException(error);
    }
    this.drop(m);
    m.seats.forEach((seat, side) => {
      if (!seat.userId) return;
      const prize = prizes?.get(seat.userId);
      const end: PelejaEnd = {
        id: m.id,
        mode: m.mode,
        side: side as PelejaSide,
        verdict,
        gaveUp: m.gaveUp,
        rival: m.seats[1 - side].info,
        trophies: prize?.trophies ?? 0,
        coins: prize?.coins ?? 0,
        pack: prize?.pack ?? null,
        promoted: prize?.promoted ?? null,
      };
      this.hub.send(seat.userId, PelejaEvents.END, end);
    });
  }
  private drop(m: Match): void {
    this.matches.delete(m.id);
    for (const s of m.seats)
      if (s.userId && this.byUser.get(s.userId) === m) this.byUser.delete(s.userId); // prettier-ignore
  }
  private tell(m: Match, event: string, data: unknown): void {
    for (const s of m.seats) if (s.userId) this.hub.send(s.userId, event, data);
  }
}

const handOf = (seat: Seat): PelejaHand => ({
  cards: seat.pile.slice(0, 4),
  next: seat.pile[4],
});
