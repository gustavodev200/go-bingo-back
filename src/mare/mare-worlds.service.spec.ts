import type { MareServerEvent } from '../contracts';
import type { PrismaService } from '../core/prisma.service';
import { Prisma } from '../generated/prisma/client';
import {
  MareWorldsService,
  type MarePlayer,
  type MarePublisher,
} from './mare-worlds.service';

type Row = Record<string, unknown> & {
  id: string;
  code: string;
  ownerId: string | null;
  epoch: number;
  state: unknown;
  playedAt: Date;
};

/** Just enough of the table: unique codes, epochs and conditional updates. */
function fakeDb() {
  const rows = new Map<string, Row>();
  let n = 0;
  const insert = (data: Record<string, unknown>) => {
    const row = {
      id: `w${n++}`,
      ownerId: null,
      epoch: 0,
      state: null,
      playedAt: new Date(),
      createdAt: new Date(),
      wipeAt: null,
      ...data,
    } as unknown as Row;
    rows.set(row.code, row);
  };
  const match = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  const mareWorld = {
    createMany: jest.fn(({ data }: { data: { code: string }[] }) => {
      for (const d of data) if (!rows.has(d.code)) insert(d);
      return Promise.resolve();
    }),
    create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
      insert(data);
      return Promise.resolve();
    }),
    deleteMany: jest.fn(() => Promise.resolve()),
    count: jest.fn(({ where }: { where?: Record<string, unknown> } = {}) =>
      Promise.resolve(
        [...rows.values()].filter((r) => match(r, where ?? {})).length,
      ),
    ),
    findMany: jest.fn(() =>
      Promise.resolve([...rows.values()].map((r) => ({ ...r, owner: null }))),
    ),
    findUnique: jest.fn(({ where }: { where: { code: string } }) =>
      Promise.resolve(rows.get(where.code) ?? null),
    ),
    update: jest.fn(({ where }: { where: { code: string } }) => {
      const row = rows.get(where.code)!;
      row.epoch++;
      return Promise.resolve({ ...row, owner: null });
    }),
    updateMany: jest.fn(
      ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const hit = [...rows.values()].filter((r) => match(r, where));
        for (const r of hit) {
          Object.assign(r, data);
          if (r.state === Prisma.DbNull) r.state = null;
        }
        return Promise.resolve({ count: hit.length });
      },
    ),
  };
  return { rows, prisma: { mareWorld } as unknown as PrismaService };
}

const ana: MarePlayer = { userId: 'ana', nickname: 'Ana', isGuest: false };
const beto: MarePlayer = { userId: 'beto', nickname: 'Beto', isGuest: false };
const input = {
  name: 'Minha ilha',
  pvp: true,
  rate: 1 as const,
  wipeDays: 7 as const,
  isPublic: true,
};

function setup(db = fakeDb(), config = { maxLive: 3, maxWorlds: 5 }) {
  const sent: { socketId: string; event: MareServerEvent }[] = [];
  const publisher: MarePublisher = {
    toSocket: (socketId, event) => void sent.push({ socketId, event }),
  };
  return {
    db,
    sent,
    service: new MareWorldsService(db.prisma, publisher, config),
  };
}

