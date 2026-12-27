import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  REINOS_BATTLE_TICKS,
  REINOS_HERO_IDS,
  REINOS_HERO_REST_MS,
  REINOS_SPELL_IDS,
  REINOS_TICK_MS,
  REINOS_TROOP_IDS,
  ReinosBattleSim,
  reinosArmySpace,
  type ReinosBattleLog,
  type ReinosBattleResult,
  type ReinosCommand,
  type ReinosLiveBattle,
  type ReinosLoot,
  type ReinosOpponent,
  type ReinosReplay,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { PrismaService } from '../core/prisma.service';
import { RANDOM_INT, type RandomInt } from '../core/random';
import type { ReinosBattle } from '../generated/prisma/client';
import {
  forceOf,
  fortOf,
  totalLoot,
  trophyDelta,
  trophyStakes,
  wildOpponent,
} from './engine/opponent';
import {
  bump,
  deposit,
  rob,
  seasonKey,
  settle,
  treeLevel,
} from './engine/village';
import { ReinosHub } from './reinos-hub';
import {
  json,
  toVillage,
  VillageService,
  type Loaded,
  type Tx,
} from './village.service';
import { WarService } from './war.service';

const HOUR = 3_600_000;
export const BATTLE_MS = REINOS_BATTLE_TICKS * REINOS_TICK_MS;
/** Folga até o servidor encerrar sozinho uma batalha abandonada. */
export const BATTLE_GRACE_MS = 15_000;
/** Comando pode chegar um pouco adiantado (relógio) ou atrasado (rede), nunca muito. */
const AHEAD_TICKS = 10;
const LATE_TICKS = 160;
const SAME_TARGET_MS = 6 * HOUR;
const FOUND_TTL_MS = 5 * 60_000;
const MAX_COMMANDS = 400;

/**
 * Invasões. O servidor congela a vila, recebe só COMANDOS (com o tick em que
 * aconteceram, conferido contra o relógio dele) e no fim simula tudo de novo:
 * estrelas, saque e troféus saem daqui, nunca do cliente.
 */
@Injectable()
export class BattleService {
  private readonly logger = new Logger(BattleService.name);
  private readonly found = new Map<
    string,
    { opponent: ReinosOpponent; at: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly villages: VillageService,
    private readonly wars: WarService,
    private readonly hub: ReinosHub,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
  ) {}

  /** Procura um rival na faixa de troféus; sem ninguém disponível, uma aldeia selvagem. */
  async find(userId: string, now = Date.now()): Promise<ReinosOpponent> {
    const me = await this.prisma.reinosVillage.findUniqueOrThrow({
      where: { userId },
      include: { member: true },
    });
    const skip = this.found.get(userId)?.opponent.userId;
    const recent = await this.prisma.reinosBattle.findMany({
      where: {
        attackerId: userId,
        defenderId: { not: null },
        startedAt: { gt: new Date(now - SAME_TARGET_MS) },
      },
      select: { defenderId: true },
    });
    const blocked = [userId, ...recent.map((b) => b.defenderId!)];
    const date = new Date(now);
    let opponent: ReinosOpponent | null = null;
    for (const span of [150, 400]) {
      const rows = await this.prisma.reinosVillage.findMany({
        where: {
          userId: { notIn: blocked },
          trophies: { gte: me.trophies - span, lte: me.trophies + span },
          AND: [
            { OR: [{ shieldUntil: null }, { shieldUntil: { lt: date } }] },
            { OR: [{ lockedUntil: null }, { lockedUntil: { lt: date } }] },
            ...(me.member
              ? [
                  {
                    NOT: { member: { is: { clanId: me.member.clanId } } },
                  },
                ]
              : []),
          ],
        },
        select: { userId: true },
        orderBy: { updatedAt: 'desc' },
        take: 80,
      });
      const pool = rows.filter(
        (r) => !this.hub.isOnline(r.userId) && r.userId !== skip,
      );
      if (pool.length === 0) continue;
      const pick = pool[this.random(0, pool.length)];
      opponent = await this.describe(pick.userId, me.trophies, me.tree, now);
      break;
    }
    opponent ??= wildOpponent(
      Math.max(1, Math.min(8, me.tree - (this.random(0, 3) === 0 ? 1 : 0))),
      Math.max(0, me.trophies + this.random(-40, 41)),
      this.random,
    );
    for (const [id, f] of this.found)
      if (now - f.at > FOUND_TTL_MS) this.found.delete(id);
    this.found.set(userId, { opponent, at: now });
    return opponent;
  }

