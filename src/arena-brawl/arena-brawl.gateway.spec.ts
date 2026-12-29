import type { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { ArenaService } from '../arena/arena.service';
import type {
  Ack,
  BrawlJoined,
  BrawlMatchStart,
  BrawlRoomState,
  BrawlSnapshot,
} from '../contracts';
import { JwtVerifier } from '../core/auth/jwt-verifier';
import { DomainError } from '../core/domain-error';
import { cryptoRandomInt, RANDOM_INT } from '../core/random';
import { DRAW_TIMER, realDrawTimer } from '../game/draw-timer';
import { ProfilesService } from '../profiles/profiles.service';
import { ArenaBrawlGateway } from './arena-brawl.gateway';
import {
  ARENA_BRAWL_PUBLISHER,
  SocketArenaBrawlPublisher,
} from './arena-brawl.publisher';
import { ARENA_BRAWL_CONFIG, ArenaBrawlService } from './arena-brawl.service';

/**
 * A real Nest app with the real gateway and real Socket.IO clients. Auth and profiles are stubbed
 * so it runs without a database.
 */
describe('ArenaBrawlGateway (Socket.IO integration)', () => {
  let app: INestApplication;
  let service: ArenaBrawlService;
  let url: string;
  let sockets: Socket[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ArenaBrawlGateway,
        ArenaBrawlService,
        SocketArenaBrawlPublisher,
        {
          provide: ARENA_BRAWL_PUBLISHER,
          useExisting: SocketArenaBrawlPublisher,
        },
        {
          provide: ARENA_BRAWL_CONFIG,
          useValue: { reconnectGraceMs: 1_000, fillMs: 200, maxRooms: 50 },
        },
        { provide: RANDOM_INT, useValue: cryptoRandomInt },
        { provide: DRAW_TIMER, useValue: realDrawTimer },
        {
          provide: ArenaService,
          useValue: { settleSafe: jest.fn().mockResolvedValue(null) },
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
            ensure: (u: { id: string }) =>
              Promise.resolve({
                nickname: u.id === 'nonick' ? null : `Nome ${u.id}`,
                character: null,
              }),
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0, '127.0.0.1');
    service = app.get(ArenaBrawlService);
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    url = `http://127.0.0.1:${port}/arena`;
  });

  afterEach(() => {
    sockets.forEach((s) => s.close());
    sockets = [];
    service.onModuleDestroy();
  });
  afterAll(() => app.close());

  function open(token: string): Socket {
    const socket = io(url, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(socket);
    return socket;
  }
  async function connect(id: string): Promise<Socket> {
    const socket = open(`ok:${id}`);
    await next(socket, 'connect');
    return socket;
  }
  function next<T>(
    socket: Socket,
    event: string,
    match: (p: T) => boolean = () => true,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`sem ${event}`)), 4_000);
      const on = (p: T) => {
        if (!match(p)) return;
        clearTimeout(timer);
        socket.off(event, on);
        resolve(p);
      };
      socket.on(event, on);
    });
  }
  const send = <T>(s: Socket, event: string, body?: unknown) =>
    s.timeout(3_000).emitWithAck(event, body) as Promise<Ack<T>>;
  async function ok<T = null>(s: Socket, event: string, body: unknown = {}) {
    const res = await send<T>(s, event, body);
    if (!res.ok) throw new Error(`${event}: ${res.error.code}`);
    return res.data;
  }
  const room = {
    mode: 'knockout',
    teamSize: 2,
    visibility: 'private',
    mapId: 'canion',
    heroId: 'blaster',
    playerName: 'Impostor',
  };

  it('refuses a bad token and asks for a nickname', async () => {
    const error = await next<Error>(open('bad'), 'connect_error');
    expect(error.message).toBe('UNAUTHENTICATED');
    const res = await send(await connect('nonick'), 'arena:create_room', room);
    expect(res).toMatchObject({ error: { code: 'NICKNAME_REQUIRED' } });
  });

  it('plays from the invite to the first steps, authoritative over the position', async () => {
    const a = await connect('a');
    const b = await connect('b');
    const mine = await ok<BrawlJoined>(a, 'arena:create_room', room);
    // O nome vem do perfil, nunca do que o cliente manda.
    expect(mine.room.slots[0].player!.name).toBe('Nome a');
    const seen = next<BrawlRoomState>(a, 'arena:room_state', (s) =>
      s.slots.some((x) => x.player?.userId === 'b'),
    );
    await ok(b, 'arena:join_room', {
      roomCode: mine.room.code.toLowerCase(),
      heroId: 'bard',
    });
    await seen;
    await ok(b, 'arena:switch_team', { team: 0 });
    await ok(b, 'arena:switch_team', { team: 1 });
    await ok(b, 'arena:select_hero', { heroId: 'spark' });
    await ok(a, 'arena:toggle_bot', { slotIndex: 1, enabled: true });
    await ok(a, 'arena:update_settings', { mapId: 'trincheira' });
    const started = next<BrawlMatchStart>(a, 'arena:match_start');
    await ok(a, 'arena:start_match');
    const start = await started;
    expect(start).toMatchObject({ mySlot: 0, mapData: { id: 'trincheira' } });
    expect(Object.keys(start.heroesConfig)).toHaveLength(4);
    await next<BrawlSnapshot>(
      a,
      'arena:snapshot',
      (s) => s.phase === 'playing',
    );

    const from = start.initialSnapshot.players[0];
    let seq = 0;
    const timer = setInterval(
      () =>
        a.emit('arena:input', {
          seq: ++seq,
          moveX: 0,
          moveZ: -50,
          aimX: 0,
          aimZ: 0,
          fire: false,
          super: false,
          autoAim: false,
          x: 0,
          z: 0,
        }),
      50,
    );
    a.emit('arena:input', { seq: 'x' });
    const moved = await next<BrawlSnapshot>(
      a,
      'arena:snapshot',
      (s) => s.lastProcessedSeq >= 8,
    );
    clearInterval(timer);
    const p = moved.players.find((x) => x.slot === 0)!;
    expect(p.z).toBeLessThan(from.z - 0.5);
    expect(p.z).toBeGreaterThan(from.z - 3);
    await ok(b, 'arena:leave_room');
    expect(await send(a, 'arena:request_rematch', {})).toMatchObject({
      error: { code: 'INVALID_STATE' },
    });
  }, 15_000);

  it('fills a public match with CPU and gives the seat back on reconnect', async () => {
    const a = await connect('a');
    const started = next<BrawlMatchStart>(a, 'arena:match_start');
    await ok(a, 'arena:join_room', {
      mode: 'brawl_ball',
      teamSize: 3,
      heroId: 'titan',
    });
    expect((await started).initialSnapshot.players).toHaveLength(6);
    a.close();
    const again = open('ok:a');
    const [state, start] = await Promise.all([
      next<BrawlRoomState>(again, 'arena:room_state'),
      next<BrawlMatchStart>(again, 'arena:match_start'),
    ]);
    expect(state.slots[start.mySlot].player).toMatchObject({
      userId: 'a',
      connected: true,
    });
    await next(again, 'arena:snapshot');
  });

  it('answers failures in the ack and in arena:error, and limits bursts', async () => {
    const a = await connect('a');
    const pushed = next(a, 'arena:error');
    const res = await send(a, 'arena:join_room', { heroId: 'nope' });
    expect(res).toMatchObject({ error: { code: 'INVALID_PAYLOAD' } });
    await expect(pushed).resolves.toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await send(a, 'arena:leave_room')).toMatchObject({
      error: { code: 'NOT_IN_ROOM' },
    });
    const all = await Promise.all(
      Array.from({ length: 12 }, () => send(a, 'arena:start_match', {})),
    );
    expect(all.some((r) => !r.ok && r.error.code === 'RATE_LIMITED')).toBe(
      true,
    );
  });

  it('hides unexpected failures', async () => {
    const a = await connect('a');
    jest.spyOn(service, 'leave').mockImplementationOnce(() => {
      throw new Error('segredo');
    });
    expect(await send(a, 'arena:leave_room', {})).toEqual({
      ok: false,
      error: { code: 'INTERNAL', message: 'Erro interno' },
    });
  });
});
