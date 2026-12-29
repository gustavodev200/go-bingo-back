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
  PELEJA_TICK_MS,
  PELEJA_SHORT_TICKS,
  pelejaLevel,
  pelejaRank,
  pelejaSideOf,
  pelejaUnlocked,
  PelejaEvents,
  PelejaSim,
  type PelejaCardId,
  type PelejaEnd,
  type PelejaHand,
  type PelejaLive,
  type PelejaMe,
  type PelejaMode,
  type PelejaMove,
  type PelejaParty,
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
/** Nas duplas, um robô segura o lugar de quem caiu depois deste tempo. */
const STAND_IN_MS = 8_000;
/** Trocar de aplicativo para mandar o convite não pode desfazer a sala. */
const AWAY_MS = 90_000;
const PARTY_TTL_MS = 60 * 60_000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['Dublê Um', 'Capa Reserva', 'Manequim', 'Sparring'];

interface Seat {
  userId: string | null;
  info: PelejaRival;
  levels: Partial<Record<PelejaCardId, number>>;
  /** Mão (4 primeiras) e fila de compra. */
  pile: PelejaCardId[];
  goneSince: number | null;
  /** Pediu para encerrar. */
  quit: boolean;
}
interface Match {
  id: string;
  mode: PelejaMode;
  sim: PelejaSim;
  /** Dois ou quatro; lugar par joga no lado 0. */
  seats: Seat[];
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
/** Sozinho ou em par na fila de duplas. */
interface Squad {
  ids: string[];
  trophies: number;
  since: number;
}
interface Party {
  code: string;
  members: PelejaMe[];
  at: number;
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
  private squads: Squad[] = [];
  private readonly parties = new Map<string, Party>();
  /** Quem tem sala ou equipe e perdeu a conexão, desde quando. */
  private readonly away = new Map<string, number>();
  /** De quem para quem; o valor diz quando e se é convite de equipe. */
  private readonly challenges = new Map<
    string,
    { at: number; party: string | null }
  >();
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
      live: match ? this.view(match, this.seatOf(match, userId)) : null,
      queued: this.queue.has(userId)
        ? ('solo' as const)
        : this.squadOf(userId)
          ? ('duo' as const)
          : null,
      room: this.roomOf(userId),
      party: this.partyView(this.partyOf(userId)),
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
  /** Sai da fila, desfaz a sala e deixa a equipe; não mexe em partida em andamento. */
  leave(userId: string): void {
    this.stopWaiting(userId);
    this.away.delete(userId);
    const party = this.partyOf(userId);
    if (party) {
      party.members = party.members.filter((m) => m.userId !== userId);
      if (!party.members.length) this.parties.delete(party.code);
      this.hub.send(userId, PelejaEvents.PARTY, null);
      this.tellParty(party);
    }
    const code = this.roomOf(userId);
    if (code) this.rooms.delete(code);
    for (const key of this.challenges.keys())
      if (key.startsWith(`${userId}:`)) this.challenges.delete(key);
  }

  /** Para de procurar; a equipe continua montada. */
  private stopWaiting(userId: string): void {
    this.queue.delete(userId);
    const squad = this.squadOf(userId);
    if (!squad) return;
    this.squads = this.squads.filter((s) => s !== squad);
    this.tellParty(this.partyOf(userId));
  }
  private squadOf(userId: string): Squad | undefined {
    return this.squads.find((s) => s.ids.includes(userId));
  }

  // ----- Duplas -------------------------------------------------------------

