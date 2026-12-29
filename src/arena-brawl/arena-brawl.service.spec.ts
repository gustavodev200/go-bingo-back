import type { ArenaService } from '../arena/arena.service';
import type { MatchInput } from '../arena/arena.service';
import {
  BRAWL_TICK_MS,
  BrawlServerEvents,
  type BrawlCreatePayload,
  type BrawlRoomState,
  type BrawlServerEventPayloads,
  type BrawlSnapshot,
} from '../contracts';
import type { DrawTimer } from '../game/draw-timer';
import type { ArenaBrawlPublisher } from './arena-brawl.publisher';
import {
  ArenaBrawlService,
  REMATCH_WINDOW_MS,
  type BrawlUser,
} from './arena-brawl.service';
import type { ArenaEngine } from './arena-engine';

type EventName = keyof BrawlServerEventPayloads;

class FakePublisher implements ArenaBrawlPublisher {
  sent: { to: string; event: string; payload: unknown }[] = [];
  removed: string[] = [];
  toRoom(code: string, event: EventName, payload: unknown) {
    this.sent.push({ to: code, event, payload });
  }
  toUser(userId: string, event: EventName, payload: unknown) {
    this.sent.push({ to: userId, event, payload });
  }
  snapshot(userId: string, payload: BrawlSnapshot) {
    this.sent.push({ to: userId, event: BrawlServerEvents.SNAPSHOT, payload });
  }
  removeFromRoom(userId: string, code: string) {
    this.removed.push(`${userId}@${code}`);
  }
  to(userId: string, event: string) {
    return this.sent.filter((s) => s.to === userId && s.event === event);
  }
  last<E extends EventName>(event: E): BrawlServerEventPayloads[E] {
    return this.sent.filter((s) => s.event === event).pop()
      ?.payload as BrawlServerEventPayloads[E];
  }
}

class FakeTimer implements DrawTimer {
  pending: { fn: () => void; ms: number; id: number }[] = [];
  private nextId = 1;
  set(fn: () => void, ms: number) {
    this.pending.push({ fn, ms, id: this.nextId });
    return this.nextId++;
  }
  clear(handle: unknown) {
    this.pending = this.pending.filter((p) => p.id !== handle);
  }
  fire(ms: number) {
    const due = this.pending.filter((p) => p.ms === ms);
    this.pending = this.pending.filter((p) => p.ms !== ms);
    due.forEach((p) => p.fn());
    return due.length;
  }
}

const GRACE = 15_000;
const FILL = 14_000;
const user = (id: string): BrawlUser => ({
  userId: id,
  nickname: id.toUpperCase(),
  character: null,
});

