import { Inject, Injectable } from '@nestjs/common';
import {
  PelejaEvents,
  pelejaLevel,
  type PelejaFriend,
  type PelejaHistoryRow,
  type PelejaLoot,
  type PelejaMe,
  type PelejaMode,
  type PelejaOutput,
  type PelejaPack,
  type PelejaParsed,
  type PelejaPlayerState,
  type PelejaRankRow,
  type PelejaVerdict,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { isUniqueViolation } from '../core/prisma-errors';
import { PrismaService } from '../core/prisma.service';
import { RANDOM_INT, type RandomInt } from '../core/random';
import type { PelejaPlayer, Prisma } from '../generated/prisma/client';
import * as eco from './economy';
import { PelejaHub } from './peleja-hub';

const TAG_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOP = 100;
const MAX_FRIENDS = 100;
/** Ranqueadas entre as mesmas duas pessoas que valem prêmio a cada 24 h. */
const PAIR_LIMIT = 5;
const WHO = { profile: { select: { nickname: true } } } as const;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const nameOf = (r: { profile: { nickname: string | null } }) =>
  r.profile.nickname ?? 'Sem nome';
type Loaded = eco.Purse & { userId: string };
type Paid = eco.Prize & { xpTotal: number };

export interface Finished {
  id: string;
  mode: PelejaMode;
  /** Por lugar (par = lado 0); null = máquina. O lugar 0 é sempre de gente. */
  users: (string | null)[];
  names: string[];
  /** Lugares que largaram a partida e não recebem. */
  unpaid: boolean[];
  verdict: PelejaVerdict;
}

/** Tudo que fica no banco: coleção, prêmios, amigos, ranking e histórico. */
@Injectable()
export class PelejaPlayerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: PelejaHub,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
  ) {}

  async ensure(userId: string, now = Date.now()): Promise<void> {
    const exists = () =>
      this.prisma.pelejaPlayer.findUnique({
        where: { userId },
        select: { userId: true },
      });
    if (await exists()) return;
    const { state, ...rest } = eco.newPlayer(now);
    for (let attempt = 0; ; attempt++) {
      const tag = Array.from(
        { length: 7 },
        () => TAG_CHARS[this.random(0, TAG_CHARS.length)],
      ).join('');
      try {
        await this.prisma.pelejaPlayer.create({
          data: { userId, tag, ...rest, state: json(state) },
        });
        return;
      } catch (error) {
        if (!isUniqueViolation(error) || attempt >= 4) throw error;
        // Outra aba criou o jogador, ou o selo (raríssimo) repetiu.
        if (await exists()) return;
      }
    }
  }

  /** Trava sempre na mesma ordem, põe o dia em dia, roda `fn` e salva. */
  private mutate<T>(
    ids: string[],
    fn: (
      players: Map<string, Loaded>,
      tx: Prisma.TransactionClient,
    ) => T | Promise<T>,
    now = Date.now(),
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "userId" FROM "PelejaPlayer" WHERE "userId" = ANY(${ids}::uuid[])
          ORDER BY "userId" FOR UPDATE`;
        const rows = await tx.pelejaPlayer.findMany({
          where: { userId: { in: ids } },
        });
        const players = new Map(rows.map((r) => [r.userId, load(r)]));
        for (const p of players.values()) eco.settle(p, now);
        const out = await fn(players, tx);
        for (const { userId, state, ...data } of players.values())
          await tx.pelejaPlayer.update({
            where: { userId },
            data: { ...data, state: json(state) },
          });
        return out;
      },
      { timeout: 10_000 },
    );
  }

  async act(userId: string, rule: (p: Loaded) => void): Promise<PelejaMe> {
    await this.mutate([userId], (all) => rule(one(all, userId)));
    return this.me(userId);
  }

  async open(
    userId: string,
    pack: PelejaPack,
  ): Promise<{ loot: PelejaLoot; me: PelejaMe }> {
    const loot = await this.mutate([userId], (all) =>
      eco.openPack(one(all, userId), pack, this.random),
    );
    return { loot, me: await this.me(userId) };
  }

  async me(userId: string, now = Date.now()): Promise<PelejaMe> {
    const [row, requests] = await Promise.all([
      this.prisma.pelejaPlayer.findUniqueOrThrow({
        where: { userId },
        include: WHO,
      }),
      this.prisma.pelejaFriendship.count({
        where: { toId: userId, accepted: false },
      }),
    ]);
    const p = load(row);
    eco.settle(p, now);
    return {
      now,
      userId,
      name: nameOf(row),
      tag: row.tag,
      coins: p.coins,
      trophies: p.trophies,
      best: p.best,
      xp: p.xp,
      wins: p.wins,
      losses: p.losses,
      draws: p.draws,
      streak: p.streak,
      season: {
        key: p.seasonKey,
        points: p.seasonPoints,
        endsAt: eco.seasonEnd(p.seasonKey),
      },
      state: p.state,
      offers: eco.offers(userId, p),
      requests,
    };
  }

  /** Grava o resultado uma única vez (o id da partida é a chave) e paga todo mundo. */
  finish(f: Finished): Promise<Map<string, Paid>> {
    const ids = f.users.filter((u): u is string => u !== null);
    return this.mutate(ids, async (all, tx) => {
      const prizes = new Map<string, Paid>();
      const farmed =
        f.mode === 'ranked' &&
        (await tx.pelejaMatch.count({
          where: {
            mode: 'RANKED',
            createdAt: { gt: new Date(Date.now() - 24 * 3_600_000) },
            aId: { in: ids },
            bId: { in: ids },
          },
        })) >= PAIR_LIMIT;
      const before = f.users.map((u) => (u && all.get(u)?.trophies) || 0);
      const average = (side: number) => {
        const team = before.filter((_, seat) => seat % 2 === side);
        return Math.round(team.reduce((n, t) => n + t, 0) / team.length);
      };
      const rivals = [average(1), average(0)];
      f.users.forEach((u, seat) => {
        const p = u && all.get(u);
        if (!p) return;
        const side = seat % 2;
        const { winner } = f.verdict;
        const result =
          winner === -1 ? 'draw' : winner === side ? 'win' : 'loss';
        prizes.set(u, {
          ...eco.reward(p, {
            mode: f.mode,
            result,
            rival: rivals[side],
            farmed,
            unpaid: f.unpaid[seat],
          }),
          xpTotal: p.xp,
        });
      });
      const [c0, c1] = f.verdict.crowns;
      // A máquina nunca é o lado A.
      await tx.pelejaMatch.create({
        data: {
          id: f.id,
          mode: ({ ranked: 'RANKED', friend: 'FRIEND', cpu: 'CPU' } as const)[
            f.mode
          ],
          aId: f.users[0]!,
          bId: f.users[1],
          duo: f.users.length > 2,
          cId: f.users[2] ?? null,
          dId: f.users[3] ?? null,
          names: f.names.map((n) => n.slice(0, 40)),
          rivalName: f.names[1].slice(0, 40),
          winner: f.verdict.winner,
          crownsA: c0,
          crownsB: c1,
          trophiesA: prizes.get(f.users[0]!)?.trophies ?? 0,
          trophiesB: (f.users[1] && prizes.get(f.users[1])?.trophies) || 0,
          trophiesC: (f.users[2] && prizes.get(f.users[2])?.trophies) || 0,
          trophiesD: (f.users[3] && prizes.get(f.users[3])?.trophies) || 0,
          ticks: f.verdict.tick,
        },
      });
      return prizes;
    });
  }

  async history(userId: string): Promise<PelejaHistoryRow[]> {
    const rows = await this.prisma.pelejaMatch.findMany({
      where: {
        OR: [
          { aId: userId },
          { bId: userId },
          { cId: userId },
          { dId: userId },
        ],
      },
      include: { a: { include: WHO }, b: { include: WHO } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return rows.map((r) => {
      const seat = [r.aId, r.bId, r.cId, r.dId].indexOf(userId);
      const side = seat % 2;
      const rival = side === 0 ? r.b : r.a;
      // Nas duplas valem os nomes do dia da partida.
      const team = (s: number) => r.names.filter((_, i) => i % 2 === s);
      const { trophiesA: ta, trophiesB: tb } = r;
      return {
        id: r.id,
        at: r.createdAt.getTime(),
        mode: r.mode.toLowerCase() as PelejaMode,
        duo: r.duo,
        rival: r.duo
          ? team(1 - side).join(' e ')
          : rival
            ? nameOf(rival)
            : (r.rivalName ?? 'Máquina'),
        mate: r.duo ? (r.names[(seat + 2) % 4] ?? null) : null,
        crowns: side === 0 ? [r.crownsA, r.crownsB] : [r.crownsB, r.crownsA],
        result: r.winner === -1 ? 'draw' : r.winner === side ? 'win' : 'loss',
        trophies: [ta, tb, r.trophiesC, r.trophiesD][seat],
      };
    });
  }

  async ranking(
    userId: string,
    scope: PelejaParsed<'ranking'>['scope'],
    now = Date.now(),
  ): Promise<PelejaOutput<'ranking'>> {
    const season = scope === 'season';
    const key = eco.seasonKey(now);
    const row = (
      p: PelejaPlayer & { profile: { nickname: string | null } },
      rank: number,
    ): PelejaRankRow => ({
      rank,
      userId: p.userId,
      name: nameOf(p),
      trophies: p.trophies,
      level: pelejaLevel(p.xp).level,
      value: season ? p.seasonPoints : p.trophies,
    });
    const where: Prisma.PelejaPlayerWhereInput = season
      ? { seasonKey: key, seasonPoints: { gt: 0 } }
      : scope === 'friends'
        ? { userId: { in: [userId, ...(await this.friendIds(userId))] } }
        : {};
    const top = await this.prisma.pelejaPlayer.findMany({
      where,
      include: WHO,
      orderBy: [
        season ? { seasonPoints: 'desc' } : { trophies: 'desc' },
        { userId: 'asc' },
      ],
      take: TOP,
    });
    const rows = top.map((p, i) => row(p, i + 1));
    const listed = rows.find((r) => r.userId === userId);
    if (listed) return { rows, me: listed };
    const me = await this.prisma.pelejaPlayer.findUniqueOrThrow({
      where: { userId },
      include: WHO,
    });
    if (season && (me.seasonKey !== key || me.seasonPoints === 0))
      return { rows, me: null };
    const ahead = await this.prisma.pelejaPlayer.count({
      where: season
        ? { seasonKey: key, seasonPoints: { gt: me.seasonPoints } }
        : { trophies: { gt: me.trophies } },
    });
    return { rows, me: row(me, ahead + 1) };
  }

  // ----- Amigos -------------------------------------------------------------

  private async friendIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.pelejaFriendship.findMany({
      where: { accepted: true, OR: [{ fromId: userId }, { toId: userId }] },
    });
    return rows.map((r) => (r.fromId === userId ? r.toId : r.fromId));
  }
  async areFriends(a: string, b: string): Promise<boolean> {
    return (await this.friendIds(a)).includes(b);
  }

  async friends(
    userId: string,
    busy: (id: string) => boolean = () => false,
  ): Promise<PelejaFriend[]> {
    const rows = await this.prisma.pelejaFriendship.findMany({
      where: { OR: [{ fromId: userId }, { toId: userId }] },
      include: { from: { include: WHO }, to: { include: WHO } },
    });
    return rows
      .map((r): PelejaFriend => {
        const sent = r.fromId === userId;
        const p = sent ? r.to : r.from;
        return {
          userId: p.userId,
          name: nameOf(p),
          tag: p.tag,
          trophies: p.trophies,
          level: pelejaLevel(p.xp).level,
          online: r.accepted && this.hub.isOnline(p.userId),
          busy: r.accepted && busy(p.userId),
          status: r.accepted ? 'FRIEND' : sent ? 'SENT' : 'RECEIVED',
        };
      })
      .sort(
        (a, b) =>
          Number(b.online) - Number(a.online) || b.trophies - a.trophies,
      );
  }

  async addFriend(userId: string, tag: string): Promise<void> {
    const target = await this.prisma.pelejaPlayer.findUnique({
      where: { tag },
      select: { userId: true },
    });
    if (!target) throw new DomainError('NOT_FOUND', 'Ninguém com esse selo');
    if (target.userId === userId)
      throw new DomainError('INVALID_STATE', 'Esse selo é o seu');
    const count = await this.prisma.pelejaFriendship.count({
      where: { OR: [{ fromId: userId }, { toId: userId }] },
    });
    if (count >= MAX_FRIENDS)
      throw new DomainError('INVALID_STATE', 'Lista de amigos cheia');
    // Se o outro já tinha pedido, adicionar é aceitar.
    const crossed = await this.prisma.pelejaFriendship.updateMany({
      where: { fromId: target.userId, toId: userId },
      data: { accepted: true },
    });
    if (crossed.count === 0)
      await this.prisma.pelejaFriendship.createMany({
        data: [{ fromId: userId, toId: target.userId }],
        skipDuplicates: true,
      });
    this.hub.send(target.userId, PelejaEvents.CHANGED);
  }
  async acceptFriend(userId: string, fromId: string): Promise<void> {
    const done = await this.prisma.pelejaFriendship.updateMany({
      where: { fromId, toId: userId, accepted: false },
      data: { accepted: true },
    });
    if (done.count === 0)
      throw new DomainError('NOT_FOUND', 'Pedido não encontrado');
    this.hub.send(fromId, PelejaEvents.CHANGED);
  }
  async removeFriend(userId: string, otherId: string): Promise<void> {
    await this.prisma.pelejaFriendship.deleteMany({
      where: {
        OR: [
          { fromId: userId, toId: otherId },
          { fromId: otherId, toId: userId },
        ],
      },
    });
    this.hub.send(otherId, PelejaEvents.CHANGED);
  }
}

function load(row: PelejaPlayer): Loaded {
  return {
    userId: row.userId,
    coins: row.coins,
    trophies: row.trophies,
    best: row.best,
    xp: row.xp,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    streak: row.streak,
    seasonKey: row.seasonKey,
    seasonPoints: row.seasonPoints,
    state: eco.modernize(
      structuredClone(row.state) as unknown as PelejaPlayerState,
    ),
  };
}
function one(all: Map<string, Loaded>, userId: string): Loaded {
  const p = all.get(userId);
  if (!p) throw new DomainError('NOT_FOUND', 'Jogador não encontrado');
  return p;
}
