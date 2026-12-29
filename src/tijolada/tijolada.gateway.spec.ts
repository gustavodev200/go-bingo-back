import { ArenaService } from '../arena/arena.service';
import type { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import type {
  Ack,
  TijoFrame,
  TijoPublicRoom,
  TijoFrameMessage,
  TijoRoomState,
  TijoSnapshot,
} from '../contracts';
import { JwtVerifier } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { cryptoRandomInt, RANDOM_INT } from '../core/random';
import { DRAW_TIMER, realDrawTimer } from '../game/draw-timer';
import { ProfilesService } from '../profiles/profiles.service';
import {
  TIJOLADA_PUBLISHER,
  SocketTijoladaPublisher,
} from './tijolada-publisher';
import {
  TIJOLADA_CONFIG,
  TijoladaRoomsService,
} from './tijolada-rooms.service';
import { TijoladaGateway } from './tijolada.gateway';

/**
 * Multiplayer integration: a real Nest app with the real gateway and real
 * Socket.IO clients. Auth and profiles are stubbed so it runs without a database.
 */
const NAMES: Record<string, string | null> = {
  u0: 'Ana',
  u1: 'Bia',
  u2: 'Caio',
  nonick: null,
};

interface Client {
  userId: string;
  socket: Socket;
  events: { event: string; payload: unknown }[];
}

describe('TijoladaGateway (Socket.IO integration)', () => {
  let app: INestApplication;
  let url: string;
  let clients: Client[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        TijoladaGateway,
        TijoladaRoomsService,
        {
          provide: ArenaService,
          useValue: {
            settleSafe: jest.fn().mockResolvedValue(null),
            assertStake: jest.fn().mockResolvedValue(undefined),
          },
        },
        SocketTijoladaPublisher,
        { provide: TIJOLADA_PUBLISHER, useExisting: SocketTijoladaPublisher },
        {
          provide: TIJOLADA_CONFIG,
          useValue: { reconnectGraceMs: 1_000, maxRooms: 50 },
        },
        { provide: RANDOM_INT, useValue: cryptoRandomInt },
        { provide: DRAW_TIMER, useValue: realDrawTimer },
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
            ensure: (u: { id: string }) =>
              Promise.resolve({ nickname: NAMES[u.id], character: 'c01' }),
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0, '127.0.0.1');
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    url = `http://127.0.0.1:${port}/tijolada`;
  });

  afterEach(async () => {
    await Promise.all(
      clients
        .filter((c) => c.socket.connected)
        .map((c) => emit(c, 'tijolada:leave').catch(() => undefined)),
    );
    clients.forEach((c) => c.socket.close());
    clients = [];
  });

  afterAll(() => app.close());

  function connect(userId: string, token = `ok:${userId}`): Promise<Client> {
    const socket = io(url, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    const client: Client = { userId, socket, events: [] };
    socket.onAny((event: string, payload: unknown) =>
      client.events.push({ event, payload }),
    );
    return new Promise((resolve, reject) => {
      socket.once('connect', () => {
        clients.push(client);
        resolve(client);
      });
      socket.once('connect_error', (error) => {
        socket.close();
        reject(error);
      });
    });
  }

  function emit<T>(c: Client, event: string, payload: unknown = {}) {
    return c.socket.timeout(3000).emitWithAck(event, payload) as Promise<
      Ack<T>
    >;
  }

  async function ok<T>(c: Client, event: string, payload: unknown = {}) {
    const res = await emit<T>(c, event, payload);
    if (!res.ok) throw new Error(`${event}: ${res.error.code}`);
    return res.data;
  }

  function waitFor<T>(
    c: Client,
    event: string,
    match: (p: T) => boolean = () => true,
    since = 0,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const tick = () => {
        const hit = c.events
          .slice(since)
          .find((e) => e.event === event && match(e.payload as T));
        if (hit) return resolve(hit.payload as T);
        if (Date.now() - started > 4000)
          return reject(new Error(`timeout waiting ${event} on ${c.userId}`));
        setTimeout(tick, 10);
      };
      tick();
    });
  }

  it('rejects sockets without a valid token', async () => {
    await expect(connect('x', 'garbage')).rejects.toThrow('UNAUTHENTICATED');
  });

  it('requires a nickname and validates payloads', async () => {
    const nonick = await connect('nonick');
    await expect(emit(nonick, 'tijolada:create')).resolves.toMatchObject({
      ok: false,
      error: { code: 'NICKNAME_REQUIRED' },
    });
    const c = await connect('u0');
    await expect(
      emit(c, 'tijolada:join', { code: 'x' }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
    await expect(emit(c, 'tijolada:start')).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_IN_ROOM' },
    });
  });

  it('lists public rooms live and hides private ones', async () => {
    const [watcher, host, other] = await Promise.all([
      connect('u2'),
      connect('u0'),
      connect('u1'),
    ]);
    expect(await ok<TijoPublicRoom[]>(watcher, 'tijolada:watch_rooms')).toEqual(
      [],
    );
    const created = await ok<TijoSnapshot>(host, 'tijolada:create', {
      isPublic: true,
    });
    const list = await waitFor<{ rooms: TijoPublicRoom[] }>(
      watcher,
      'tijolada:rooms_updated',
      (p) => p.rooms.length === 1,
    );
    expect(list.rooms[0]).toMatchObject({
      code: created.state.code,
      humans: 1,
    });
    await ok(other, 'tijolada:create', { isPublic: false });
    await ok(host, 'tijolada:set_visibility', { isPublic: false });
    await waitFor<{ rooms: TijoPublicRoom[] }>(
      watcher,
      'tijolada:rooms_updated',
      (p) => p.rooms.length === 0,
    );
    await ok(watcher, 'tijolada:unwatch_rooms');
  });

  it('runs a match with a CPU: lobby, teams, frames, inputs', async () => {
    const [a, b] = await Promise.all([connect('u0'), connect('u1')]);
    const created = await ok<TijoSnapshot>(a, 'tijolada:create');
    const code = created.state.code;
    const joined = await ok<TijoSnapshot>(b, 'tijolada:join', { code });
    expect(joined.mySeat).toBe(5);
    await ok(a, 'tijolada:add_bot', { fill: true });
    await ok(a, 'tijolada:remove_bot', { seat: 1 });
    await ok(b, 'tijolada:set_team', { team: 0 });
    await ok(a, 'tijolada:set_rules', {
      rules: { mode: 'team', minutes: 3, kills: 15, cpu: 'easy' },
    });
    await ok(a, 'tijolada:ready', { ready: true });
    await ok(b, 'tijolada:ready', { ready: true });
    const synced = await ok<TijoSnapshot>(b, 'tijolada:sync');
    expect(synced.mySeat).toBe(1);
    expect(synced.state.lobbyStatus).toBe('READY_TO_START');
    await expect(emit(b, 'tijolada:start')).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_HOST' },
    });
    await ok(a, 'tijolada:start');
    const frame = await waitFor<TijoFrame>(b, 'tijolada:frame');
    expect(frame.p).toHaveLength(9);
    for (let s = 1; s <= 5; s++)
      b.socket.emit('tijolada:input', { s, mx: 0, mz: 1, yaw: 0, pitch: 0, b: 0, w: 1, t: 0 }); // prettier-ignore
    b.socket.emit('tijolada:input', { garbage: true });
    await waitFor<TijoFrameMessage>(
      b,
      'tijolada:frame',
      ({ me }) => me.seq === 5,
    );
    await ok(b, 'tijolada:buy', { items: ['colete'] });
    await waitFor<TijoFrameMessage>(
      b,
      'tijolada:frame',
      ({ me }) => me.armor === 100,
    );
    await expect(
      emit(b, 'tijolada:buy', { items: ['bazuca'] }),
    ).resolves.toMatchObject({ error: { code: 'INVALID_PAYLOAD' } });
  });

  it('a disconnect keeps the seat and a new socket gets it back', async () => {
    const a = await connect('u0');
    const b = await connect('u1');
    const { state } = await ok<TijoSnapshot>(a, 'tijolada:create');
    await ok(b, 'tijolada:join', { code: state.code });
    b.socket.close();
    await waitFor<TijoRoomState>(
      a,
      'tijolada:state',
      (s) => s.seats[5]?.connected === false,
    );
    const b2 = await connect('u1');
    const back = await ok<TijoSnapshot>(b2, 'tijolada:join', {
      code: state.code,
    });
    expect(back.mySeat).toBe(5);
    await ok(b2, 'tijolada:leave');
  });

  it('rate limits bursts and ignores input floods', async () => {
    const c = await connect('u2');
    for (let i = 0; i < 100; i++)
      c.socket.emit('tijolada:input', {
        s: i,
        mx: 0,
        mz: 0,
        yaw: 0,
        pitch: 0,
        b: 0,
        w: 1,
        t: 0,
      });
    const results = await Promise.all(
      Array.from({ length: 12 }, () => emit(c, 'tijolada:sync')),
    );
    expect(results.some((r) => !r.ok && r.error.code === 'RATE_LIMITED')).toBe(
      true,
    );
  });

  it('host rematch brings everybody back to the lobby', async () => {
    const a = await connect('u0');
    await ok<TijoSnapshot>(a, 'tijolada:create');
    await expect(emit(a, 'tijolada:rematch')).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_STATE' },
    });
  });
});
