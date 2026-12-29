import type { ArenaService } from '../arena/arena.service';
import {
  DEFAULT_TIJO_RULES,
  TIJO_TICK_MS,
  type TijoFrameMessage,
  type TijoInput,
  type TijoMe,
  type TijoPublicRoom,
  type TijoRoomState,
  type TijoServerEventName,
  type TijoServerEventPayloads,
} from '../contracts';
import type { DrawTimer } from '../game/draw-timer';
import type { TijoladaPublisher } from './tijolada-publisher';
import {
  TijoladaRoomsService,
  type TijoladaConfig,
  type TijoPlayer,
} from './tijolada-rooms.service';
import type { TijoMatch } from './engine/match';

interface Sent {
  to: string;
  event: TijoServerEventName;
  payload: unknown;
}

class FakePublisher implements TijoladaPublisher {
  sent: Sent[] = [];
  mine: { userId: string; me: TijoMe }[] = [];
  removed: string[] = [];
  publicList: () => TijoPublicRoom[] = () => [];
  toRoom(code: string, event: TijoServerEventName, payload: unknown) {
    this.sent.push({ to: `room:${code}`, event, payload });
  }
  frame(userId: string, { me }: TijoFrameMessage) {
    this.mine.push({ userId, me });
  }
  removeFromRoom(userId: string, code: string) {
    this.removed.push(`${userId}@${code}`);
  }
  publicRoomsChanged(list: () => TijoPublicRoom[]) {
    this.publicList = list;
  }
  last<E extends TijoServerEventName>(event: E): TijoServerEventPayloads[E] {
    const found = this.sent.filter((s) => s.event === event);
    return found[found.length - 1]?.payload as TijoServerEventPayloads[E];
  }
  count(event: TijoServerEventName) {
    return this.sent.filter((s) => s.event === event).length;
  }
}

class FakeTimer implements DrawTimer {
  pending: { fn: () => void; ms: number; id: number }[] = [];
  private nextId = 1;
  set(fn: () => void, ms: number) {
    const id = this.nextId++;
    this.pending.push({ fn, ms, id });
    return id;
  }
  clear(handle: unknown) {
    this.pending = this.pending.filter((p) => p.id !== handle);
  }
  fire(ms: number) {
    const due = this.pending.filter((p) => p.ms === ms);
    this.pending = this.pending.filter((p) => p.ms !== ms);
    due.forEach((p) => p.fn());
  }
  scheduled(ms: number) {
    return this.pending.filter((p) => p.ms === ms).length;
  }
}

const GRACE = 30_000;
const NOW = 1_000_000;

const player = (id: string): TijoPlayer => ({
  userId: id,
  nickname: id.toUpperCase(),
  character: 'afla10',
});