  private async describe(
    userId: string,
    trophies: number,
    tree: number,
    now: number,
  ): Promise<ReinosOpponent> {
    const row = await this.prisma.reinosVillage.findUniqueOrThrow({
      where: { userId },
      include: { profile: true, member: { include: { clan: true } } },
    });
    return this.toOpponent(
      toVillage(row),
      row.profile.nickname ?? 'Sem nome',
      row.member?.clan.name ?? null,
      trophies,
      tree,
      now,
    );
  }

  private toOpponent(
    v: Loaded,
    name: string,
    clan: string | null,
    myTrophies: number,
    myTree: number,
    now: number,
  ): ReinosOpponent {
    settle(v, now);
    const fort = fortOf(v, now, myTree);
    return {
      userId: v.row.userId,
      name,
      trophies: v.row.trophies,
      tree: treeLevel(v),
      clan,
      theme: v.state.theme,
      setup: {
        ...fort,
        army: {},
        spells: {},
        spellLevel: 1,
        troopLevels: {},
        heroes: {},
      },
      loot: totalLoot(fort),
      ...trophyStakes(myTrophies, v.row.trophies),
    };
  }

  /** Começa a invasão do último rival encontrado, ou da vaga `warSlot` da guerra. */
  async start(
    userId: string,
    warSlot?: number,
    now = Date.now(),
  ): Promise<ReinosLiveBattle> {
    await this.closeExpired(now, userId);
    const found = this.found.get(userId);
    if (warSlot === undefined && (!found || now - found.at > FOUND_TTL_MS))
      throw new DomainError('INVALID_STATE', 'Procure um rival primeiro');
    const war =
      warSlot === undefined
        ? null
        : await this.wars.target(userId, warSlot, now);
    const defenderId = war ? null : found!.opponent.userId;
    const id = await this.prisma.$transaction(
      async (tx) => {
        const open = await tx.reinosBattle.findFirst({
          where: { attackerId: userId, finishedAt: null },
        });
        if (open)
          throw new DomainError(
            'GAME_IN_PROGRESS',
            'Você já está numa invasão',
          );
        const locked = await this.villages.lock(
          tx,
          defenderId ? [userId, defenderId] : [userId],
        );
        const me = locked.get(userId)!;
        if ((me.row.lockedUntil?.getTime() ?? 0) > now)
          throw new DomainError(
            'GAME_IN_PROGRESS',
            'Sua vila está sendo invadida! Espere a poeira baixar',
          );
        settle(me, now);
        const force = forceOf(me, now);
        if (
          reinosArmySpace(force.army) === 0 &&
          Object.keys(force.heroes).length === 0
        )
          throw new DomainError('INVALID_STATE', 'Treine guerreiros antes');
        let opponent = war ? war.opponent : found!.opponent;
        if (war) await this.wars.reserve(tx, war.warId, userId);
        if (defenderId) {
          const them = locked.get(defenderId);
          const free =
            them &&
            (them.row.shieldUntil?.getTime() ?? 0) <= now &&
            (them.row.lockedUntil?.getTime() ?? 0) <= now &&
            !this.hub.isOnline(defenderId);
          if (!free)
            throw new DomainError(
              'INVALID_STATE',
              'Esse reino não está mais disponível. Procure outro',
            );
          opponent = this.toOpponent(
            them,
            opponent.name,
            opponent.clan,
            me.row.trophies,
            treeLevel(me),
            now,
          );
          await tx.reinosVillage.update({
            where: { userId: defenderId },
            data: {
              lockedUntil: new Date(now + BATTLE_MS + BATTLE_GRACE_MS * 2),
            },
          });
        }
        // O exército inteiro sai para a batalha; o que não for usado volta no fim.
        me.state.army = {};
        me.state.spells = {};
        await this.villages.save(tx, me, war ? {} : { shieldUntil: null });
        const battle = await tx.reinosBattle.create({
          data: {
            kind: war ? 'WAR' : 'RAID',
            attackerId: userId,
            defenderId,
            warId: war?.warId,
            warSlot,
            opponent: json({
              ...opponent,
              setup: { ...opponent.setup, ...force },
            }),
            startedAt: new Date(now),
          },
        });
        return battle.id;
      },
      { timeout: 10_000 },
    );
    this.found.delete(userId);
    if (defenderId) this.hub.villageChanged(defenderId);
    const timer = setTimeout(
      () => void this.closeExpired().catch((e) => this.logger.error(e)),
      BATTLE_MS + BATTLE_GRACE_MS + 500,
    );
    timer.unref();
    this.logger.log({ event: 'reinos_battle_started', battleId: id });
    return (await this.resume(userId))!;
  }

