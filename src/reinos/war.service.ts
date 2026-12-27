import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  REINOS_WAR_ATTACKS,
  REINOS_WAR_MAX,
  REINOS_WAR_MS,
  REINOS_WAR_WAIT_MS,
  type ReinosEmblem,
  type ReinosOpponent,
  type ReinosWarSide,
  type ReinosWarView,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { PrismaService } from '../core/prisma.service';
import { RANDOM_INT, type RandomInt } from '../core/random';
import type { ReinosWar } from '../generated/prisma/client';
import { fortOf, NO_FORCE, wildOpponent } from './engine/opponent';
import { deposit } from './engine/village';
import { ReinosHub } from './reinos-hub';
import { json, toVillage, VillageService, type Tx } from './village.service';

interface SideEntry {
  userId: string | null;
  name: string;
  tree: number;
  opponent: ReinosOpponent;
}
/** Ataque do clã selvagem, sorteado na criação e revelado na hora marcada. */
interface WildAttack {
  at: number;
  by: number;
  slot: number;
  stars: number;
  destruction: number;
}
interface Side {
  name: string;
  emblem: ReinosEmblem;
  roster: SideEntry[];
  wild?: WildAttack[];
}
interface Hit {
  byUser: string | null;
  bySlot: number;
  slot: number;
  stars: number;
  destruction: number;
  at: number;
}
/** Perto do fim não se começa ataque: a batalha dura até 3 minutos. */
const LAST_CALL_MS = 4 * 60_000;

@Injectable()
export class WarService {
  private readonly logger = new Logger(WarService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly villages: VillageService,
    private readonly hub: ReinosHub,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
  ) {}

  private async myClan(userId: string) {
    const member = await this.prisma.reinosClanMember.findUnique({
      where: { userId },
      include: { clan: true },
    });
    if (!member) throw new DomainError('INVALID_STATE', 'Entre num clã antes');
    return member;
  }

  private lastWar(clanId: string): Promise<ReinosWar | null> {
    return this.prisma.reinosWar.findFirst({
      where: { OR: [{ clanAId: clanId }, { clanBId: clanId }] },
      orderBy: { startedAt: 'desc' },
    });
  }

  async view(userId: string, now = Date.now()): Promise<ReinosWarView> {
    const member = await this.myClan(userId);
    const none: ReinosWarView = {
      status: 'NONE',
      searchingSince: null,
      warId: null,
      endsAt: null,
      us: null,
      them: null,
      result: null,
      attacks: [],
    };
    const since = member.clan.warSearchSince;
    if (since)
      return {
        ...none,
        status: 'SEARCHING',
        searchingSince: since.getTime(),
      };
    const war = await this.lastWar(member.clanId);
    if (!war) return none;
    const isA = war.clanAId === member.clanId;
    const a = war.sideA as unknown as Side;
    const b = war.sideB as unknown as Side;
    const hits = await this.hits(this.prisma, war, now);
    const [us, them] = isA ? [a, b] : [b, a];
    const [ourHits, theirHits] = isA ? [hits.a, hits.b] : [hits.b, hits.a];
    const usView = sideView(us, theirHits, ourHits);
    const themView = sideView(them, ourHits, theirHits);
    const ended = war.settledAt !== null;
    const names = (side: Side, slot: number) => side.roster[slot]?.name ?? '?';
    return {
      status: ended ? 'ENDED' : 'BATTLE',
      searchingSince: null,
      warId: war.id,
      endsAt: war.endsAt.getTime(),
      us: usView,
      them: themView,
      result: ended ? outcome(usView, themView) : null,
      attacks: [
        ...ourHits.map((h) => ({ h, ours: true })),
        ...theirHits.map((h) => ({ h, ours: false })),
      ]
        .sort((p, q) => q.h.at - p.h.at)
        .slice(0, 40)
        .map(({ h, ours }) => ({
          attacker: names(ours ? us : them, h.bySlot),
          defender: names(ours ? them : us, h.slot),
          ours,
          stars: h.stars,
          destruction: h.destruction,
          at: h.at,
        })),
    };
  }

