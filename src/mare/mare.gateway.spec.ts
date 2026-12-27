import type { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import type { Ack, MareFrameMsg, MareSnapshot } from '../contracts';
import { JwtVerifier } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { PrismaService } from '../core/prisma.service';
import { ProfilesService } from '../profiles/profiles.service';
import { SocketMarePublisher } from './mare-publisher';
import {
  MARE_CONFIG,
  MARE_PUBLISHER,
  MareWorldsService,
} from './mare-worlds.service';
import { MareGateway } from './mare.gateway';

/** Real Nest app, real Socket.IO clients; auth, profiles and database are stubs. */
describe('MareGateway (Socket.IO integration)', () => {
  let app: INestApplication;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const row = {
      id: 'w1',
      code: 'MAREAA',
      name: 'Ilha Oficial',
      ownerId: null,
      isPublic: true,
      pvp: true,
      rate: 1,
      wipeDays: 0,
      wipeAt: null,
      seed: 7,
      state: null,
      epoch: 1,
      playedAt: new Date(),
      owner: null,
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        MareGateway,
        MareWorldsService,
        SocketMarePublisher,
        { provide: MARE_PUBLISHER, useExisting: SocketMarePublisher },
        { provide: MARE_CONFIG, useValue: { maxLive: 2, maxWorlds: 5 } },
        {
          provide: PrismaService,
          useValue: {
            mareWorld: {
              createMany: () => Promise.resolve(),
              findMany: () => Promise.resolve([row]),
              findUnique: () => Promise.resolve(row),
              update: () => Promise.resolve(row),
              updateMany: () => Promise.resolve({ count: 1 }),
            },
          },
        },
        {
          provide: JwtVerifier,
          useValue: {
            verify: (token: string) =>
              token.startsWith('ok:')
                ? Promise.resolve({ id: token.slice(3), isAnonymous: false })
                : Promise.reject(new DomainError('UNAUTHENTICATED', 'no')),
          },
        },
        {
          provide: ProfilesService,
          useValue: {
            ensure: ({ id }: { id: string }) =>
              Promise.resolve({ nickname: id === 'nonick' ? null : id }),
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0, '127.0.0.1');
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    url = `http://127.0.0.1:${port}/mare`;
  });
  afterEach(() => sockets.splice(0).forEach((s) => s.close()));
  afterAll(() => app.close());

  const connect = (token?: string) =>
    new Promise<Socket>((resolve, reject) => {
      const s = io(url, {
        auth: token ? { token } : {},
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      sockets.push(s);
      s.once('connect', () => resolve(s));
      s.once('connect_error', reject);
    });
  const ask = <T>(s: Socket, event: string, body: unknown = {}) =>
    s.timeout(4000).emitWithAck(event, body) as Promise<Ack<T>>;

  it('rejects sockets without a valid session', async () => {
    await expect(connect()).rejects.toThrow('UNAUTHENTICATED');
    await expect(connect('bad')).rejects.toThrow('UNAUTHENTICATED');
  });

  it('puts two players in the same island and shows one to the other', async () => {
    const [a, b] = await Promise.all([connect('ok:ana'), connect('ok:beto')]);
    const first = await ask<MareSnapshot>(a, 'mare:join', { code: 'MAREAA' });
    const second = await ask<MareSnapshot>(b, 'mare:join', { code: 'mareaa' });
    if (!first.ok || !second.ok) throw new Error('join failed');
    expect(second.data.players.map((p) => p.name).sort()).toEqual([
      'ana',
      'beto',
    ]);
    const service = app.get(MareWorldsService);
    const { sim } = (
      service as unknown as {
        live: Map<string, { sim: import('./engine/sim').MareSim }>;
      }
    ).live.get('MAREAA')!;
    const [s] = sim.space.map.spawns;
    sim.teleport('ana', s.x, s.z);
    sim.teleport('beto', s.x + 2, s.z);
    const seen = await new Promise<MareFrameMsg>((resolve) =>
      b.on('mare:frame', (f: MareFrameMsg) => {
        if (f.e.some((e) => e[0] === 0)) resolve(f);
      }),
    );
    expect(seen.e.find((e) => e[0] === 0)![1]).toBe(first.data.pid);
    const heard = new Promise((resolve) => b.on('mare:chat', resolve));
    await ask(a, 'mare:act', { t: 'chat', to: 'all', text: ' oi ' });
    await expect(heard).resolves.toMatchObject({ from: 'ana', text: 'oi' });
    await expect(ask(a, 'mare:leave')).resolves.toMatchObject({ ok: true });
  });

  it('validates every payload and explains refusals', async () => {
    const s = await connect('ok:caio');
    await expect(
      ask(s, 'mare:act', { t: 'chat', to: 'all', text: 'oi' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IN_ROOM' } });
    await expect(
      ask(s, 'mare:act', { t: 'give', item: 'rifle' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    await expect(ask(s, 'mare:join', { code: '!' })).resolves.toMatchObject({
      ok: false,
    });
    s.emit('mare:input', { s: 0, m: [[9, 9, 0, 0]], p: 0 });
    await ask(s, 'mare:join', { code: 'MAREAA' });
    await expect(
      ask(s, 'mare:act', { t: 'craft', item: 'rifle', n: 1 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_MOVE' } });
    await expect(ask(s, 'mare:list')).resolves.toMatchObject({ ok: true });
  });

  it('needs a nickname and slows down spam', async () => {
    const s = await connect('ok:nonick');
    await expect(
      ask(s, 'mare:join', { code: 'MAREAA' }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'NICKNAME_REQUIRED' },
    });
    const all = await Promise.all(
      Array.from({ length: 12 }, () => ask(s, 'mare:list')),
    );
    expect(all.some((r) => !r.ok && r.error.code === 'RATE_LIMITED')).toBe(
      true,
    );
  });
});