  async resume(
    userId: string,
    now = Date.now(),
  ): Promise<ReinosLiveBattle | null> {
    await this.closeExpired(now, userId);
    const row = await this.prisma.reinosBattle.findFirst({
      where: { attackerId: userId, finishedAt: null },
    });
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      opponent: row.opponent as unknown as ReinosOpponent,
      commands: row.commands as unknown as ReinosCommand[],
      elapsed: elapsed(row, now),
    };
  }

  /** Acrescenta comandos. `from` torna o reenvio (ack perdido) inofensivo. */
  async commands(
    userId: string,
    battleId: string,
    from: number,
    commands: ReinosCommand[],
    now = Date.now(),
  ): Promise<null> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockBattle(tx, battleId);
      if (row.attackerId !== userId || row.finishedAt)
        throw new DomainError('INVALID_STATE', 'Essa invasão já terminou');
      const known = row.commands as unknown as ReinosCommand[];
      if (from > known.length)
        throw new DomainError('INVALID_STATE', 'Invasão fora de sincronia');
      const fresh = commands.slice(known.length - from);
      if (fresh.length === 0) return;
      if (known.length + fresh.length > MAX_COMMANDS)
        throw new DomainError('INVALID_STATE', 'Comandos demais');
      const clock = elapsed(row, now);
      let last = known.at(-1)?.t ?? 0;
      for (const c of fresh) {
        if (c.t < last || c.t > clock + AHEAD_TICKS || c.t < clock - LATE_TICKS)
          throw new DomainError('INVALID_STATE', 'Invasão fora de sincronia');
        last = c.t;
      }
      await tx.reinosBattle.update({
        where: { id: battleId },
        data: { commands: json([...known, ...fresh]) },
      });
    });
    return null;
  }

  private async lockBattle(tx: Tx, id: string): Promise<ReinosBattle> {
    await tx.$queryRaw`SELECT "id" FROM "ReinosBattle" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const row = await tx.reinosBattle.findUnique({ where: { id } });
    if (!row) throw new DomainError('NOT_FOUND', 'Invasão não encontrada');
    return row;
  }

  async finish(
    userId: string | null,
    battleId: string,
    now = Date.now(),
  ): Promise<ReinosBattleResult> {
    const { result, defenderId } = await this.prisma.$transaction(
      async (tx) => {
        const row = await this.lockBattle(tx, battleId);
        if (userId !== null && row.attackerId !== userId)
          throw new DomainError('NOT_FOUND', 'Invasão não encontrada');
        if (row.result)
          return {
            result: row.result as unknown as ReinosBattleResult,
            defenderId: null,
          };
        const clock = elapsed(row, now);
        const opponent = row.opponent as unknown as ReinosOpponent;
        const sim = new ReinosBattleSim(opponent.setup);
        for (const c of row.commands as unknown as ReinosCommand[])
          sim.queue(c);
        sim.run(Math.min(REINOS_BATTLE_TICKS, clock + AHEAD_TICKS));
        if (!sim.ended)
          throw new DomainError('INVALID_STATE', 'A invasão ainda não acabou');
        const result = await this.settleBattle(tx, row, opponent, sim, now);
        return { result, defenderId: row.defenderId };
      },
      { timeout: 15_000 },
    );
    if (defenderId) this.hub.villageChanged(defenderId);
    return result;
  }

  private async settleBattle(
    tx: Tx,
    row: ReinosBattle,
    opponent: ReinosOpponent,
    sim: ReinosBattleSim,
    now: number,
  ): Promise<ReinosBattleResult> {
    const raid = row.kind === 'RAID';
    const locked = await this.villages.lock(
      tx,
      row.defenderId ? [row.attackerId, row.defenderId] : [row.attackerId],
    );
    const me = locked.get(row.attackerId)!;
    const them = row.defenderId ? locked.get(row.defenderId) : undefined;
    settle(me, now);

    // Quem não foi para o campo volta ao acampamento.
    for (const id of REINOS_TROOP_IDS)
      if (sim.army[id])
        me.state.army[id] = (me.state.army[id] ?? 0) + sim.army[id];
    for (const id of REINOS_SPELL_IDS)
      if (sim.spells[id])
        me.state.spells[id] = (me.state.spells[id] ?? 0) + sim.spells[id];
    const wounds = sim.heroWounds();
    for (const id of REINOS_HERO_IDS) {
      const hero = me.state.heroes[id];
      if (hero && wounds[id])
        hero.readyAt = now + Math.round(REINOS_HERO_REST_MS * wounds[id]);
    }

    const stars = sim.stars;
    const taken: ReinosLoot = { amber: 0, sap: 0, moon: 0 };
    let theirTrophies = 0;
    let trophies = 0;
    if (raid) {
      Object.assign(taken, sim.loot);
      const delta = trophyDelta(stars, opponent);
      trophies = Math.max(-me.row.trophies, delta);
      if (them) {
        // Só sai do rival o que ele de fato tem: nada é criado do nada.
        rob(them, taken, now);
        theirTrophies = Math.max(-them.row.trophies, -delta);
        them.state.garrison = [...sim.garrisonLeft()];
        settle(them, now);
        if (stars === 0) bump(them, 'defended', 1);
        const shield = stars === 3 ? 12 : stars === 2 ? 8 : stars === 1 ? 4 : 0;
        const points = them.row.trophies + theirTrophies;
        await this.villages.save(tx, them, {
          trophies: points,
          best: Math.max(them.row.best, points),
          lockedUntil: null,
          ...(shield > 0 ? { shieldUntil: new Date(now + shield * HOUR) } : {}),
        });
        const name = await this.nameOf(tx, row.attackerId);
        await this.villages.notify(
          tx,
          them.row.userId,
          stars > 0 ? 'ATTACKED' : 'DEFENDED',
          stars > 0
            ? `${name} invadiu sua vila: ${stars}★, ${sim.destruction}% destruído, levou ${taken.amber} de âmbar e ${taken.sap} de seiva`
            : `Sua vila resistiu à invasão de ${name}!`,
        );
      }
    }
    const got = deposit(me, taken);
    const prize = stars * (raid ? 150 : 400) * opponent.tree;
    const bonus = deposit(me, {
      amber: prize,
      sap: prize,
      moon: opponent.tree >= 4 ? stars * 8 : 0,
    });
    me.xp += stars * 8 + 2;
    bump(me, 'attacks', 1);
    if (stars > 0) bump(me, 'wins', 1);
    bump(me, 'stars', stars);
    bump(me, 'looted', got.amber + got.sap + got.moon);
    if (!raid) bump(me, 'warStars', stars);
    const points = me.row.trophies + trophies;
    await this.villages.save(tx, me, {
      trophies: points,
      best: Math.max(me.row.best, points),
    });
    if (trophies > 0) {
      const key = {
        userId: row.attackerId,
        seasonKey: seasonKey(now),
      };
      await tx.reinosSeasonScore.upsert({
        where: { userId_seasonKey: key },
        create: { ...key, points: trophies },
        update: { points: { increment: trophies } },
      });
    }
    const result: ReinosBattleResult = {
      battleId: row.id,
      kind: row.kind,
      stars,
      destruction: sim.destruction,
      loot: got,
      bonus,
      trophies,
      used: sim.used,
    };
    await tx.reinosBattle.update({
      where: { id: row.id },
      data: {
        result: json(result),
        stars,
        destruction: sim.destruction,
        defenderTrophies: theirTrophies,
        finishedAt: new Date(now),
      },
    });
    if (row.warId) await this.wars.scored(tx, row.warId);
    this.logger.log({
      event: 'reinos_battle_finished',
      battleId: row.id,
      stars,
      destruction: sim.destruction,
    });
    return result;
  }

  private async nameOf(tx: Tx, userId: string): Promise<string> {
    const p = await tx.profile.findUnique({ where: { id: userId } });
    return p?.nickname ?? 'Alguém';
  }

  /** Encerra batalhas cujo tempo acabou sem o cliente avisar (caiu, fechou a aba). */
  async closeExpired(now = Date.now(), attackerId?: string): Promise<number> {
    const rows = await this.prisma.reinosBattle.findMany({
      where: {
        finishedAt: null,
        attackerId,
        startedAt: { lt: new Date(now - BATTLE_MS - BATTLE_GRACE_MS) },
      },
      select: { id: true },
      take: 50,
    });
    for (const { id } of rows) await this.finish(null, id, now);
    return rows.length;
  }

  async history(userId: string): Promise<ReinosBattleLog[]> {
    const rows = await this.prisma.reinosBattle.findMany({
      where: {
        finishedAt: { not: null },
        OR: [{ attackerId: userId }, { defenderId: userId }],
      },
      include: { attacker: { include: { profile: true } } },
      orderBy: { startedAt: 'desc' },
      take: 30,
    });
    return rows.map((b) => {
      const result = b.result as unknown as ReinosBattleResult;
      const attack = b.attackerId === userId;
      return {
        id: b.id,
        kind: b.kind,
        attack,
        rival: attack
          ? (b.opponent as unknown as ReinosOpponent).name
          : (b.attacker.profile.nickname ?? 'Sem nome'),
        stars: b.stars,
        destruction: b.destruction,
        loot: result.loot,
        trophies: attack ? result.trophies : b.defenderTrophies,
        at: b.startedAt.getTime(),
      };
    });
  }

  /** Só quem participou (ou é do clã, numa guerra) assiste. */
  async replay(userId: string, battleId: string): Promise<ReinosReplay> {
    const b = await this.prisma.reinosBattle.findUnique({
      where: { id: battleId },
      include: { attacker: { include: { profile: true } } },
    });
    if (!b?.finishedAt || (b.attackerId !== userId && b.defenderId !== userId))
      throw new DomainError('NOT_FOUND', 'Replay não encontrado');
    const opponent = b.opponent as unknown as ReinosOpponent;
    return {
      setup: opponent.setup,
      commands: b.commands as unknown as ReinosCommand[],
      theme: opponent.theme,
      attacker: b.attacker.profile.nickname ?? 'Sem nome',
      defender: opponent.name,
    };
  }
}

function elapsed(row: { startedAt: Date }, now: number): number {
  return Math.max(
    0,
    Math.floor((now - row.startedAt.getTime()) / REINOS_TICK_MS),
  );
}