  /** Ataques de cada lado: `a` = feitos pelo clã A. */
  private async hits(
    db: Tx | PrismaService,
    war: ReinosWar,
    now: number,
  ): Promise<{ a: Hit[]; b: Hit[] }> {
    const rows = await db.reinosBattle.findMany({
      where: { warId: war.id, finishedAt: { not: null } },
      select: {
        attackerId: true,
        warSlot: true,
        stars: true,
        destruction: true,
        startedAt: true,
      },
    });
    const of = (side: Side): Hit[] => [
      ...rows
        .filter((r) => side.roster.some((e) => e.userId === r.attackerId))
        .map((r) => ({
          byUser: r.attackerId,
          bySlot: side.roster.findIndex((e) => e.userId === r.attackerId),
          slot: r.warSlot ?? 0,
          stars: r.stars,
          destruction: r.destruction,
          at: r.startedAt.getTime(),
        })),
      ...(side.wild ?? [])
        .filter((w) => w.at <= now)
        .map((w) => ({ ...w, byUser: null, bySlot: w.by })),
    ];
    return {
      a: of(war.sideA as unknown as Side),
      b: of(war.sideB as unknown as Side),
    };
  }

  async search(userId: string, on: boolean): Promise<ReinosWarView> {
    const member = await this.myClan(userId);
    if (member.role === 'MEMBER')
      throw new DomainError('NOT_HOST', 'Só líder e anciões chamam guerra');
    if (on) {
      const war = await this.lastWar(member.clanId);
      if (war && !war.settledAt)
        throw new DomainError('INVALID_STATE', 'O clã já está em guerra');
    }
    await this.prisma.reinosClan.update({
      where: { id: member.clanId },
      data: {
        warSearchSince: on ? (member.clan.warSearchSince ?? new Date()) : null,
      },
    });
    this.hub.clanChanged(member.clanId);
    return this.view(userId);
  }

  /** Vila inimiga da vaga, conferindo se este jogador ainda pode atacá-la. */
  async target(
    userId: string,
    slot: number,
    now = Date.now(),
  ): Promise<{ warId: string; opponent: ReinosOpponent }> {
    const member = await this.myClan(userId);
    const war = await this.lastWar(member.clanId);
    if (!war || war.settledAt || war.endsAt.getTime() - LAST_CALL_MS < now)
      throw new DomainError('INVALID_STATE', 'Não há guerra aberta');
    const isA = war.clanAId === member.clanId;
    const us = (isA ? war.sideA : war.sideB) as unknown as Side;
    const them = (isA ? war.sideB : war.sideA) as unknown as Side;
    if (!us.roster.some((e) => e.userId === userId))
      throw new DomainError('INVALID_STATE', 'Você não foi escalado');
    const entry = them.roster[slot];
    if (!entry) throw new DomainError('NOT_FOUND', 'Rival não encontrado');
    const again = await this.prisma.reinosBattle.count({
      where: { warId: war.id, attackerId: userId, warSlot: slot },
    });
    if (again > 0)
      throw new DomainError('INVALID_STATE', 'Você já atacou esta vila');
    return { warId: war.id, opponent: entry.opponent };
  }

  /** Dentro da transação que já travou a vila do atacante: gasta um dos ataques. */
  async reserve(tx: Tx, warId: string, userId: string): Promise<void> {
    const used = await tx.reinosBattle.count({
      where: { warId, attackerId: userId },
    });
    if (used >= REINOS_WAR_ATTACKS)
      throw new DomainError('INVALID_STATE', 'Seus ataques acabaram');
  }

  async scored(tx: Tx, warId: string): Promise<void> {
    const war = await tx.reinosWar.findUnique({
      where: { id: warId },
      select: { clanAId: true, clanBId: true },
    });
    for (const id of [war?.clanAId, war?.clanBId])
      if (id) this.hub.clanChanged(id);
  }

  /** Junta clãs que procuram guerra; quem esperou demais enfrenta um clã selvagem. */
  async matchmake(now = Date.now()): Promise<number> {
    const clans = await this.prisma.reinosClan.findMany({
      where: { warSearchSince: { not: null }, members: { some: {} } },
      include: { _count: { select: { members: true } } },
      orderBy: { warSearchSince: 'asc' },
    });
    let started = 0;
    while (clans.length > 0) {
      const first = clans.shift()!;
      const size = first._count.members;
      let best = -1;
      clans.forEach((c, i) => {
        const gap = Math.abs(c._count.members - size);
        if (
          gap <= Math.max(2, size / 2) &&
          (best < 0 || gap < Math.abs(clans[best]._count.members - size))
        )
          best = i;
      });
      const rival = best >= 0 ? clans.splice(best, 1)[0] : null;
      if (!rival && now - first.warSearchSince!.getTime() < REINOS_WAR_WAIT_MS)
        continue;
      if (await this.open(first.id, rival?.id ?? null, now)) started++;
    }
    return started;
  }

