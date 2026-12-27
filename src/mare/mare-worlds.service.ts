import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { randomInt } from 'node:crypto';
import {
  MARE_MAX_PLAYERS,
  MARE_OFFICIAL_CODE,
  MARE_TICK_RATE,
  ROOM_CODE_ALPHABET,
  type MareAct,
  type MareCreateInput,
  type MareInput,
  type MareServerEvent,
  type MareServerPayloads,
  type MareSnapshot,
  type MareWorldInfo,
} from '../contracts';
import { DomainError } from '../core/domain-error';
import { PrismaService } from '../core/prisma.service';
import { Prisma, type MareWorld } from '../generated/prisma/client';
import { MareSim, type MareSave } from './engine/sim';

export interface MareConfig {
  /** Worlds running at the same time. */
  maxLive: number;
  /** Worlds stored in the database. */
  maxWorlds: number;
}
export const MARE_CONFIG = Symbol('MARE_CONFIG');

/** Sends to one socket, or to everyone in a world. */
export interface MarePublisher {
  toSocket<E extends MareServerEvent>(
    socketId: string,
    event: E,
    payload: MareServerPayloads[E],
  ): void;
}
export const MARE_PUBLISHER = Symbol('MARE_PUBLISHER');

interface Seat {
  userId: string;
  pid: number;
  socketId: string;
  world: Live;
}
interface Live {
  row: Omit<MareWorld, 'state'>;
  owner: string | null;
  sim: MareSim;
  /** By pid. */
  seats: Map<number, Seat>;
  timer?: NodeJS.Timeout;
  lastTick: number;
  lastSave: number;
  saving: Promise<void> | null;
  /** Another process took this world over: stop writing. */
  lost: boolean;
}

export interface MarePlayer {
  userId: string;
  nickname: string;
  isGuest: boolean;
}

const TICK_MS = 1000 / MARE_TICK_RATE;
const SAVE_MS = 20_000;
/** Time away counts for regrowth and upkeep only up to here. */
const MAX_SKIP_MS = 10 * 24 * 3_600_000;
const STALE_MS = 45 * 24 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

const newSeed = () => randomInt(1, 2 ** 31 - 1);
const wipeDate = (days: number, from: number) =>
  days ? new Date(from + days * DAY_MS) : null;

/**
 * Loads worlds when someone enters, runs their loop while anybody is around,
 * and stores them. One process owns a world at a time: loading bumps `epoch`,
 * and saves only land while the epoch is still ours.
 */
