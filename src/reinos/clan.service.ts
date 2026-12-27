import { Injectable } from '@nestjs/common';
import {
  REINOS_CLAN_MAX,
  REINOS_CLAN_PRICE,
  REINOS_TROOPS,
  reinosClanLevel,
  reinosGarrisonSpace,
  reinosLevelOf,
  type ReinosClanSummary,
  type ReinosClanView,
  type ReinosEmblem,
  type ReinosParsed,
  type ReinosTroopId,
  type ReinosVillageState,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { isUniqueViolation } from '../core/prisma-errors';
import { PrismaService } from '../core/prisma.service';
import type {
  Prisma,
  ReinosClan,
  ReinosClanMember,
} from '../generated/prisma/client';
import { bump, payClan } from './engine/village';
import { ReinosHub } from './reinos-hub';
import { VillageService, type Tx } from './village.service';

const RANK = { MEMBER: 0, ELDER: 1, LEADER: 2 } as const;
type WithMembers = ReinosClan & {
  members: { village: { trophies: number } }[];
};
const MEMBER_TROPHIES = {
  members: { select: { village: { select: { trophies: true } } } },
} satisfies Prisma.ReinosClanInclude;

@Injectable()
export class ClanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly villages: VillageService,
    private readonly hub: ReinosHub,
  ) {}

  async clanIdOf(userId: string): Promise<string | null> {
    const m = await this.prisma.reinosClanMember.findUnique({
      where: { userId },
    });
    return m?.clanId ?? null;
  }

  private async member(userId: string, min: keyof typeof RANK = 'MEMBER') {
    const m = await this.prisma.reinosClanMember.findUnique({
      where: { userId },
    });
    if (!m) throw new DomainError('INVALID_STATE', 'Entre num clã antes');
    if (RANK[m.role] < RANK[min])
      throw new DomainError('NOT_HOST', 'Seu cargo não permite isso');
    return m;
  }

  /** Trava o clã: lotação e liderança não sofrem corrida entre dois pedidos. */
  private lockClan(tx: Tx, clanId: string) {
    return tx.$queryRaw`SELECT "id" FROM "ReinosClan" WHERE "id" = ${clanId}::uuid FOR UPDATE`;
  }

  async create(
    userId: string,
    input: ReinosParsed<'clan_create'>,
  ): Promise<ReinosClanView> {
    let clanId: string;
    try {
      clanId = await this.villages.mutate(userId, async (v, tx) => {
        const already = await tx.reinosClanMember.findUnique({
          where: { userId },
        });
        if (already)
          throw new DomainError('INVALID_STATE', 'Você já está num clã');
        payClan(v, REINOS_CLAN_PRICE);
        const clan = await tx.reinosClan.create({
          data: {
            name: input.name,
            description: input.description,
            icon: input.emblem.icon,
            color: input.emblem.color,
            access: input.access,
            members: { create: { userId, role: 'LEADER' } },
          },
        });
        await tx.reinosClanRequest.deleteMany({ where: { userId } });
        return clan.id;
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new DomainError(
          'INVALID_STATE',
          'Já existe um clã com esse nome',
        );
      throw error;
    }
    this.hub.setClan(userId, null, clanId);
    this.hub.villageChanged(userId);
    return (await this.view(userId, clanId))!;
  }

  async edit(
    userId: string,
    input: ReinosParsed<'clan_edit'>,
  ): Promise<ReinosClanView> {
    const { clanId } = await this.member(userId, 'LEADER');
    await this.prisma.reinosClan.update({
      where: { id: clanId },
      data: {
        description: input.description,
        icon: input.emblem.icon,
        color: input.emblem.color,
        access: input.access,
      },
    });
    return this.changed(userId, clanId);
  }

  private async changed(
    userId: string,
    clanId: string,
  ): Promise<ReinosClanView> {
    this.hub.clanChanged(clanId);
    return (await this.view(userId, clanId))!;
  }

  async search(query: string): Promise<ReinosClanSummary[]> {
    const rows = await this.prisma.reinosClan.findMany({
      where: query
        ? { name: { contains: query, mode: 'insensitive' } }
        : { access: { not: 'CLOSED' } },
      include: MEMBER_TROPHIES,
      orderBy: { xp: 'desc' },
      take: 30,
    });
    return rows.map(toSummary);
  }

  async ranking(): Promise<ReinosClanSummary[]> {
    const top = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT m."clanId" AS "id" FROM "ReinosClanMember" m
      JOIN "ReinosVillage" v ON v."userId" = m."userId"
      GROUP BY m."clanId" ORDER BY SUM(v."trophies") DESC, m."clanId" LIMIT 50`;
    const rows = await this.prisma.reinosClan.findMany({
      where: { id: { in: top.map((t) => t.id) } },
      include: MEMBER_TROPHIES,
    });
    return rows.map(toSummary).sort((a, b) => b.trophies - a.trophies);
  }

  async view(userId: string, id?: string): Promise<ReinosClanView | null> {
    const mine = await this.clanIdOf(userId);
    const clanId = id ?? mine;
    if (!clanId) return null;
    const clan = await this.prisma.reinosClan.findUnique({
      where: { id: clanId },
      include: {
        members: { include: { village: { include: { profile: true } } } },
        requests: {
          include: { village: { include: { profile: true } } },
          take: 50,
        },
        donations: {
          include: { village: { include: { profile: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!clan) throw new DomainError('NOT_FOUND', 'Clã não encontrado');
    const inside = mine === clanId;
    const nameOf = (v: { profile: { nickname: string | null } }) =>
      v.profile.nickname ?? 'Sem nome';
    return {
      ...toSummary(clan),
      xp: clan.xp,
      myRole: clan.members.find((m) => m.userId === userId)?.role ?? null,
      roster: clan.members
        .map((m) => ({
          userId: m.userId,
          name: nameOf(m.village),
          role: m.role,
          trophies: m.village.trophies,
          tree: m.village.tree,
          donated: m.donated,
          received: m.received,
          online: this.hub.isOnline(m.userId),
        }))
        .sort((a, b) => b.trophies - a.trophies),
      requests: inside
        ? clan.requests.map((r) => ({
            userId: r.userId,
            name: nameOf(r.village),
            trophies: r.village.trophies,
          }))
        : [],
      donations: inside
        ? clan.donations.map((d) => ({
            id: d.id,
            userId: d.userId,
            name: nameOf(d.village),
            ...garrisonUse(d.village.state as unknown as ReinosVillageState),
            at: d.createdAt.getTime(),
          }))
        : [],
    };
  }

  /** Entra (clã aberto) ou deixa o pedido (clã com aprovação). */
  async join(userId: string, clanId: string): Promise<{ joined: boolean }> {
    const joined = await this.prisma.$transaction(async (tx) => {
      await this.lockClan(tx, clanId);
      const clan = await tx.reinosClan.findUnique({ where: { id: clanId } });
      if (!clan) throw new DomainError('NOT_FOUND', 'Clã não encontrado');
      if (await tx.reinosClanMember.findUnique({ where: { userId } }))
        throw new DomainError('INVALID_STATE', 'Você já está num clã');
      if (clan.access === 'CLOSED')
        throw new DomainError('INVALID_STATE', 'Este clã está fechado');
      if (clan.access === 'REQUEST') {
        await tx.reinosClanRequest.upsert({
          where: { clanId_userId: { clanId, userId } },
          create: { clanId, userId },
          update: {},
        });
        return false;
      }
      await this.admit(tx, clanId, userId);
      return true;
    });
    if (joined) this.hub.setClan(userId, null, clanId);
    this.hub.clanChanged(clanId);
    return { joined };
  }

  private async admit(tx: Tx, clanId: string, userId: string): Promise<void> {
    const count = await tx.reinosClanMember.count({ where: { clanId } });
    if (count >= REINOS_CLAN_MAX)
      throw new DomainError('ROOM_FULL', 'O clã está cheio');
    await tx.reinosClanMember.create({ data: { clanId, userId } });
    await tx.reinosClanRequest.deleteMany({ where: { userId } });
  }

  async decide(
    userId: string,
    targetId: string,
    accept: boolean,
  ): Promise<ReinosClanView> {
    const { clanId } = await this.member(userId, 'ELDER');
    await this.prisma.$transaction(async (tx) => {
      await this.lockClan(tx, clanId);
      const gone = await tx.reinosClanRequest.deleteMany({
        where: { clanId, userId: targetId },
      });
      if (gone.count === 0)
        throw new DomainError('NOT_FOUND', 'Pedido não encontrado');
      if (!accept) return;
      if (await tx.reinosClanMember.findUnique({ where: { userId: targetId } }))
        throw new DomainError('INVALID_STATE', 'Já entrou em outro clã');
      await this.admit(tx, clanId, targetId);
      await this.villages.notify(
        tx,
        targetId,
        'CLAN',
        'Seu pedido foi aceito: bem-vindo ao clã!',
      );
    });
    if (accept) {
      this.hub.setClan(targetId, null, clanId);
      this.hub.villageChanged(targetId);
    }
    return this.changed(userId, clanId);
  }

  async leave(userId: string): Promise<null> {
    const { clanId } = await this.member(userId);
    await this.remove(clanId, userId);
    return null;
  }

  async kick(userId: string, targetId: string): Promise<ReinosClanView> {
    const me = await this.member(userId, 'ELDER');
    const target = await this.inMyClan(me, targetId);
    if (RANK[target.role] >= RANK[me.role])
      throw new DomainError('NOT_HOST', 'Seu cargo não permite isso');
    await this.remove(me.clanId, targetId);
    await this.villages.notify(
      this.prisma,
      targetId,
      'CLAN',
      'Você foi removido do clã',
    );
    this.hub.villageChanged(targetId);
    return this.changed(userId, me.clanId);
  }

  private async inMyClan(
    me: ReinosClanMember,
    targetId: string,
  ): Promise<ReinosClanMember> {
    const target = await this.prisma.reinosClanMember.findUnique({
      where: { userId: targetId },
    });
    if (target?.clanId !== me.clanId || targetId === me.userId)
      throw new DomainError('NOT_FOUND', 'Integrante não encontrado');
    return target;
  }

  /** Sai do clã; líder passa o cargo a quem tem mais posto e tempo; clã vazio some. */
  private async remove(clanId: string, userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockClan(tx, clanId);
      const gone = await tx.reinosClanMember.deleteMany({
        where: { userId, clanId },
      });
      if (gone.count === 0) return;
      await tx.reinosDonation.deleteMany({ where: { userId } });
      const rest = await tx.reinosClanMember.findMany({
        where: { clanId },
        orderBy: { joinedAt: 'asc' },
      });
      if (rest.length === 0) {
        await tx.reinosClan.delete({ where: { id: clanId } });
        return;
      }
      if (rest.some((m) => m.role === 'LEADER')) return;
      const heir = rest.find((m) => m.role === 'ELDER') ?? rest[0];
      await tx.reinosClanMember.update({
        where: { userId: heir.userId },
        data: { role: 'LEADER' },
      });
      await this.villages.notify(
        tx,
        heir.userId,
        'CLAN',
        'Agora você lidera o clã',
      );
    });
    this.hub.setClan(userId, clanId, null);
    this.hub.clanChanged(clanId);
  }

  async role(
    userId: string,
    targetId: string,
    role: keyof typeof RANK,
  ): Promise<ReinosClanView> {
    const me = await this.member(userId, 'LEADER');
    await this.inMyClan(me, targetId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockClan(tx, me.clanId);
      // Passar a liderança: o líder atual vira ancião na mesma transação.
      if (role === 'LEADER') {
        const mine = await tx.reinosClanMember.updateMany({
          where: { userId, role: 'LEADER' },
          data: { role: 'ELDER' },
        });
        if (mine.count !== 1)
          throw new DomainError('NOT_HOST', 'Você não é mais o líder');
      }
      const done = await tx.reinosClanMember.updateMany({
        where: { userId: targetId, clanId: me.clanId },
        data: { role },
      });
      if (done.count !== 1)
        throw new DomainError('NOT_FOUND', 'Integrante não encontrado');
    });
    return this.changed(userId, me.clanId);
  }

  // ----- Doações ------------------------------------------------------------

  async ask(userId: string): Promise<ReinosClanView> {
    const { clanId } = await this.member(userId);
    await this.villages.mutate(
      userId,
      async (v, tx) => {
        const { filled, space } = garrisonUse(v.state);
        if (space === 0)
          throw new DomainError(
            'INVALID_STATE',
            'Construa a Casa da Aliança primeiro',
          );
        if (filled >= space)
          throw new DomainError(
            'INVALID_STATE',
            'Sua Casa da Aliança está cheia',
          );
        await tx.reinosDonation.upsert({
          where: { userId },
          create: { userId, clanId },
          update: { clanId, createdAt: new Date() },
        });
      },
      true,
    );
    return this.changed(userId, clanId);
  }

  async donate(
    userId: string,
    requestId: string,
    troop: ReinosTroopId,
  ): Promise<ReinosClanView> {
    const { clanId } = await this.member(userId);
    const request = await this.prisma.reinosDonation.findUnique({
      where: { id: requestId },
    });
    if (!request || request.clanId !== clanId)
      throw new DomainError('NOT_FOUND', 'Esse pedido já foi atendido');
    if (request.userId === userId)
      throw new DomainError('INVALID_STATE', 'Não dá para doar a si mesmo');
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.villages.lock(tx, [userId, request.userId]);
      const me = locked.get(userId)!;
      const them = locked.get(request.userId)!;
      const left = me.state.army[troop] ?? 0;
      if (left < 1)
        throw new DomainError('INVALID_STATE', 'Você não tem esse guerreiro');
      const { filled, space } = garrisonUse(them.state);
      const size = REINOS_TROOPS[troop].space;
      if (filled + size > space)
        throw new DomainError('INVALID_STATE', 'Não cabe na Casa da Aliança');
      me.state.army[troop] = left - 1;
      me.xp += size;
      bump(me, 'donated', 1);
      them.state.garrison.push({ troop, level: me.state.troops[troop] ?? 1 });
      await this.villages.save(tx, me);
      await this.villages.save(tx, them);
      await tx.reinosClanMember.updateMany({
        where: { userId },
        data: { donated: { increment: 1 } },
      });
      await tx.reinosClanMember.updateMany({
        where: { userId: request.userId },
        data: { received: { increment: 1 } },
      });
      await tx.reinosClan.update({
        where: { id: clanId },
        data: { xp: { increment: 1 } },
      });
      if (filled + size >= space)
        await tx.reinosDonation.deleteMany({ where: { id: requestId } });
    });
    this.hub.villageChanged(userId);
    this.hub.villageChanged(request.userId);
    return this.changed(userId, clanId);
  }
}

function garrisonUse(state: ReinosVillageState) {
  return {
    filled: state.garrison.reduce(
      (n, g) => n + REINOS_TROOPS[g.troop].space,
      0,
    ),
    space: reinosGarrisonSpace(reinosLevelOf(state.buildings, 'ally_house')),
  };
}
export function toSummary(clan: WithMembers): ReinosClanSummary {
  return {
    id: clan.id,
    name: clan.name,
    description: clan.description,
    emblem: { icon: clan.icon, color: clan.color } as ReinosEmblem,
    access: clan.access,
    level: reinosClanLevel(clan.xp),
    members: clan.members.length,
    trophies: clan.members.reduce((n, m) => n + m.village.trophies, 0),
    warWins: clan.warWins,
  };
}