  private async open(
    clanAId: string,
    clanBId: string | null,
    now: number,
  ): Promise<boolean> {
    const ids = clanBId ? [clanAId, clanBId] : [clanAId];
    await this.prisma.$transaction(
      async (tx) => {
        const claimed = await tx.reinosClan.updateMany({
          where: { id: { in: ids }, warSearchSince: { not: null } },
          data: { warSearchSince: null },
        });
        if (claimed.count !== ids.length)
          throw new DomainError('INVALID_STATE', 'Clã saiu da fila');
        const a = await this.side(tx, clanAId, now);
        const b = clanBId ? await this.side(tx, clanBId, now) : null;
        const size = Math.min(
          REINOS_WAR_MAX,
          a.roster.length,
          b?.roster.length ?? REINOS_WAR_MAX,
        );
        a.roster.length = size;
        if (b) b.roster.length = size;
        const endsAt = now + REINOS_WAR_MS;
        await tx.reinosWar.create({
          data: {
            clanAId,
            clanBId,
            sideA: json(a),
            sideB: json(b ?? this.wildSide(a, now, endsAt)),
            startedAt: new Date(now),
            endsAt: new Date(endsAt),
          },
        });
        for (const e of [...a.roster, ...(b?.roster ?? [])])
          if (e.userId)
            await this.villages.notify(
              tx,
              e.userId,
              'WAR',
              'A guerra começou! Você tem 2 ataques em 24 horas',
            );
      },
      { timeout: 15_000 },
    );
    for (const id of ids) this.hub.clanChanged(id);
    this.logger.log({ event: 'reinos_war_started', clanAId, clanBId });
    return true;
  }

  private async side(tx: Tx, clanId: string, now: number): Promise<Side> {
    const clan = await tx.reinosClan.findUniqueOrThrow({
      where: { id: clanId },
      include: {
        members: {
          include: { village: { include: { profile: true } } },
          orderBy: [
            { village: { tree: 'desc' } },
            { village: { trophies: 'desc' } },
          ],
          take: REINOS_WAR_MAX,
        },
      },
    });
    return {
      name: clan.name,
      emblem: { icon: clan.icon, color: clan.color } as ReinosEmblem,
      roster: clan.members.map(({ village }) => {
        const name = village.profile.nickname ?? 'Sem nome';
        const fort = fortOf(toVillage(village), now);
        return {
          userId: village.userId,
          name,
          tree: village.tree,
          opponent: {
            userId: village.userId,
            name,
            trophies: village.trophies,
            tree: village.tree,
            clan: clan.name,
            theme: toVillage(village).state.theme,
            setup: { ...NO_FORCE, ...fort },
            loot: { amber: 0, sap: 0, moon: 0 },
            winTrophies: 0,
            loseTrophies: 0,
          },
        };
      }),
    };
  }

  private wildSide(rival: Side, now: number, endsAt: number): Side {
    const roster = rival.roster.map((e): SideEntry => {
      const opponent = wildOpponent(e.tree, 0, this.random);
      for (const b of opponent.setup.buildings) delete b.loot;
      const none = { loot: { amber: 0, sap: 0, moon: 0 } };
      return {
        userId: null,
        name: opponent.name,
        tree: e.tree,
        opponent: { ...opponent, ...none, winTrophies: 0, loseTrophies: 0 },
      };
    });
    const minutes = Math.floor((endsAt - now) / 60_000);
    const wild = roster.map((_, by): WildAttack => {
      const stars = [0, 1, 1, 2, 2, 3][this.random(0, 6)];
      return {
        at: now + this.random(30, minutes - 30) * 60_000,
        by,
        slot: this.random(0, roster.length),
        stars,
        destruction: [
          this.random(10, 40),
          this.random(40, 80),
          this.random(80, 100),
          100,
        ][stars],
      };
    });
    return {
      name: 'Bando do Cerrado',
      emblem: { icon: 'pata', color: 'noite' },
      roster,
      wild,
    };
  }