@Injectable()
export class MareWorldsService implements OnModuleDestroy {
  private readonly logger = new Logger(MareWorldsService.name);
  private readonly live = new Map<string, Live>();
  private readonly loading = new Map<string, Promise<Live>>();
  private readonly seats = new Map<string, Seat>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(MARE_PUBLISHER) private readonly publisher: MarePublisher,
    @Inject(MARE_CONFIG) private readonly config: MareConfig,
  ) {}

  // --- Listing and creating -------------------------------------------------

  async list(userId: string): Promise<MareWorldInfo[]> {
    await this.ensureOfficial();
    const rows = await this.prisma.mareWorld.findMany({
      where: { OR: [{ isPublic: true }, { ownerId: userId }] },
      omit: { state: true },
      include: { owner: { select: { nickname: true } } },
      orderBy: [{ playedAt: 'desc' }],
      take: 40,
    });
    return rows
      .map(({ owner, ...row }) => this.info(row, owner?.nickname ?? null))
      .sort(
        (a, b) =>
          Number(b.official) - Number(a.official) || b.online - a.online,
      );
  }

  async create(
    player: MarePlayer,
    input: MareCreateInput,
  ): Promise<{ code: string }> {
    if (player.isGuest)
      throw new DomainError(
        'GUEST_NOT_ALLOWED',
        'Entre com uma conta para criar um servidor',
      );
    await this.prisma.mareWorld.deleteMany({
      where: {
        ownerId: { not: null },
        playedAt: { lt: new Date(Date.now() - STALE_MS) },
      },
    });
    const mine = await this.prisma.mareWorld.count({
      where: { ownerId: player.userId },
    });
    if (mine >= 1)
      throw new DomainError('INVALID_STATE', 'Você já tem um servidor');
    if ((await this.prisma.mareWorld.count()) >= this.config.maxWorlds)
      throw new DomainError('ROOM_FULL', 'Limite de servidores atingido');
    const code = Array.from(
      { length: 6 },
      () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)],
    ).join('');
    await this.prisma.mareWorld.create({
      data: {
        ...input,
        code,
        ownerId: player.userId,
        seed: newSeed(),
        wipeAt: wipeDate(input.wipeDays, Date.now()),
      },
    });
    this.logger.log({ event: 'mare_world_created', code });
    return { code };
  }

  private async ensureOfficial(): Promise<void> {
    await this.prisma.mareWorld.createMany({
      data: [
        {
          code: MARE_OFFICIAL_CODE,
          name: 'Ilha Oficial',
          pvp: true,
          rate: 2,
          wipeDays: 30,
          isPublic: true,
          seed: newSeed(),
          wipeAt: wipeDate(30, Date.now()),
        },
      ],
      skipDuplicates: true,
    });
  }

  private info(row: Live['row'], owner: string | null): MareWorldInfo {
    return {
      code: row.code,
      name: row.name,
      owner,
      official: row.ownerId === null,
      isPublic: row.isPublic,
      pvp: row.pvp,
      rate: row.rate,
      wipeDays: row.wipeDays,
      wipeAt: row.wipeAt?.getTime() ?? null,
      online: this.live.get(row.code)?.seats.size ?? 0,
    };
  }

  // --- Players --------------------------------------------------------------

  async join(
    code: string,
    player: MarePlayer,
    socketId: string,
  ): Promise<MareSnapshot> {
    const current = this.seats.get(player.userId);
    // One body per person: a second tab or device takes over the first.
    if (current) {
      if (current.socketId !== socketId)
        this.publisher.toSocket(current.socketId, 'mare:reset', {
          message: 'Você entrou em outro lugar',
        });
      this.leave(player.userId);
    }
    if (code === MARE_OFFICIAL_CODE) await this.ensureOfficial();
    const world = await this.load(code);
    // Joins of the same person can overlap while a world loads: the last one stays.
    if (this.seats.has(player.userId)) this.leave(player.userId);
    if (world.seats.size >= MARE_MAX_PLAYERS)
      throw new DomainError('ROOM_FULL', 'Servidor cheio');
    const snapshot = world.sim.join(player.userId, player.nickname);
    const seat = {
      userId: player.userId,
      pid: snapshot.pid,
      socketId,
      world,
    };
    world.seats.set(seat.pid, seat);
    this.seats.set(player.userId, seat);
    this.start(world);
    return { info: this.info(world.row, world.owner), ...snapshot };
  }

  /** The socket is gone; a newer socket of the same person is left alone. */
  disconnect(userId: string, socketId: string): void {
    if (this.seats.get(userId)?.socketId === socketId) this.leave(userId);
  }

  leave(userId: string): void {
    const seat = this.seats.get(userId);
    if (!seat) return;
    this.seats.delete(userId);
    seat.world.seats.delete(seat.pid);
    seat.world.sim.leave(userId);
  }

  input(userId: string, msg: MareInput): void {
    const seat = this.seats.get(userId);
    seat?.world.sim.input(seat.pid, msg);
  }

  act(userId: string, action: MareAct): void {
    const seat = this.seats.get(userId);
    if (!seat)
      throw new DomainError('NOT_IN_ROOM', 'Você não está em um servidor');
    seat.world.sim.act(seat.pid, action);
  }

  // --- Life of a world ------------------------------------------------------

  private load(code: string): Promise<Live> {
    const live = this.live.get(code);
    if (live && !live.lost) return Promise.resolve(live);
    let pending = this.loading.get(code);
    if (!pending) {
      pending = this.read(code).finally(() => this.loading.delete(code));
      this.loading.set(code, pending);
    }
    return pending;
  }

  private async read(code: string): Promise<Live> {
    if (this.live.size + this.loading.size >= this.config.maxLive)
      throw new DomainError(
        'ROOM_FULL',
        'Muitos servidores ativos agora. Tente a Ilha Oficial',
      );
    const found = await this.prisma.mareWorld.findUnique({
      where: { code },
      select: { id: true },
    });
    if (!found) throw new DomainError('NOT_FOUND', 'Servidor não encontrado');
    const {
      state,
      owner,
      playedAt: before,
      ...row
    } = await this.prisma.mareWorld.update({
      where: { code },
      data: { epoch: { increment: 1 } },
      include: { owner: { select: { nickname: true } } },
    });
    const now = Date.now();
    let save = state as unknown as MareSave | null;
    if (row.wipeAt && row.wipeAt.getTime() <= now) {
      save = null;
      Object.assign(row, await this.wipeRow({ ...row, playedAt: before }));
    }
    const world: Live = {
      row: { ...row, playedAt: before },
      owner: owner?.nickname ?? null,
      seats: new Map(),
      lastTick: now,
      lastSave: now,
      saving: null,
      lost: false,
      sim: this.simulate(row, save, () => world),
    };
    if (save)
      world.sim.skip(
        Math.min(MAX_SKIP_MS, Math.max(0, now - before.getTime())),
      );
    this.live.set(code, world);
    return world;
  }

  private simulate(
    row: Pick<MareWorld, 'seed' | 'pvp' | 'rate'>,
    save: MareSave | null,
    world: () => Live,
  ): MareSim {
    return new MareSim(
      row,
      {
        send: (pid, event, payload) => {
          const { seats } = world();
          if (pid === null)
            for (const s of seats.values())
              this.publisher.toSocket(s.socketId, event, payload);
          else {
            const seat = seats.get(pid);
            if (seat) this.publisher.toSocket(seat.socketId, event, payload);
          }
        },
      },
      save,
    );
  }

  private async wipeRow(row: Live['row']) {
    const data = {
      seed: newSeed(),
      wipeAt: wipeDate(row.wipeDays, Date.now()),
    };
    await this.prisma.mareWorld.updateMany({
      where: { id: row.id, epoch: row.epoch },
      data: { ...data, state: Prisma.DbNull },
    });
    return data;
  }

  private start(world: Live): void {
    if (world.timer) return;
    world.lastTick = Date.now();
    world.timer = setInterval(() => this.step(world), TICK_MS);
  }

  private step(world: Live): void {
    const now = Date.now();
    const ms = Math.min(250, now - world.lastTick);
    world.lastTick = now;
    try {
      world.sim.tick(ms);
    } catch (error) {
      this.logger.error(error);
      Sentry.captureException(error);
    }
    if (world.row.wipeAt && world.row.wipeAt.getTime() <= now)
      return void this.wipe(world);
    if (now - world.lastSave > SAVE_MS && !world.saving) void this.save(world);
    if (!world.seats.size && world.sim.idle) void this.unload(world);
  }

  /** New season: everybody goes back to an empty island. */
  private async wipe(world: Live): Promise<void> {
    this.stop(world);
    this.live.delete(world.row.code);
    const seats = [...world.seats.values()];
    for (const s of seats) this.seats.delete(s.userId);
    try {
      await world.saving;
      await this.wipeRow(world.row);
    } catch (error) {
      // Still due: the next person to enter runs the wipe again.
      this.logger.error(error);
    }
    for (const s of seats)
      this.publisher.toSocket(s.socketId, 'mare:reset', {
        message: 'A maré levou tudo: nova temporada!',
      });
  }

  private stop(world: Live): void {
    clearInterval(world.timer);
    world.timer = undefined;
  }

  private async unload(world: Live): Promise<void> {
    this.stop(world);
    await world.saving;
    await this.save(world);
    // Somebody may have come back while it was being written.
    if (world.seats.size) return this.start(world);
    if (this.live.get(world.row.code) === world)
      this.live.delete(world.row.code);
  }

  private save(world: Live): Promise<void> {
    world.lastSave = Date.now();
    // Serialised right now, so the document is one consistent moment.
    const state = JSON.parse(
      JSON.stringify(world.sim.save()),
    ) as Prisma.InputJsonValue;
    const run = this.prisma.mareWorld
      .updateMany({
        where: { id: world.row.id, epoch: world.row.epoch },
        data: { state, playedAt: new Date() },
      })
      .then(({ count }) => {
        if (count === 0) this.surrender(world);
      })
      .catch((error: unknown) => {
        this.logger.error(error);
        Sentry.captureException(error);
      })
      .finally(() => {
        world.saving = null;
      });
    world.saving = run;
    return run;
  }

  /** A newer process owns this world now (deploy): send everybody there. */
  private surrender(world: Live): void {
    world.lost = true;
    this.stop(world);
    if (this.live.get(world.row.code) === world)
      this.live.delete(world.row.code);
    for (const s of [...world.seats.values()]) {
      this.seats.delete(s.userId);
      this.publisher.toSocket(s.socketId, 'mare:reset', {
        message: 'O servidor foi atualizado',
      });
    }
    world.seats.clear();
  }

  /** Runs before Prisma disconnects (Nest destroys dependents first). */
  async onModuleDestroy(): Promise<void> {
    const worlds = [...this.live.values()];
    for (const w of worlds) this.stop(w);
    await Promise.all(
      worlds.map(async (w) => {
        await w.saving;
        await this.save(w);
      }),
    );
  }
}