  private partyOf(userId: string): Party | undefined {
    for (const p of this.parties.values())
      if (p.members.some((m) => m.userId === userId)) return p;
    return undefined;
  }
  private partyView(p: Party | undefined): PelejaParty | null {
    if (!p) return null;
    return {
      code: p.code,
      host: p.members[0].userId,
      members: p.members.map((m) => ({
        userId: m.userId,
        name: m.name,
        trophies: m.trophies,
        level: pelejaLevel(m.xp).level,
      })),
      searching: !!this.squadOf(p.members[0].userId),
    };
  }
  private tellParty(p: Party | undefined): void {
    if (!p?.members.length) return;
    const view = this.partyView(p);
    for (const m of p.members)
      this.hub.send(m.userId, PelejaEvents.PARTY, view);
  }
  /** A equipe de quem manda nela. */
  private led(userId: string): Party {
    const party = this.partyOf(userId);
    if (!party) throw new DomainError('NOT_FOUND', 'Você não está numa equipe');
    if (party.members[0].userId !== userId)
      throw new DomainError('INVALID_STATE', 'Só quem criou a equipe pode fazer isso'); // prettier-ignore
    return party;
  }
  async createParty(userId: string): Promise<PelejaParty> {
    this.mustBeFree(userId);
    const known = this.partyOf(userId);
    if (known) return this.partyView(known)!;
    const me = await this.players.me(userId);
    this.mustBeFree(userId);
    // Dois toques seguidos: vale a primeira equipe.
    const twin = this.partyOf(userId);
    if (twin) return this.partyView(twin)!;
    this.leave(userId);
    const party: Party = {
      code: this.newCode(),
      members: [me],
      at: Date.now(),
    };
    this.parties.set(party.code, party);
    return this.partyView(party)!;
  }
  async joinParty(userId: string, code: string): Promise<void> {
    this.mustBeFree(userId);
    const me = await this.players.me(userId);
    this.mustBeFree(userId);
    const party = this.parties.get(code);
    if (!party)
      throw new DomainError('NOT_FOUND', 'Equipe não encontrada ou já desfeita'); // prettier-ignore
    if (this.partyOf(userId) === party) return this.tellParty(party);
    if (party.members.length >= 4)
      throw new DomainError('INVALID_STATE', 'Essa equipe já está completa');
    this.leave(userId);
    this.stopWaiting(party.members[0].userId);
    party.members.push(me);
    this.tellParty(party);
  }
  async inviteParty(userId: string, targetId: string): Promise<void> {
    const party = this.led(userId);
    await this.summon(userId, targetId, party.code);
  }
  /** Gira os três convidados pelos lugares: em três toques passa por todos os times possíveis. */
  mixParty(userId: string): void {
    const party = this.led(userId);
    const [host, ...rest] = party.members;
    if (rest.length) party.members = [host, ...rest.slice(1), rest[0]];
    this.tellParty(party);
  }
  /** Amistoso entre os quatro da equipe. */
  async startParty(userId: string): Promise<void> {
    const party = this.led(userId);
    if (party.members.length !== 4)
      throw new DomainError('INVALID_STATE', 'Faltam jogadores: são quatro');
    const [a, c, b, d] = party.members.map((m) => m.userId);
    this.allHere(party);
    await this.duel('friend', [a, b, c, d]);
  }
  /** Procura rivais: sozinho ganha um par; em equipe de dois, joga junto. */
  async duoQueue(userId: string): Promise<void> {
    this.mustBeFree(userId);
    const party = this.partyOf(userId) && this.led(userId);
    if (party && party.members.length > 2)
      throw new DomainError('INVALID_STATE', 'Para procurar rivais, a equipe precisa ter até dois'); // prettier-ignore
    if (party) this.allHere(party);
    const ids = party ? party.members.map((m) => m.userId) : [userId];
    const mes = await Promise.all(ids.map((id) => this.players.me(id)));
    ids.forEach((id) => this.mustBeFree(id));
    // Alguém pode ter saído ou entrado durante a consulta.
    if (party && party.members.map((m) => m.userId).join() !== ids.join())
      throw new DomainError('INVALID_STATE', 'A equipe mudou. Tente de novo');
    ids.forEach((id) => this.stopWaiting(id));
    if (!party) this.leave(userId);
    if (!ids.every((id) => this.hub.isOnline(id))) return;
    this.squads.push({
      ids,
      trophies: Math.round(
        mes.reduce((n, m) => n + m.trophies, 0) / mes.length,
      ),
      since: Date.now(),
    });
    this.tellParty(party || undefined);
  }
  /** Completa com robôs: o par primeiro, depois os rivais. */
  async duoBots(userId: string): Promise<void> {
    this.mustBeFree(userId);
    const party = this.partyOf(userId) && this.led(userId);
    if (party) this.allHere(party);
    const [a, c = null, b = null, d = null] = party
      ? party.members.map((m) => m.userId)
      : [userId];
    if (d) return this.startParty(userId);
    await this.duel('cpu', [a, b, c, d]);
  }
  private allHere(party: Party): void {
    const out = party.members.find((m) => !this.hub.isOnline(m.userId));
    if (out)
      throw new DomainError('INVALID_STATE', `${out.name} está sem conexão`);
  }
  /** Abre a partida de quatro lugares; lugar vazio fica com um robô. */
  private duel(mode: PelejaMode, ids: (string | null)[]): Promise<void> {
    const real = ids.filter((id): id is string => id !== null);
    return this.enter(real, async () => {
      const mes = await Promise.all(real.map((id) => this.players.me(id)));
      const lead = mes[0];
      const first = this.seat(lead, mode);
      const used = new Set<string>();
      this.start(
        mode,
        ids.map((id, i) => {
          if (i === 0) return first;
          const me = mes.find((m) => m.userId === id);
          return me
            ? this.seat(me, mode)
            : this.botSeat(lead, first.info.towers, used);
        }),
      );
    });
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
    const code = this.newCode();
    this.rooms.set(code, { host: userId, at: Date.now() });
    return { code };
  }
  private newCode(): string {
    let code: string;
    do
      code = Array.from(
        { length: 5 },
        () => CODE_CHARS[this.random(0, CODE_CHARS.length)],
      ).join('');
    while (this.rooms.has(code) || this.parties.has(code));
    return code;
  }
  async joinRoom(userId: string, code: string): Promise<void> {
    const room = this.rooms.get(code);
    if (!room)
      throw new DomainError('NOT_FOUND', 'Sala não encontrada ou já encerrada');
    if (!this.hub.isOnline(room.host))
      throw new DomainError('INVALID_STATE', 'Quem criou a sala está fora do jogo. Tente de novo em instantes'); // prettier-ignore
    if (room.host === userId)
      throw new DomainError('INVALID_STATE', 'Essa sala é sua: mande o código para alguém'); // prettier-ignore
    await this.friendly(room.host, userId);
  }

