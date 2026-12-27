import { Inject, Injectable } from '@nestjs/common';
import {
  REINOS_SHIELD_OFFER,
  reinosCaps,
  type ReinosNotice,
  type ReinosNoticeKind,
  type ReinosParsed,
  type ReinosSnapshot,
  type ReinosVillageState,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { isUniqueViolation } from '../core/prisma-errors';
import { PrismaService } from '../core/prisma.service';
import { RANDOM_INT, type RandomInt } from '../core/random';
import type { Prisma, ReinosVillage } from '../generated/prisma/client';
import * as rules from './engine/village';
import type { Village } from './engine/village';
import { ReinosHub } from './reinos-hub';

export type Tx = Prisma.TransactionClient;
export interface Loaded extends Village {
  row: ReinosVillage;
}
const TAG_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NEW_SHIELD_MS = 24 * 3_600_000;
export const json = (value: unknown) => value as Prisma.InputJsonValue;

/** Único caminho de leitura e escrita da vila: trava a linha, põe em dia, aplica a regra e salva. */
@Injectable()
export class VillageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: ReinosHub,
    @Inject(RANDOM_INT) private readonly random: RandomInt,
  ) {}

  async ensure(userId: string, now = Date.now()): Promise<void> {
    const found = await this.prisma.reinosVillage.findUnique({
      where: { userId },
      select: { userId: true },
    });
    if (found) return;
    const v = rules.newVillage(now);
    for (let attempt = 0; ; attempt++) {
      const tag = Array.from(
        { length: 7 },
        () => TAG_CHARS[this.random(0, TAG_CHARS.length)],
      ).join('');
      try {
        await this.prisma.reinosVillage.create({
          data: {
            userId,
            tag,
            ...v.wallet,
            state: json(v.state),
            shieldUntil: new Date(now + NEW_SHIELD_MS),
          },
        });
        return;
      } catch (error) {
        if (!isUniqueViolation(error) || attempt >= 4) throw error;
        // Outra aba criou a vila, ou a etiqueta (raríssimo) repetiu.
        const other = await this.prisma.reinosVillage.findUnique({
          where: { userId },
          select: { userId: true },
        });
        if (other) return;
      }
    }
  }

  /** Trava as vilas sempre na mesma ordem (sem deadlock entre dois ataques cruzados). */
  async lock(tx: Tx, userIds: string[]): Promise<Map<string, Loaded>> {
    await tx.$queryRaw`
      SELECT "userId" FROM "ReinosVillage" WHERE "userId" = ANY(${userIds}::uuid[])
      ORDER BY "userId" FOR UPDATE`;
    const rows = await tx.reinosVillage.findMany({
      where: { userId: { in: userIds } },
    });
    return new Map(rows.map((row) => [row.userId, toVillage(row)]));
  }

  async save(
    tx: Tx,
    v: Loaded,
    extra: Prisma.ReinosVillageUpdateInput = {},
  ): Promise<void> {
    v.row = await tx.reinosVillage.update({
      where: { userId: v.row.userId },
      data: {
        ...v.wallet,
        xp: v.xp,
        tree: rules.treeLevel(v),
        state: json(v.state),
        ...extra,
      },
    });
  }

  async notify(
    tx: Tx,
    userId: string,
    kind: ReinosNoticeKind,
    text: string,
  ): Promise<void> {
    const row = await tx.reinosNotice.create({
      data: { userId, kind, text: text.slice(0, 200) },
    });
    this.hub.notice(userId, toNotice(row));
  }

  /**
   * Transação de uma vila: põe em dia, roda `fn` e salva. Durante uma invasão o
   * dono só pode olhar (`whileLocked`), para não esvaziar os cofres no meio.
   */
  async mutate<T>(
    userId: string,
    fn: (v: Loaded, tx: Tx, now: number) => T | Promise<T>,
    whileLocked = false,
    now = Date.now(),
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        const v = (await this.lock(tx, [userId])).get(userId);
        if (!v) throw new DomainError('NOT_FOUND', 'Vila não encontrada');
        if (!whileLocked && (v.row.lockedUntil?.getTime() ?? 0) > now)
          throw new DomainError(
            'GAME_IN_PROGRESS',
            'Sua vila está sendo invadida! Espere a poeira baixar',
          );
        for (const text of rules.settle(v, now))
          await this.notify(tx, userId, 'BUILD_DONE', text);
        const out = await fn(v, tx, now);
        await this.save(tx, v);
        return out;
      },
      { timeout: 10_000 },
    );
  }

  /** Aplica uma regra da vila e devolve o retrato atualizado. */
  async act(
    userId: string,
    rule: (v: Loaded, now: number) => void,
    whileLocked = false,
  ): Promise<ReinosSnapshot> {
    await this.mutate(userId, (v, _tx, now) => rule(v, now), whileLocked);
    return this.snapshot(userId);
  }

  async buyShield(userId: string): Promise<ReinosSnapshot> {
    await this.mutate(userId, async (v, tx, now) => {
      rules.payShield(v);
      const from = Math.max(now, v.row.shieldUntil?.getTime() ?? 0);
      const until = from + REINOS_SHIELD_OFFER.hours * 3_600_000;
      if (until - now > 3 * 24 * 3_600_000)
        throw new DomainError('INVALID_STATE', 'O escudo já está no máximo');
      await tx.reinosVillage.update({
        where: { userId },
        data: { shieldUntil: new Date(until) },
      });
    });
    return this.snapshot(userId);
  }

  rush(userId: string, input: ReinosParsed<'rush'>) {
    return this.act(userId, (v, now) => {
      rules.rush(v, input, now);
    });
  }

  async snapshot(userId: string, now = Date.now()): Promise<ReinosSnapshot> {
    const key = rules.seasonKey(now);
    const [row, unread, battle, season] = await Promise.all([
      this.prisma.reinosVillage.findUniqueOrThrow({
        where: { userId },
        include: { profile: true, member: true },
      }),
      this.prisma.reinosNotice.count({ where: { userId, read: false } }),
      this.prisma.reinosBattle.findFirst({
        where: { attackerId: userId, finishedAt: null },
        select: { id: true },
      }),
      this.prisma.reinosSeasonScore.findUnique({
        where: { userId_seasonKey: { userId, seasonKey: key } },
      }),
    ]);
    const { wallet, state, xp } = toVillage(row);
    const later = (d: Date | null) =>
      d && d.getTime() > now ? d.getTime() : null;
    return {
      now,
      userId,
      name: row.profile.nickname ?? 'Sem nome',
      tag: row.tag,
      wallet,
      caps: reinosCaps(state.buildings),
      xp,
      trophies: row.trophies,
      best: row.best,
      season: {
        key,
        points: season?.points ?? 0,
        endsAt: rules.seasonEnd(key),
      },
      shieldUntil: later(row.shieldUntil),
      clanId: row.member?.clanId ?? null,
      state,
      unread,
      battleId: battle?.id ?? null,
      lockedUntil: later(row.lockedUntil),
    };
  }
}

export function toVillage(row: ReinosVillage): Loaded {
  return {
    row,
    wallet: {
      amber: row.amber,
      sap: row.sap,
      moon: row.moon,
      crystals: row.crystals,
    },
    xp: row.xp,
    state: structuredClone(row.state) as unknown as ReinosVillageState,
  };
}
export function toNotice(row: {
  id: string;
  kind: string;
  text: string;
  read: boolean;
  createdAt: Date;
}): ReinosNotice {
  return {
    id: row.id,
    kind: row.kind as ReinosNoticeKind,
    text: row.text,
    read: row.read,
    at: row.createdAt.getTime(),
  };
}