describe('TijoladaRoomsService', () => {
  let publisher: FakePublisher;
  let timer: FakeTimer;
  let service: TijoladaRoomsService;
  let arena: { settleSafe: jest.Mock };
  let seq = 0;
  let clock = NOW;

  beforeEach(() => {
    publisher = new FakePublisher();
    timer = new FakeTimer();
    seq = 0;
    clock = NOW;
    const config: TijoladaConfig = {
      reconnectGraceMs: GRACE,
      maxRooms: 3,
      now: () => clock,
    };
    const random = (min: number, max: number) =>
      min + (seq++ % Math.max(1, max - min));
    arena = { settleSafe: jest.fn().mockResolvedValue(null) };
    service = new TijoladaRoomsService(
      publisher,
      config,
      random,
      timer,
      arena as unknown as ArenaService,
    );
  });

  afterEach(() => service.onModuleDestroy());

  const state = (): TijoRoomState => publisher.last('tijolada:state');
  const input = (s: number): TijoInput => ({ s, mx: 0, mz: 1, yaw: 0, pitch: 0, b: 0, w: 1, t: 0 }); // prettier-ignore
  const matchOf = (code: string) =>
    (
      service as unknown as {
        rooms: Map<string, { match: TijoMatch | null }>;
      }
    ).rooms.get(code)!.match!;

  /** Sala com `n` humanos (a, b, ...) todos prontos; entram alternando os times. */
  function roomWith(n: number, ready = true): string {
    const ids = 'abcdefgh'.slice(0, n).split('');
    const code = service.create(player(ids[0]), `s-${ids[0]}`).state.code;
    for (const id of ids.slice(1)) service.join(code, player(id), `s-${id}`);
    if (ready) for (const id of ids) service.setReady(id, true);
    return code;
  }

  /** Encerra a partida com o placar que o teste quiser. */
  function finish(code: string, winner: number, kills: Record<number, number>) {
    const match = matchOf(code) as unknown as {
      result: unknown;
      players: Map<number, { kills: number }>;
    };
    for (const [seat, n] of Object.entries(kills))
      match.players.get(Number(seat))!.kills = n;
    match.result = { winner, walkover: false };
    timer.fire(TIJO_TICK_MS);
  }
  const settled = () =>
    (
      arena.settleSafe.mock.calls as [
        { participants: unknown[]; cpuPlayers: number },
      ][]
    )[0][0];

  it('mantém 30 ticks por segundo mesmo com o timer atrasando', () => {
    const code = roomWith(2);
    service.start('a');
    const match = matchOf(code);
    const from = match.frame().tick;
    // Cada timer dispara 9 ms depois da hora; no meio, um engasgo de 100 ms.
    for (let i = 0; clock < NOW + 3000; i++) {
      const [next] = timer.pending;
      clock += next.ms + (i === 20 ? 100 : 9);
      timer.fire(next.ms);
    }
    expect(match.frame().tick - from).toBeGreaterThanOrEqual(89);
    expect(match.frame().tick - from).toBeLessThanOrEqual(92);
  });

  it('cria sala pública e equilibra os times', () => {
    const code = roomWith(3, false);
    expect(state()).toMatchObject({
      phase: 'LOBBY',
      rules: DEFAULT_TIJO_RULES,
    });
    expect(state().seats.map((s) => s?.userId ?? '')).toEqual(['a', 'c', '', '', '', 'b', '', '', '', '']); // prettier-ignore
    service.setTeam('c', 1);
    expect(state().seats[6]?.userId).toBe('c');
    expect(publisher.publicList()).toEqual([
      expect.objectContaining({ code, humans: 3, bots: 0, playing: false }),
    ]);
  });

  it('preenche com CPU de uma vez e gente nova toma o lugar delas', () => {
    const code = roomWith(1);
    service.addBot('a', undefined, true);
    expect(state().seats.every(Boolean)).toBe(true);
    expect(new Set(state().seats.map((s) => s!.nickname)).size).toBe(10);
    expect(() => service.addBot('a')).toThrow(/cheia/);
    expect(publisher.publicList()[0]).toMatchObject({ humans: 1, bots: 9 });
    expect(service.join(code, player('b'), 's-b').mySeat).toBe(5);
    expect(publisher.last('tijolada:player_left').reason).toBe('removed');
  });

  it('iniciar precisa de adversário; em todos contra todos bastam dois', () => {
    const code = roomWith(1);
    expect(() => service.start('a')).toThrow(/Cada time/);
    service.addBot('a', 0);
    expect(() => service.start('a')).toThrow(/Cada time/);
    service.setRules('a', { ...DEFAULT_TIJO_RULES, mode: 'ffa' });
    expect(state().lobbyStatus).toBe('READY_TO_START');
    service.start('a');
    expect(state().phase).toBe('PLAYING');
    expect(publisher.mine.map((m) => m.userId)).toEqual(['a']);
    service.input('a', input(4));
    service.input('ninguem', input(4));
    timer.fire(TIJO_TICK_MS);
    expect(publisher.mine.at(-1)!.me.seq).toBe(4);
    expect(service.sync('a')).toMatchObject({ late: false, frame: { ev: [] } });
    expect(matchOf(code)).toBeTruthy();
  });

  it('compra passa pela partida e explica a recusa', () => {
    roomWith(2);
    expect(() => service.buy('a', ['he'])).toThrow(/indisponível/);
    service.start('a');
    service.buy('a', ['he', 'colete']);
    expect(() => service.buy('a', ['tijolao'])).toThrow('Falta dinheiro');
    timer.fire(TIJO_TICK_MS);
    expect(publisher.mine.findLast((m) => m.userId === 'a')!.me.money).toBe(500); // prettier-ignore
  });

  it('entra no meio da partida sem apostar, e sair depois não é abandono', () => {
    const code = roomWith(2);
    service.start('a');
    expect(service.stakeToJoin(code, 'c')).toBeNull();
    const snap = service.join(code, player('c'), 's-c');
    expect(snap).toMatchObject({ late: true, mySeat: 1 });
    expect(publisher.publicList()[0]).toMatchObject({ playing: true, humans: 3 }); // prettier-ignore
    service.leave('c');
    finish(code, 0, {});
    expect(settled().participants).toEqual([
      { userId: 'a', placement: 1, abandoned: false },
      { userId: 'b', placement: 2, abandoned: false },
    ]);
    expect(() => service.join(code, player('d'), 's')).toThrow(/acabou/);
    service.rematch('b');
    expect(state()).toMatchObject({ phase: 'LOBBY', result: null });
  });

  it('entrar no meio troca uma CPU sem derrubar o time', () => {
    const code = roomWith(1);
    service.addBot('a');
    service.start('a');
    expect(service.join(code, player('b'), 's-b').mySeat).toBe(5);
    expect(state()).toMatchObject({ phase: 'PLAYING' });
    expect(state().seats[5]).toMatchObject({ userId: 'b', bot: false });
  });

  it('todos contra todos: paga por eliminações entre quem começou', () => {
    const code = roomWith(3);
    service.setRules('a', { ...DEFAULT_TIJO_RULES, mode: 'ffa' });
    service.start('a');
    service.join(code, player('d'), 's-d');
    finish(code, 6, { 0: 2, 1: 7, 5: 4, 6: 9 });
    expect(state().result!.table.map((r) => r.nickname)).toEqual(['D', 'C', 'B', 'A']); // prettier-ignore
    expect(settled()).toMatchObject({
      game: 'TIJOLADA',
      cpuPlayers: 0,
      participants: [
        { userId: 'a', placement: 3 },
        { userId: 'c', placement: 1 },
        { userId: 'b', placement: 2 },
      ],
    });
  });

  it('contra a CPU só fica em primeiro quem venceu de verdade', () => {
    const code = roomWith(1);
    service.setRules('a', { ...DEFAULT_TIJO_RULES, mode: 'ffa' });
    service.addBot('a');
    service.start('a');
    finish(code, 5, { 0: 1, 5: 3 });
    expect(settled()).toMatchObject({
      cpuPlayers: 1,
      participants: [{ userId: 'a', placement: 2 }],
    });
  });

  it('time vazio perde por W.O. e quem saiu paga como abandono', () => {
    roomWith(2);
    service.start('a');
    service.leave('b');
    expect(state().result).toMatchObject({ winner: 0, walkover: true });
    expect(settled().participants).toContainEqual({ userId: 'b', placement: 2, abandoned: true }); // prettier-ignore
  });

  it('reconexão devolve o lugar e aceita a contagem nova de comandos', () => {
    const code = roomWith(2);
    service.start('a');
    service.input('b', input(500));
    timer.fire(TIJO_TICK_MS);
    service.disconnect('b', 's-b');
    expect(state().seats[5]?.connected).toBe(false);
    expect(service.join(code, player('b'), 's-b2').mySeat).toBe(5);
    service.input('b', input(1));
    timer.fire(TIJO_TICK_MS);
    expect(publisher.mine.at(-1)).toMatchObject({
      userId: 'b',
      me: { seq: 1 },
    });
    service.disconnect('b', 's-b2');
    timer.fire(GRACE);
    expect(state().result).toMatchObject({ walkover: true });
  });

  it('último humano saiu: a sala some mesmo com CPU', () => {
    roomWith(1);
    service.addBot('a', undefined, true);
    service.start('a');
    service.leave('a');
    expect(service.roomOf('a')).toBeUndefined();
    expect(publisher.publicList()).toEqual([]);
    timer.fire(TIJO_TICK_MS);
  });

  it('eliminações chegam como anúncio confiável', () => {
    const code = roomWith(2);
    service.start('a');
    (matchOf(code) as unknown as { kills: unknown[] }).kills.push({ killer: 0, victim: 5, assist: null, weapon: 1, head: true }); // prettier-ignore
    timer.fire(TIJO_TICK_MS);
    expect(publisher.last('tijolada:kill')).toMatchObject({ killer: 0, victim: 5, head: true }); // prettier-ignore
  });
});