describe('ArenaBrawlService', () => {
  let pub: FakePublisher;
  let timer: FakeTimer;
  let service: ArenaBrawlService;
  let settle: jest.Mock<Promise<null>, [MatchInput]>;
  let now: number;

  beforeEach(() => {
    pub = new FakePublisher();
    timer = new FakeTimer();
    now = 1_000_000;
    let n = 0;
    settle = jest.fn<Promise<null>, [MatchInput]>().mockResolvedValue(null);
    service = new ArenaBrawlService(
      pub,
      { reconnectGraceMs: GRACE, fillMs: FILL, maxRooms: 3, now: () => now },
      (min, max) => min + (n++ % (max - min)),
      timer,
      { settleSafe: settle } as unknown as ArenaService,
    );
  });

  const create = (id: string, over: Partial<BrawlCreatePayload> = {}) =>
    service.create(
      user(id),
      {
        mode: 'knockout',
        teamSize: 2,
        visibility: 'private',
        heroId: 'titan',
        ...over,
      },
      `s-${id}`,
    ).room;
  const join = (id: string, roomCode: string) =>
    service.join(user(id), { roomCode, heroId: 'bard' }, `s-${id}`);
  const queue = (id: string, teamSize: 1 | 2 | 3 = 2) =>
    service.join(
      user(id),
      {
        mode: teamSize === 1 ? 'solo_showdown' : 'knockout',
        teamSize,
        heroId: 'spark',
      },
      `s-${id}`,
    );
  const state = (): BrawlRoomState => pub.last(BrawlServerEvents.ROOM_STATE);
  const names = () => state().slots.map((s) => s.player?.name ?? null);
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as { code: string }).code;
    }
    return 'ok';
  };
  const engineOf = (roomCode: string) =>
    (
      service as unknown as { rooms: Map<string, { engine: ArenaEngine }> }
    ).rooms.get(roomCode)!.engine;
  const tick = () => {
    now += BRAWL_TICK_MS;
    timer.fire(BRAWL_TICK_MS);
  };
  /** Termina a partida com o placar pedido (o motor tem os próprios testes). */
  const end = (
    roomCode: string,
    winner: number | null,
    placements: [number, number][],
    lasted = 60_000,
  ) => {
    now += lasted;
    engineOf(roomCode).result = {
      winner,
      score: [2, 0],
      placements: new Map(placements),
    };
    timer.fire(BRAWL_TICK_MS);
  };
  const TEAM_A: [number, number][] = [
    [0, 1],
    [1, 1],
    [2, 2],
    [3, 2],
  ];

  describe('private room', () => {
    it('has a five-character code and only the host configures it', () => {
      const room = create('a');
      expect(room.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
      expect(room).toMatchObject({ hostId: 'a', canStart: false });
      expect(room.slots.map((s) => s.team)).toEqual([0, 0, 1, 1]);
      expect(join('b', room.code).mySlot).toBe(2);
      expect(code(() => service.start('b'))).toBe('NOT_HOST');
      expect(code(() => service.toggleBot('b', 1, true))).toBe('NOT_HOST');
      expect(code(() => service.updateSettings('b', {}))).toBe('NOT_HOST');
      expect(state().canStart).toBe(true);
    });

    it('toggles the CPU slot by slot; a person takes the seat of one when full', () => {
      const room = create('a');
      service.toggleBot('a', 1, true);
      service.toggleBot('a', 1, true);
      service.toggleBot('a', 2, true);
      service.toggleBot('a', 3, true);
      expect(state().slots.filter((s) => s.player?.isBot)).toHaveLength(3);
      service.toggleBot('a', 1, false);
      expect(names()[1]).toBeNull();
      service.toggleBot('a', 1, true);
      expect(join('b', room.code).mySlot).toBe(1);
      expect(code(() => service.toggleBot('a', 1, false))).toBe(
        'INVALID_STATE',
      );
      expect(code(() => service.toggleBot('a', 5, true))).toBe(
        'INVALID_PAYLOAD',
      );
    });

    it('moves people between teams, swapping with a CPU when that side is full', () => {
      const room = create('a');
      join('b', room.code);
      service.switchTeam('b', 0);
      expect(names()).toEqual(['A', 'B', null, null]);
      service.switchTeam('a', 1, 1);
      expect(names()).toEqual(['A', null, 'B', null]);
      service.switchTeam('b', 1);
      expect(code(() => service.switchTeam('b', 1, 0))).toBe('NOT_HOST');
      expect(code(() => service.switchTeam('a', 0, 3))).toBe('INVALID_STATE');
      service.toggleBot('a', 3, true);
      service.switchTeam('a', 1);
      expect(names()[3]).toBe('A');
      join('c', room.code);
      expect(names()[1]).toBe('C');
      expect(code(() => service.switchTeam('c', 1))).toBe('ROOM_FULL');
    });

    it('changes mode, size and map, keeping the people', () => {
      const room = create('a');
      join('b', room.code);
      service.toggleBot('a', 1, true);
      service.updateSettings('a', { mode: 'solo_showdown', maxPlayers: 2 });
      expect(state()).toMatchObject({ mode: 'solo_showdown', teamSize: 1 });
      expect(names()).toEqual(['A', 'B']);
      expect(code(() => service.switchTeam('a', 1))).toBe('INVALID_STATE');
      service.updateSettings('a', { mapId: 'ruinas', maxPlayers: 6 });
      expect(state().slots).toHaveLength(6);
      service.updateSettings('a', { mode: 'brawl_ball' });
      expect(state()).toMatchObject({ mode: 'brawl_ball', teamSize: 2 });
      expect(code(() => service.updateSettings('a', { mapId: 'ruinas' }))).toBe(
        'INVALID_PAYLOAD',
      );
      expect(code(() => service.updateSettings('a', { teamSize: 1 }))).toBe(
        'INVALID_PAYLOAD',
      );
      join('c', room.code);
      expect(
        code(() =>
          service.updateSettings('a', { mode: 'solo_showdown', maxPlayers: 2 }),
        ),
      ).toBe('INVALID_STATE');
    });

    it('needs somebody on each side to start', () => {
      create('a');
      expect(code(() => service.start('a'))).toBe('NOT_ENOUGH_PLAYERS');
      service.toggleBot('a', 1, true);
      expect(code(() => service.start('a'))).toBe('NOT_ENOUGH_PLAYERS');
      service.toggleBot('a', 2, true);
      service.start('a');
      expect(state().phase).toBe('playing');
      service.leave('a');
      create('a', { mode: 'solo_showdown', teamSize: 1 });
      expect(code(() => service.start('a'))).toBe('NOT_ENOUGH_PLAYERS');
    });

    it('lets four friends play solo without any CPU, off the ranking', () => {
      const room = create('a', { mode: 'solo_showdown', teamSize: 1 });
      expect(room.slots).toHaveLength(4);
      for (const id of ['b', 'c', 'd']) join(id, room.code);
      expect(code(() => join('e', room.code))).toBe('ROOM_FULL');
      service.start('a');
      expect(pub.to('d', BrawlServerEvents.MATCH_START)).toHaveLength(1);
      expect(code(() => join('e', room.code))).toBe('GAME_IN_PROGRESS');
      end(room.code, 3, [
        [3, 1],
        [0, 2],
        [1, 3],
        [2, 4],
      ]);
      const over = pub.last(BrawlServerEvents.MATCH_END);
      expect(over).toMatchObject({ winner: 3, rankedEligible: false });
      expect(over.placements.map((p) => p.name)).toEqual(['D', 'A', 'B', 'C']);
      expect(over.stats).toHaveLength(4);
      expect(settle).not.toHaveBeenCalled();
    });

    it('goes back to the lobby when the host, or everybody, asks for a rematch', () => {
      const room = create('a');
      join('b', room.code);
      service.start('a');
      expect(code(() => service.requestRematch('a'))).toBe('INVALID_STATE');
      end(room.code, 0, [
        [0, 1],
        [2, 2],
      ]);
      service.requestRematch('b');
      expect(state()).toMatchObject({ phase: 'match_end' });
      expect(state().slots[2].player!.wantsRematch).toBe(true);
      service.requestRematch('a');
      expect(state().phase).toBe('lobby');
      expect(names()).toEqual(['A', null, 'B', null]);
      service.start('a');
      expect(state().phase).toBe('playing');
    });
  });

  describe('public queue', () => {
    it('groups people by mode and size and starts at once when full', () => {
      const first = queue('a').room;
      expect(first).toMatchObject({
        visibility: 'public',
        autoStartAt: now + FILL,
        canStart: false,
      });
      expect(queue('x', 3).room.code).not.toBe(first.code);
      expect(queue('b').room.code).toBe(first.code);
      expect(code(() => service.start('a'))).toBe('INVALID_STATE');
      queue('c');
      const last = queue('d');
      expect(last.room.phase).toBe('playing');
      expect(last.room.slots.some((s) => s.player?.isBot)).toBe(false);
      expect(queue('e').room.code).not.toBe(first.code);
      expect(timer.pending.filter((p) => p.ms === FILL)).toHaveLength(2);
    });

    it('fills with named CPUs when the wait ends', () => {
      // Sorteio viciado: sem olhar quem já sentou, os três teriam o mesmo nome.
      Object.assign(service, { random: (min: number) => min });
      queue('a');
      timer.fire(FILL);
      const s = state();
      expect(s.phase).toBe('playing');
      const bots = s.slots.filter((x) => x.player?.isBot);
      expect(bots).toHaveLength(3);
      expect(new Set(bots.map((b) => b.player!.name)).size).toBe(3);
    });

    it('settles humans on opposite sides against each other, even with CPU', () => {
      const room = queue('a').room;
      queue('b');
      timer.fire(FILL);
      end(room.code, 1, [
        [0, 2],
        [1, 2],
        [2, 1],
        [3, 1],
      ]);
      expect(pub.last(BrawlServerEvents.MATCH_END).rankedEligible).toBe(true);
      expect(settle).toHaveBeenCalledTimes(1);
      expect(settle.mock.calls[0][0]).toMatchObject({
        game: 'ARENA_BRAWL',
        cpuPlayers: 0,
        durationMs: 60_000,
        participants: [
          { userId: 'a', placement: 2, abandoned: false },
          { userId: 'b', placement: 1, abandoned: false },
        ],
      });
    });

    it('ranks solo humans among themselves when a CPU wins', () => {
      const room = queue('a', 1).room;
      queue('b', 1);
      timer.fire(FILL);
      end(room.code, 2, [
        [2, 1],
        [1, 2],
        [3, 3],
        [0, 4],
      ]);
      expect(settle.mock.calls[0][0].participants).toMatchObject([
        { userId: 'a', placement: 2 },
        { userId: 'b', placement: 1 },
      ]);
    });

    it('treats a match without human rivals as a CPU match, and pays nothing for a draw', () => {
      const room = queue('a').room;
      timer.fire(FILL);
      end(room.code, 0, TEAM_A);
      expect(settle.mock.calls[0][0]).toMatchObject({
        cpuPlayers: 3,
        participants: [{ userId: 'a', placement: 1 }],
      });
      service.leave('a');
      const other = queue('a').room;
      queue('b');
      timer.fire(FILL);
      end(other.code, null, [
        [0, 1],
        [1, 1],
        [2, 1],
        [3, 1],
      ]);
      expect(settle).toHaveBeenCalledTimes(1);
    });

    it('requeues only those who accept the rematch', () => {
      const room = queue('a').room;
      queue('b');
      timer.fire(FILL);
      end(room.code, 0, TEAM_A);
      service.requestRematch('a');
      expect(state().phase).toBe('match_end');
      timer.fire(REMATCH_WINDOW_MS);
      expect(state()).toMatchObject({
        phase: 'lobby',
        autoStartAt: now + FILL,
      });
      expect(names().filter(Boolean)).toEqual(['A']);
      expect(pub.to('b', BrawlServerEvents.REMOVED)[0].payload).toEqual({
        code: room.code,
        reason: 'no_rematch',
      });
      expect(service.roomOf('b')).toBeUndefined();
    });

    it('keeps the results open when whoever asked for the rematch leaves', () => {
      const room = queue('a').room;
      queue('b');
      timer.fire(FILL);
      end(room.code, 0, TEAM_A);
      service.requestRematch('a');
      service.leave('a');
      timer.fire(REMATCH_WINDOW_MS);
      expect(state()).toMatchObject({ phase: 'match_end', hostId: 'b' });
      service.requestRematch('b');
      expect(state().phase).toBe('lobby');
    });
  });

  describe('connection', () => {
    const playing = () => {
      const room = queue('a').room;
      queue('b');
      timer.fire(FILL);
      return room.code;
    };

    it('lets the CPU play for whoever drops and gives the seat back in time', () => {
      const room = playing();
      service.disconnect('a', 's-a');
      expect(engineOf(room).player(0)!.bot).toBe(true);
      expect(state().slots[0].player).toMatchObject({
        connected: false,
        reconnectDeadline: now + GRACE,
        isBot: false,
      });
      expect(state().hostId).toBe('b');
      pub.sent = [];
      tick();
      expect(pub.to('a', BrawlServerEvents.SNAPSHOT)).toHaveLength(0);
      expect(pub.to('b', BrawlServerEvents.SNAPSHOT)).toHaveLength(1);
      const back = service.resume('a', 's-a2')!;
      expect(back).toMatchObject({ mySlot: 0, matchEnd: null });
      expect(back.matchStart!.initialSnapshot.players).not.toHaveLength(0);
      expect(engineOf(room).player(0)!.bot).toBe(false);
      expect(timer.fire(GRACE)).toBe(0);
    });

    it('hands the seat to the CPU for good after the grace period, as an abandon', () => {
      const room = playing();
      service.disconnect('a', 's-a');
      timer.fire(GRACE);
      expect(service.resume('a', 's-a2')).toBeNull();
      expect(state().slots[0].player!.isBot).toBe(true);
      expect(pub.removed).toEqual([`a@${room}`]);
      end(room, 0, TEAM_A);
      expect(settle.mock.calls[0][0].participants).toMatchObject([
        { userId: 'a', abandoned: true },
        { userId: 'b', abandoned: false },
      ]);
    });

    it('only counts the last tab, and joining the same room again is a reconnect', () => {
      const room = create('a').code;
      join('a', room);
      service.join(user('a'), { roomCode: room, heroId: 'bard' }, 's-a2');
      service.disconnect('a', 's-a');
      expect(state().slots[0].player!.connected).toBe(true);
      expect(code(() => create('a'))).toBe('INVALID_STATE');
      expect(code(() => queue('a'))).toBe('INVALID_STATE');
    });

    it('leaves nothing behind when the last person goes', () => {
      playing();
      service.leave('a');
      service.disconnect('b', 's-b');
      timer.fire(GRACE);
      expect(service.roomCount).toBe(0);
      expect(timer.pending).toEqual([]);
      queue('a');
      service.leave('a');
      expect(timer.pending).toEqual([]);
      queue('a');
      service.onModuleDestroy();
      expect(timer.pending).toEqual([]);
    });

    it('sends the snapshot before the events and catches up after a stall', () => {
      const room = playing();
      pub.sent = [];
      now += BRAWL_TICK_MS * 4;
      timer.fire(BRAWL_TICK_MS);
      const snaps = pub.to('a', BrawlServerEvents.SNAPSHOT);
      expect(snaps).toHaveLength(1);
      expect((snaps[0].payload as BrawlSnapshot).tick).toBe(4);
      const p = engineOf(room).player(0)!;
      for (let i = 0; i < 80; i++) tick();
      pub.sent = [];
      service.input('a', {
        seq: 1,
        moveX: 0,
        moveZ: 0,
        aimX: 1,
        aimZ: 0,
        fire: true,
        super: false,
        autoAim: false,
      });
      tick();
      expect(p.ammo).toBeLessThan(2.1);
      expect(pub.sent.filter((s) => s.to === 'a').map((s) => s.event)[0]).toBe(
        BrawlServerEvents.SNAPSHOT,
      );
      expect(pub.to('a', BrawlServerEvents.EVENT)).not.toHaveLength(0);
    });
  });

  it('refuses bad formats, foreign maps, unknown rooms and too many rooms', () => {
    expect(code(() => create('a', { teamSize: 1 }))).toBe('INVALID_PAYLOAD');
    expect(code(() => create('a', { mapId: 'beco' }))).toBe('INVALID_PAYLOAD');
    expect(code(() => join('a', 'ZZZZZ'))).toBe('NOT_FOUND');
    expect(code(() => service.leave('a'))).toBe('NOT_IN_ROOM');
    service.disconnect('a', 'nope');
    service.input('a', {} as never);
    ['a', 'b', 'c'].forEach((id) => create(id));
    expect(code(() => create('d'))).toBe('INVALID_STATE');
  });

  it('changes hero only in the lobby', () => {
    create('a');
    service.selectHero('a', 'spark');
    expect(state().slots[0].player!.heroId).toBe('spark');
    service.toggleBot('a', 2, true);
    service.start('a');
    expect(code(() => service.selectHero('a', 'bard'))).toBe('INVALID_STATE');
  });
});
