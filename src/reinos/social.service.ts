import { Injectable, Logger } from '@nestjs/common';
import {
  type ReinosChatChannel,
  type ReinosChatMessage,
  type ReinosFriend,
  type ReinosNotice,
  type ReinosOutput,
  type ReinosParsed,
  type ReinosRankRow,
  type ReinosVisit,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { PrismaService } from '../core/prisma.service';
import { ClanService, toSummary } from './clan.service';
import { seasonKey } from './engine/village';
import { ReinosHub } from './reinos-hub';
import { toNotice, toVillage, VillageService } from './village.service';

const DAY = 24 * 3_600_000;
const TOP = 100;
const MAX_FRIENDS = 100;
/** Cristais para os 10 primeiros da temporada mensal. */
const SEASON_PRIZES = [500, 350, 250, 150, 120, 100, 80, 70, 60, 50];
const WHO = {
  profile: { select: { nickname: true } },
  member: { select: { clan: { select: { name: true } } } },
} as const;
interface Row {
  userId: string;
  tree: number;
  trophies: number;
  profile: { nickname: string | null };
  member: { clan: { name: string } } | null;
}

/** Ranking, amigos, visitas, chat, avisos e fechamento de temporada. */
@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly villages: VillageService,
    private readonly clans: ClanService,
    private readonly hub: ReinosHub,
  ) {}

  async ranking(
    userId: string,
    scope: ReinosParsed<'ranking'>['scope'],
    now = Date.now(),
  ): Promise<ReinosOutput<'ranking'>> {
    const row = (v: Row, rank: number, value = v.trophies): ReinosRankRow => ({
      rank,
      id: v.userId,
      name: v.profile.nickname ?? 'Sem nome',
      clan: v.member?.clan.name ?? null,
      tree: v.tree,
      value,
    });
    if (scope === 'clans') {
      const mine = await this.clans.clanIdOf(userId);
      const rows = (await this.clans.ranking()).map((c, i) => ({
        rank: i + 1,
        id: c.id,
        name: c.name,
        clan: null,
        tree: c.level,
        value: c.trophies,
      }));
      return { rows, me: rows.find((r) => r.id === mine) ?? null };
    }
    if (scope === 'season') {
      const key = seasonKey(now);
      const scores = await this.prisma.reinosSeasonScore.findMany({
        where: { seasonKey: key },
        include: { village: { include: WHO } },
        orderBy: [{ points: 'desc' }, { userId: 'asc' }],
        take: TOP,
      });
      const rows = scores.map((s, i) => row(s.village, i + 1, s.points));
      const listed = rows.find((r) => r.id === userId);
      if (listed) return { rows, me: listed };
      const mine = await this.prisma.reinosSeasonScore.findUnique({
        where: { userId_seasonKey: { userId, seasonKey: key } },
        include: { village: { include: WHO } },
      });
      if (!mine) return { rows, me: null };
      const ahead = await this.prisma.reinosSeasonScore.count({
        where: { seasonKey: key, points: { gt: mine.points } },
      });
      return { rows, me: row(mine.village, ahead + 1, mine.points) };
    }
    const ids =
      scope === 'friends'
        ? [
            userId,
            ...(await this.friends(userId))
              .filter((f) => f.status === 'FRIEND')
              .map((f) => f.userId),
          ]
        : undefined;
    const top = await this.prisma.reinosVillage.findMany({
      where: { userId: ids && { in: ids } },
      include: WHO,
      orderBy: [{ trophies: 'desc' }, { userId: 'asc' }],
      take: TOP,
    });
    const rows = top.map((v, i) => row(v, i + 1));
    const listed = rows.find((r) => r.id === userId);
    if (listed) return { rows, me: listed };
    const me = await this.prisma.reinosVillage.findUniqueOrThrow({
      where: { userId },
      include: WHO,
    });
    const ahead = await this.prisma.reinosVillage.count({
      where: { trophies: { gt: me.trophies } },
    });
    return { rows, me: row(me, ahead + 1) };
  }

  /** Vila e perfil públicos: nada de recursos, exército ou obras em andamento. */
  async visit(targetId: string): Promise<ReinosVisit> {
    const row = await this.prisma.reinosVillage.findUnique({
      where: { userId: targetId },
      include: {
        profile: true,
        member: {
          include: {
            clan: {
              include: {
                members: {
                  select: { village: { select: { trophies: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!row) throw new DomainError('NOT_FOUND', 'Reino não encontrado');
    const { state } = toVillage(row);
    return {
      profile: {
        userId: row.userId,
        name: row.profile.nickname ?? 'Sem nome',
        tag: row.tag,
        xp: row.xp,
        trophies: row.trophies,
        best: row.best,
        tree: row.tree,
        clan: row.member ? toSummary(row.member.clan) : null,
        stats: state.stats,
      },
      buildings: state.buildings.map(({ id, type, level, x, y }) => ({
        id,
        type,
        level,
        x,
        y,
      })),
      theme: state.theme,
    };
  }

  // ----- Amigos -------------------------------------------------------------

  async friends(userId: string): Promise<ReinosFriend[]> {
    const rows = await this.prisma.reinosFriendship.findMany({
      where: { OR: [{ fromId: userId }, { toId: userId }] },
      include: { from: { include: WHO }, to: { include: WHO } },
      take: MAX_FRIENDS * 2,
    });
    return rows
      .map((r): ReinosFriend => {
        const sent = r.fromId === userId;
        const v = sent ? r.to : r.from;
        return {
          userId: v.userId,
          name: v.profile.nickname ?? 'Sem nome',
          tag: v.tag,
          trophies: v.trophies,
          tree: v.tree,
          online: r.accepted && this.hub.isOnline(v.userId),
          status: r.accepted ? 'FRIEND' : sent ? 'SENT' : 'RECEIVED',
        };
      })
      .sort((a, b) => b.trophies - a.trophies);
  }

  async addFriend(userId: string, tag: string): Promise<ReinosFriend[]> {
    const target = await this.prisma.reinosVillage.findUnique({
      where: { tag },
      select: { userId: true },
    });
    if (!target)
      throw new DomainError('NOT_FOUND', 'Ninguém com essa etiqueta');
    if (target.userId === userId)
      throw new DomainError('INVALID_STATE', 'Essa etiqueta é a sua');
    const count = await this.prisma.reinosFriendship.count({
      where: { OR: [{ fromId: userId }, { toId: userId }] },
    });
    if (count >= MAX_FRIENDS)
      throw new DomainError('INVALID_STATE', 'Lista de amigos cheia');
    // Se o outro já tinha pedido, adicionar é aceitar.
    const crossed = await this.prisma.reinosFriendship.updateMany({
      where: { fromId: target.userId, toId: userId },
      data: { accepted: true },
    });
    if (crossed.count === 0) {
      const key = { fromId: userId, toId: target.userId };
      const known = await this.prisma.reinosFriendship.findUnique({
        where: { fromId_toId: key },
      });
      if (!known) {
        await this.prisma.reinosFriendship.create({ data: key });
        await this.villages.notify(
          this.prisma,
          target.userId,
          'FRIEND',
          `${await this.nameOf(userId)} quer ser seu amigo`,
        );
      }
    }
    return this.friends(userId);
  }

  async acceptFriend(userId: string, fromId: string): Promise<ReinosFriend[]> {
    const done = await this.prisma.reinosFriendship.updateMany({
      where: { fromId, toId: userId, accepted: false },
      data: { accepted: true },
    });
    if (done.count > 0)
      await this.villages.notify(
        this.prisma,
        fromId,
        'FRIEND',
        `${await this.nameOf(userId)} aceitou sua amizade`,
      );
    return this.friends(userId);
  }

  async removeFriend(userId: string, other: string): Promise<ReinosFriend[]> {
    await this.prisma.reinosFriendship.deleteMany({
      where: {
        OR: [
          { fromId: userId, toId: other },
          { fromId: other, toId: userId },
        ],
      },
    });
    return this.friends(userId);
  }

  private async nameOf(userId: string): Promise<string> {
    const p = await this.prisma.profile.findUnique({ where: { id: userId } });
    return p?.nickname ?? 'Alguém';
  }

  // ----- Chat e avisos ------------------------------------------------------

  private async room(
    userId: string,
    channel: ReinosChatChannel,
  ): Promise<string | null> {
    if (channel === 'global') return null;
    const clanId = await this.clans.clanIdOf(userId);
    if (!clanId) throw new DomainError('INVALID_STATE', 'Entre num clã antes');
    return clanId;
  }

  async messages(
    userId: string,
    channel: ReinosChatChannel,
  ): Promise<ReinosChatMessage[]> {
    const clanId = await this.room(userId, channel);
    const rows = await this.prisma.reinosMessage.findMany({
      where: { clanId },
      include: { village: { include: WHO } },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    return rows.reverse().map((m) => ({
      id: m.id,
      channel,
      userId: m.userId,
      name: m.village.profile.nickname ?? 'Sem nome',
      text: m.text,
      at: m.createdAt.getTime(),
    }));
  }

  async say(
    userId: string,
    channel: ReinosChatChannel,
    text: string,
  ): Promise<ReinosChatMessage> {
    const clanId = await this.room(userId, channel);
    const row = await this.prisma.reinosMessage.create({
      data: { clanId, userId, text },
    });
    const message: ReinosChatMessage = {
      id: row.id,
      channel,
      userId,
      name: await this.nameOf(userId),
      text,
      at: row.createdAt.getTime(),
    };
    this.hub.chat(message, clanId);
    return message;
  }

  /** Lista os avisos e marca tudo como lido. */
  async notices(userId: string): Promise<ReinosNotice[]> {
    const rows = await this.prisma.reinosNotice.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    await this.prisma.reinosNotice.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
    return rows.map(toNotice);
  }

  // ----- Rotinas ------------------------------------------------------------

  /** Paga o top 10 das temporadas encerradas. `prize` preenchido = já pago. */
  async paySeasons(now = Date.now()): Promise<number> {
    const current = seasonKey(now);
    const keys = await this.prisma.reinosSeasonScore.findMany({
      where: { seasonKey: { lt: current }, prize: null },
      distinct: ['seasonKey'],
      select: { seasonKey: true },
    });
    let paid = 0;
    for (const { seasonKey: key } of keys)
      await this.prisma.$transaction(
        async (tx) => {
          // Trava a temporada inteira: duas execuções não pagam duas vezes.
          await tx.$queryRaw`
            SELECT "userId" FROM "ReinosSeasonScore" WHERE "seasonKey" = ${key}
            ORDER BY "userId" FOR UPDATE`;
          const top = await tx.reinosSeasonScore.findMany({
            where: { seasonKey: key },
            orderBy: [{ points: 'desc' }, { userId: 'asc' }],
            take: SEASON_PRIZES.length,
          });
          for (const [i, s] of top.entries()) {
            if (s.prize !== null) continue;
            await tx.reinosVillage.update({
              where: { userId: s.userId },
              data: { crystals: { increment: SEASON_PRIZES[i] } },
            });
            await this.villages.notify(
              tx,
              s.userId,
              'SEASON',
              `Temporada ${key}: ${i + 1}º lugar! +${SEASON_PRIZES[i]} cristais`,
            );
            await tx.reinosSeasonScore.update({
              where: { userId_seasonKey: { userId: s.userId, seasonKey: key } },
              data: { prize: SEASON_PRIZES[i] },
            });
            paid++;
          }
          await tx.reinosSeasonScore.updateMany({
            where: { seasonKey: key, prize: null },
            data: { prize: 0 },
          });
        },
        { timeout: 20_000 },
      );
    if (paid > 0) this.logger.log({ event: 'reinos_season_paid', paid });
    return paid;
  }

  /** Conversa velha, avisos velhos e batalhas antigas não ficam no banco para sempre. */
  async cleanup(now = Date.now()): Promise<void> {
    const before = (days: number) => ({ lt: new Date(now - days * DAY) });
    await this.prisma.reinosMessage.deleteMany({
      where: { createdAt: before(7) },
    });
    await this.prisma.reinosNotice.deleteMany({
      where: { createdAt: before(30) },
    });
    await this.prisma.reinosBattle.deleteMany({
      where: { finishedAt: before(14), warId: null },
    });
    await this.prisma.reinosWar.deleteMany({
      where: { settledAt: before(30) },
    });
  }
}