  challenge(userId: string, targetId: string): Promise<void> {
    return this.summon(userId, targetId, null);
  }
  /** Chama um amigo para um duelo ou para a equipe `party`. */
  private async summon(
    userId: string,
    targetId: string,
    party: string | null,
  ): Promise<void> {
    this.mustBeFree(userId);
    if (!(await this.players.areFriends(userId, targetId)))
      throw new DomainError('INVALID_STATE', 'Só dá para desafiar amigos');
    if (!this.hub.isOnline(targetId))
      throw new DomainError('INVALID_STATE', 'Seu amigo não está com o jogo aberto'); // prettier-ignore
    if (this.isBusy(targetId))
      throw new DomainError('GAME_IN_PROGRESS', 'Seu amigo está no meio de um duelo'); // prettier-ignore
    const me = await this.players.me(userId);
    this.challenges.set(`${userId}:${targetId}`, { at: Date.now(), party });
    this.hub.send(targetId, PelejaEvents.CHALLENGE, {
      from: userId,
      name: me.name,
      trophies: me.trophies,
      party: party !== null,
    });
  }
  async answer(userId: string, from: string, accept: boolean): Promise<void> {
    const key = `${from}:${userId}`;
    const call = this.challenges.get(key);
    this.challenges.delete(key);
    if (!call || Date.now() - call.at > CHALLENGE_TTL_MS) {
      if (accept) throw new DomainError('NOT_FOUND', 'O desafio já expirou');
      return;
    }
    if (!accept) {
      this.hub.send(from, PelejaEvents.ROOM, { refused: true });
      return;
    }
    if (call.party) return this.joinParty(userId, call.party);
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
      throw new DomainError('GAME_IN_PROGRESS', 'Termine o duelo atual primeiro'); // prettier-ignore
  }
  private async enter(ids: string[], open: () => Promise<void>): Promise<void> {
    for (const id of ids)
      if (this.isBusy(id) || this.entering.has(id))
        throw new DomainError('GAME_IN_PROGRESS', 'Alguém já está em outro duelo'); // prettier-ignore
    for (const id of ids) this.entering.add(id);
    try {
      await open();
      // A equipe continua montada para a revanche.
      for (const id of ids) {
        this.stopWaiting(id);
        const code = this.roomOf(id);
        if (code) this.rooms.delete(code);
      }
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
        level: pelejaLevel(me.xp).level,
      },
      levels,
      pile: this.shuffle(deck),
      goneSince: this.hub.isOnline(me.userId) ? null : Date.now(),
      quit: false,
    };
  }
  private botSeat(
    me: PelejaMe,
    level: number,
    used: Set<string> = new Set(),
  ): Seat {
    const { tier } = pelejaRank(me.best);
    const open = PELEJA_CARD_IDS.filter((c) => pelejaUnlocked(c, tier));
    const of = (kind: string, n: number) =>
      this.shuffle(open.filter((c) => PELEJA_CARDS[c].kind === kind)).slice(0, n); // prettier-ignore
    const names = BOT_NAMES.filter((n) => !used.has(n));
    const name = names[this.random(0, names.length)];
    used.add(name);
    const deck = [...of('troop', 6), ...of('building', 1), ...of('spell', 1)];
    return {
      userId: null,
      info: {
        userId: null,
        name,
        trophies: me.trophies,
        towers: level,
        level: pelejaLevel(me.xp).level,
      },
      levels: Object.fromEntries(deck.map((c) => [c, level])),
      pile: this.shuffle(deck),
      goneSince: null,
      quit: false,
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

  private start(mode: PelejaMode, seats: Seat[]): Match {
    // As torres do time têm o nível médio dos baralhos dele.
    const towers = (side: PelejaSide) => {
      const team = seats.filter((_, i) => pelejaSideOf(i) === side);
      return Math.round(
        team.reduce((n, s) => n + s.info.towers, 0) / team.length,
      );
    };
    const levels = [towers(0), towers(1)] as const;
    seats.forEach((s, i) => (s.info.towers = levels[pelejaSideOf(i)]));
    const match: Match = {
      id: randomUUID(),
      mode,
      sim: new PelejaSim(levels, seats.length > 2),
      seats,
      log: [],
      startsAt: Date.now() + COUNTDOWN_MS,
      botAt: 60,
      gaveUp: false,
      closing: false,
    };
    this.matches.set(match.id, match);
    for (const s of seats) if (s.userId) this.byUser.set(s.userId, match);
    seats.forEach((s, seat) => {
      if (s.userId)
        this.hub.send(s.userId, PelejaEvents.MATCH, this.view(match, seat));
    });
    return match;
  }

  private view(m: Match, seat: number): PelejaLive {
    return {
      id: m.id,
      mode: m.mode,
      duo: m.sim.duo,
      side: pelejaSideOf(seat),
      seat,
      players: m.seats.map((s) => s.info),
      tick: (Date.now() - m.startsAt) / PELEJA_TICK_MS,
      log: m.log,
      hand: handOf(m.seats[seat]),
    };
  }
  private seatOf(m: Match, userId: string): number {
    return m.seats.findIndex((s) => s.userId === userId);
  }

  // ----- Jogadas ------------------------------------------------------------

  play(userId: string, card: PelejaCardId, x: number, y: number): void {
    const m = this.current(userId);
    this.commit(m, this.seatOf(m, userId), card, Math.round(x), Math.round(y));
  }
  private commit(
    m: Match,
    at: number,
    card: PelejaCardId,
    x: number,
    y: number,
  ): void {
    const seat = m.seats[at];
    const side = pelejaSideOf(at);
    const { sim } = m;
    if (sim.verdict || Date.now() < m.startsAt)
      throw new DomainError('INVALID_STATE', 'O duelo não está valendo');
    const slot = seat.pile.indexOf(card);
    if (slot < 0 || slot > 3)
      throw new DomainError('INVALID_MOVE', 'Essa carta não está na sua mão');
    if (sim.spare(at) < PELEJA_CARDS[card].cost * 1000)
      throw new DomainError('INVALID_MOVE', 'Falta mana');
    if (!sim.canDrop(side, card, x, y))
      throw new DomainError('INVALID_MOVE', 'Não dá para soltar aí');
    // A carta jogada vai para o fim; a próxima ocupa o lugar dela na mão.
    seat.pile[slot] = seat.pile[4];
    seat.pile.splice(4, 1);
    seat.pile.push(card);
    const move: PelejaMove = {
      t: sim.tick + LEAD_TICKS,
      side,
      seat: at,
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
    this.tell(m, PelejaEvents.EMOTE, { seat: this.seatOf(m, userId), id });
  }
  /** No um contra um encerra na hora; nas duplas, quando o time inteiro concorda. */
  surrender(userId: string): void {
    const m = this.current(userId);
    const at = this.seatOf(m, userId);
    m.seats[at].quit = true;
    const mate = m.sim.duo ? m.seats[(at + 2) % 4] : null;
    if (!mate?.userId || mate.quit || mate.goneSince)
      return this.forfeit(m, pelejaSideOf(at));
    this.tell(m, PelejaEvents.QUIT, { seat: at });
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
    if (!m) throw new DomainError('NOT_FOUND', 'Nenhum duelo em andamento');
    return m;
  }

  /** Conexão do jogador mudou: avisa os outros e marca a ausência. */
  linkChanged(userId: string): void {
    const online = this.hub.isOnline(userId);
    if (online) this.away.delete(userId);
    else {
      this.stopWaiting(userId);
      if (this.roomOf(userId) || this.partyOf(userId))
        this.away.set(userId, Date.now());
    }
    const m = this.byUser.get(userId);
    if (!m) return;
    const seat = this.seatOf(m, userId);
    m.seats[seat].goneSince = online ? null : Date.now();
    for (const s of m.seats)
      if (s.userId && s.userId !== userId)
        this.hub.send(s.userId, PelejaEvents.LINK, { seat, online });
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
    this.pairDuos(now);
    for (const [id, since] of this.away)
      if (now - since > AWAY_MS) this.leave(id);
    for (const party of this.parties.values())
      if (now - party.at > PARTY_TTL_MS)
        [...party.members].forEach((p) => this.leave(p.userId));
    for (const [code, room] of this.rooms)
      if (now - room.at > ROOM_TTL_MS) this.rooms.delete(code);
    for (const [key, call] of this.challenges)
      if (now - call.at > CHALLENGE_TTL_MS) this.challenges.delete(key);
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
        // Nas duplas, só quando não sobrou ninguém do time.
        const team = m.seats.filter((s, i) => s.userId && pelejaSideOf(i) === side); // prettier-ignore
        if (team.length && team.every((s) => gone(s, now, GONE_MS)))
          return this.forfeit(m, side);
      }
    if (sim.verdict) void this.close(m);
  }

  private runBots(m: Match): void {
    if (m.sim.tick < m.botAt || m.sim.verdict) return;
    m.botAt = m.sim.tick + this.random(24, 50);
    m.seats.forEach((seat, i) => {
      const covers = m.sim.duo && gone(seat, Date.now(), STAND_IN_MS);
      if (seat.userId && !covers) return;
      const side = pelejaSideOf(i);
      const hand = seat.pile.slice(0, 4);
      const move = botThink(m.sim, side, hand, this.random, i);
      if (move)
        this.commit(m, i, move.card, Math.round(move.x), Math.round(move.y));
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

  /** Fila de duplas: quem veio em par joga junto; quem veio só ganha um par. */
  private pairDuos(now: number): void {
    const waiting = [...this.squads].sort((a, b) => a.since - b.since);
    const used = new Set<Squad>();
    const range = (s: Squad) => 150 + ((now - s.since) / 1000) * 40;
    for (const a of waiting) {
      if (used.has(a)) continue;
      const near = waiting
        .filter((s) => s !== a && !used.has(s))
        .map((s) => ({ s, gap: Math.abs(s.trophies - a.trophies) }))
        .filter(({ s, gap }) => gap <= Math.max(range(a), range(s)))
        .sort((x, y) => x.gap - y.gap)
        .map(({ s }) => s);
      const singles = near.filter((s) => s.ids.length === 1);
      const team = a.ids.length === 2 ? [a] : [a, ...singles.splice(0, 1)];
      const pair = near.find((s) => s.ids.length === 2);
      const foes = pair ? [pair] : singles.slice(0, 2);
      const [t, f] = [team, foes].map((g) => g.flatMap((s) => s.ids));
      if (t.length !== 2 || f.length !== 2) continue;
      for (const s of [...team, ...foes]) used.add(s);
      const ids = [t[0], f[0], t[1], f[1]];
      this.squads = this.squads.filter((s) => !used.has(s));
      this.duel('ranked', ids).catch((error: unknown) => {
        this.logger.error(error);
        Sentry.captureException(error);
        for (const id of ids) {
          this.hub.send(id, PelejaEvents.ROOM, { failed: true });
          this.tellParty(this.partyOf(id));
        }
      });
    }
  }

  private async close(m: Match): Promise<void> {
    if (m.closing) return;
    m.closing = true;
    const verdict = m.sim.verdict!;
    const now = Date.now();
    const short = m.gaveUp && verdict.tick < PELEJA_SHORT_TICKS;
    // Quem largou não recebe; amistoso desfeito na largada não paga ninguém.
    const unpaid = m.seats.map(
      (s) =>
        gone(s, now, GONE_MS) || (short && (s.quit || m.mode === 'friend')),
    );
    const finish = () =>
      this.players.finish({
        id: m.id,
        mode: m.mode,
        users: m.seats.map((s) => s.userId),
        names: m.seats.map((s) => s.info.name),
        unpaid,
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
    m.seats.forEach((seat, at) => {
      if (!seat.userId) return;
      const prize = prizes?.get(seat.userId);
      const side = pelejaSideOf(at);
      const end: PelejaEnd = {
        id: m.id,
        mode: m.mode,
        duo: m.sim.duo,
        side,
        verdict,
        gaveUp: m.gaveUp,
        rivals: m.seats
          .filter((_, i) => pelejaSideOf(i) !== side)
          .map((s) => s.info),
        mate: m.sim.duo ? m.seats[(at + 2) % 4].info : null,
        trophies: prize?.trophies ?? 0,
        coins: prize?.coins ?? 0,
        xp: prize?.xp ?? 0,
        xpTotal: prize?.xpTotal ?? 0,
        leveled: prize?.leveled ?? null,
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

/** Pessoa sem conexão há mais de `ms`. */
const gone = (s: Seat, now: number, ms: number): boolean =>
  s.goneSince !== null && now - s.goneSince > ms;
const handOf = (seat: Seat): PelejaHand => ({
  cards: seat.pile.slice(0, 4),
  next: seat.pile[4],
});