  /** Fecha guerras vencidas, paga os prêmios uma única vez e avisa todo mundo. */
  async settleEnded(now = Date.now()): Promise<number> {
    const due = await this.prisma.reinosWar.findMany({
      where: { settledAt: null, endsAt: { lte: new Date(now) } },
      take: 20,
    });
    for (const war of due) {
      await this.prisma.$transaction(
        async (tx) => {
          const claimed = await tx.reinosWar.updateMany({
            where: { id: war.id, settledAt: null },
            data: { settledAt: new Date(now) },
          });
          if (claimed.count !== 1) return;
          const { a, b } = await this.hits(tx, war, now);
          const sideA = war.sideA as unknown as Side;
          const sideB = war.sideB as unknown as Side;
          const viewA = sideView(sideA, b, a);
          const viewB = sideView(sideB, a, b);
          await tx.reinosWar.update({
            where: { id: war.id },
            data: { starsA: viewA.stars, starsB: viewB.stars },
          });
          await this.reward(tx, war.clanAId, sideA, outcome(viewA, viewB), a);
          await this.reward(tx, war.clanBId, sideB, outcome(viewB, viewA), b);
        },
        { timeout: 20_000 },
      );
      for (const id of [war.clanAId, war.clanBId])
        if (id) this.hub.clanChanged(id);
    }
    return due.length;
  }

  private async reward(
    tx: Tx,
    clanId: string | null,
    side: Side,
    result: 'WIN' | 'LOSS' | 'DRAW',
    hits: Hit[],
  ): Promise<void> {
    if (!clanId) return;
    const win = result === 'WIN';
    await tx.reinosClan.updateMany({
      where: { id: clanId },
      data: {
        xp: { increment: win ? 60 : 20 },
        ...(win ? { warWins: { increment: 1 } } : {}),
      },
    });
    const label = { WIN: 'Vitória', LOSS: 'Derrota', DRAW: 'Empate' }[result];
    // Só quem lutou recebe; vilas travadas em ordem, todas de uma vez.
    const fought = side.roster.filter(
      (e) => e.userId && hits.some((h) => h.byUser === e.userId),
    );
    const villages = await this.villages.lock(
      tx,
      fought.map((e) => e.userId!),
    );
    for (const v of villages.values()) {
      const amount = Math.round(v.row.tree * (win ? 1500 : 500));
      const got = deposit(v, {
        amber: amount,
        sap: amount,
        moon: v.row.tree >= 4 ? (win ? 60 : 20) : 0,
      });
      const crystals = win ? 30 : 10;
      v.wallet.crystals += crystals;
      await this.villages.save(tx, v);
      await this.villages.notify(
        tx,
        v.row.userId,
        'WAR',
        `${label} na guerra! +${got.amber} âmbar, +${got.sap} seiva, +${crystals} cristais`,
      );
      this.hub.villageChanged(v.row.userId);
    }
  }
}

/** Placar de um lado: `against` = ataques sofridos, `made` = ataques feitos. */
function sideView(side: Side, against: Hit[], made: Hit[]): ReinosWarSide {
  const best = (hits: Hit[], slot: number) =>
    hits
      .filter((h) => h.slot === slot)
      .reduce(
        (top, h) =>
          h.stars > top.stars ||
          (h.stars === top.stars && h.destruction > top.destruction)
            ? h
            : top,
        { stars: 0, destruction: 0 },
      );
  const scored = side.roster.map((_, i) => best(made, i));
  return {
    name: side.name,
    emblem: side.emblem,
    stars: scored.reduce((n, s) => n + s.stars, 0),
    destruction: Math.round(
      scored.reduce((n, s) => n + s.destruction, 0) /
        Math.max(1, side.roster.length),
    ),
    roster: side.roster.map((e, slot) => {
      const hit = best(against, slot);
      return {
        slot,
        userId: e.userId,
        name: e.name,
        tree: e.tree,
        stars: hit.stars,
        destruction: hit.destruction,
        attacksLeft: e.userId
          ? Math.max(
              0,
              REINOS_WAR_ATTACKS - made.filter((h) => h.bySlot === slot).length,
            )
          : 0,
      };
    }),
  };
}
function outcome(us: ReinosWarSide, them: ReinosWarSide) {
  const d = us.stars - them.stars || us.destruction - them.destruction;
  return d > 0
    ? ('WIN' as const)
    : d < 0
      ? ('LOSS' as const)
      : ('DRAW' as const);
}