describe('MareWorldsService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('always offers the official island first', async () => {
    const { service } = setup();
    await service.create(ana, input);
    const list = await service.list('ana');
    expect(list.map((w) => w.official)).toEqual([true, false]);
    await expect(service.list('ana')).resolves.toHaveLength(2);
  });

  it('lets each account create one server, and guests none', async () => {
    const { service } = setup();
    await service.create(ana, input);
    await expect(service.create(ana, input)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    await expect(
      service.create({ ...beto, isGuest: true }, input),
    ).rejects.toMatchObject({ code: 'GUEST_NOT_ALLOWED' });
  });

  it('runs while somebody plays, then saves and unloads', async () => {
    const { service, sent, db } = setup();
    const snap = await service.join('MAREAA', ana, 's1');
    expect(snap.info.online).toBe(1);
    service.input('ana', { s: 0, m: [[0, 1, 0, 0]], p: 0 });
    await jest.advanceTimersByTimeAsync(1_000);
    expect(sent.filter((s) => s.event === 'mare:frame').length).toBeGreaterThan(
      5,
    );
    service.disconnect('ana', 's1');
    await jest.advanceTimersByTimeAsync(50_000);
    expect(db.rows.get('MAREAA')!.state).toMatchObject({ v: 1 });
    expect(jest.getTimerCount()).toBe(0);
    const again = await service.join('MAREAA', ana, 's2');
    expect(again.pid).toBe(snap.pid);
    expect(again.seed).toBe(snap.seed);
    await service.onModuleDestroy();
  });

  it('keeps one body per person: the newest connection wins', async () => {
    const { service, sent } = setup();
    await service.join('MAREAA', ana, 's1');
    const second = await service.join('MAREAA', ana, 's2');
    expect(second.info.online).toBe(1);
    expect(sent).toContainEqual({ socketId: 's1', event: 'mare:reset' });
    // The old socket closing later must not kick the new one.
    service.disconnect('ana', 's1');
    expect(() =>
      service.act('ana', { t: 'chat', to: 'all', text: 'oi' }),
    ).not.toThrow();
    service.leave('ana');
    expect(() =>
      service.act('ana', { t: 'chat', to: 'all', text: 'oi' }),
    ).toThrow();
    await service.onModuleDestroy();
  });

  it('loads a world once even when two people enter together', async () => {
    const { service, db } = setup();
    await service.list('ana');
    const [a, b] = await Promise.all([
      service.join('MAREAA', ana, 's1'),
      service.join('MAREAA', beto, 's2'),
    ]);
    expect(a.pid).not.toBe(b.pid);
    expect(db.rows.get('MAREAA')!.epoch).toBe(1);
    await service.onModuleDestroy();
  });

  it('gives the world up when another process took it', async () => {
    const db = fakeDb();
    const old = setup(db);
    const fresh = setup(db);
    await old.service.join('MAREAA', ana, 's1');
    await fresh.service.join('MAREAA', beto, 's2');
    await jest.advanceTimersByTimeAsync(21_000);
    expect(old.sent).toContainEqual({ socketId: 's1', event: 'mare:reset' });
    expect(fresh.sent.some((s) => s.event === 'mare:reset')).toBe(false);
    const { state } = db.rows.get('MAREAA')! as {
      state: { players: unknown[] };
    };
    expect(state.players).toHaveLength(1);
    await fresh.service.onModuleDestroy();
  });

  it('wipes on schedule: new island, everybody asked to come back', async () => {
    const { service, sent, db } = setup();
    const { code } = await service.create(ana, input);
    const before = await service.join(code, ana, 's1');
    db.rows.get(code)!.wipeAt = new Date(Date.now() - 1);
    service.leave('ana');
    await jest.advanceTimersByTimeAsync(50_000);
    const after = await service.join(code, ana, 's1');
    expect(after.seed).not.toBe(before.seed);
    expect(after.info.wipeAt).toBeGreaterThan(Date.now());
    // And while people are inside.
    jest.setSystemTime(Date.now() + 8 * 24 * 3_600_000);
    await jest.advanceTimersByTimeAsync(200);
    expect(sent).toContainEqual({ socketId: 's1', event: 'mare:reset' });
    const third = await service.join(code, ana, 's1');
    expect(third.seed).not.toBe(after.seed);
    await service.onModuleDestroy();
  });

  it('refuses unknown codes and too many live worlds', async () => {
    const { service } = setup(fakeDb(), { maxLive: 1, maxWorlds: 5 });
    await expect(service.join('ZZZZZZ', ana, 's')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const { code } = await service.create(ana, input);
    await service.join('MAREAA', beto, 's2');
    await expect(service.join(code, ana, 's1')).rejects.toMatchObject({
      code: 'ROOM_FULL',
    });
    await service.onModuleDestroy();
  });
});
