import { io, type Socket } from 'socket.io-client';
import type {
  Ack,
  PelejaEnd,
  PelejaInput,
  PelejaLive,
  PelejaMove,
  PelejaOp,
  PelejaOutput,
} from '../src/contracts';
import { PelejaSim } from '../src/contracts';
import { PelejaMatchService } from '../src/peleja/match.service';
import { createTestApp, TestApp } from './support/app';
import { makeUser } from './support/factories';

describe('Peleja', () => {
  let t: TestApp;
  const sockets: Socket[] = [];
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.app.close());
  beforeEach(() => t.resetDb());
  afterEach(() => sockets.splice(0).forEach((s) => s.close()));

  async function player(name: string) {
    const user = await makeUser(t, name);
    const seen: { event: string; data: unknown }[] = [];
    const open = async () => {
      const s = io(`${t.url}/peleja`, {
        auth: { token: user.token },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      sockets.push(s);
      s.onAny((event: string, data: unknown) => seen.push({ event, data }));
      await new Promise<void>((ok, no) => {
        s.once('connect', ok);
        s.once('connect_error', no);
      });
      return s;
    };
    let socket = await open();
    const raw = <K extends PelejaOp>(op: K, data: PelejaInput<K>) =>
      socket.emitWithAck('peleja:call', { op, data }) as Promise<
        Ack<PelejaOutput<K>>
      >;
    return {
      id: user.id,
      raw,
      seen,
      async call<K extends PelejaOp>(op: K, data: PelejaInput<K>) {
        const res = await raw(op, data);
        if (!res.ok) throw new Error(`${op}: ${res.error.message}`);
        return res.data;
      },
      async wait<T>(event: string, ms = 8000): Promise<T> {
        const until = Date.now() + ms;
        while (Date.now() < until) {
          const at = seen.findIndex((e) => e.event === event);
          if (at >= 0) return seen.splice(at, 1)[0].data as T;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(`sem ${event}`);
      },
      offline: () => socket.close(),
      online: async () => {
        socket = await open();
      },
    };
  }
  type P = Awaited<ReturnType<typeof player>>;
  /** Pula a contagem inicial (o servidor confere pelo relógio dele). */
  const begin = (id: string, back = 3300) => {
    const service: unknown = t.app.get(PelejaMatchService);
    const m = (
      service as { matches: Map<string, { startsAt: number }> }
    ).matches.get(id)!;
    m.startsAt -= back;
  };
  async function befriend(a: P, b: P) {
    const { me } = await b.call('hello', {});
    await a.call('friend_add', { tag: `#${me.tag}` });
    await b.call('friend_accept', { userId: a.id });
  }

  it('fila ranqueada: junta, valida jogadas, sincroniza e paga os dois', async () => {
    const a = await player('Ana');
    const b = await player('Bia');
    await a.call('queue', {});
    await b.call('queue', {});
    const la = await a.wait<PelejaLive>('peleja:match');
    const lb = await b.wait<PelejaLive>('peleja:match');
    expect([la.id, la.mode]).toEqual([lb.id, 'ranked']);
    expect([la.side, lb.side].sort()).toEqual([0, 1]);
    const card = la.hand.cards.find((c) => c !== 'guindaste')!;
    const y = la.side === 0 ? 1800 : 1000;
    expect(await a.raw('play', { card, x: 400, y })).toMatchObject({
      ok: false,
    });
    begin(la.id);
    expect(await a.raw('play', { card, x: 9999, y })).toMatchObject({
      error: { code: 'INVALID_MOVE' },
    });
    const absent = 'ninguem';
    expect(await a.raw('play', { card: absent, x: 400, y })).toMatchObject({
      error: { message: 'Essa carta não está na sua mão' },
    });
    await a.call('play', { card, x: 400, y });
    const move = await b.wait<PelejaMove>('peleja:move');
    expect(move).toMatchObject({ card, x: 400, y, side: la.side });

    // O aparelho refaz a partida pelas jogadas e chega à mesma impressão digital.
    const sim = new PelejaSim([la.players[0].towers, la.players[1].towers]);
    sim.add(move);
    let beat = { t: 0, h: 0 };
    while (beat.t < move.t + 10) beat = await b.wait('peleja:tick');
    while (sim.tick < beat.t) sim.step();
    expect(sim.hash()).toBe(beat.h);

    await b.call('surrender', {});
    const end = await a.wait<PelejaEnd>('peleja:end');
    expect(end).toMatchObject({
      gaveUp: true,
      trophies: 30,
      coins: 30,
      pack: 'feira',
    });
    expect(end.verdict.winner).toBe(la.side);
    expect(await b.wait<PelejaEnd>('peleja:end')).toMatchObject({
      trophies: 0,
      coins: 0,
    });
    const { me, live } = await a.call('hello', {});
    expect(live).toBeNull();
    expect(me).toMatchObject({ trophies: 30, wins: 1, season: { points: 30 } });
    expect((await b.call('history', {}))[0]).toMatchObject({
      result: 'loss',
      rival: 'Ana',
    });
    const rank = await b.call('ranking', { scope: 'global' });
    expect(rank.rows.map((r) => r.name)).toEqual(['Ana', 'Bia']);
    expect((await b.call('ranking', { scope: 'season' })).me).toBeNull();
  });

  it('amigos: selo, desafio, amistoso com níveis iguais; desistir na largada não paga', async () => {
    const a = await player('Ana');
    const b = await player('Bia');
    expect(await a.raw('challenge', { userId: b.id })).toMatchObject({
      ok: false,
    });
    await befriend(a, b);
    expect((await a.call('friends', {}))[0]).toMatchObject({
      name: 'Bia',
      online: true,
      status: 'FRIEND',
    });
    await a.call('challenge', { userId: b.id });
    expect(await b.wait('peleja:challenge')).toMatchObject({
      from: a.id,
      name: 'Ana',
    });
    await b.call('challenge_answer', { from: a.id, accept: true });
    const live = await a.wait<PelejaLive>('peleja:match');
    expect(live).toMatchObject({
      mode: 'friend',
      players: [{ towers: 5 }, { towers: 5 }],
    });
    expect(await b.raw('queue', {})).toMatchObject({
      error: { code: 'GAME_IN_PROGRESS' },
    });
    await a.call('surrender', {});
    expect(await b.wait<PelejaEnd>('peleja:end')).toMatchObject({
      trophies: 0,
      coins: 0,
      pack: null,
    });
  });

  it('sala por código e volta à partida depois de cair', async () => {
    const a = await player('Ana');
    const b = await player('Bia');
    const { code } = await a.call('room_create', {});
    expect(await a.raw('room_join', { code })).toMatchObject({ ok: false });
    await b.call('room_join', { code: code.toLowerCase() });
    const live = await a.wait<PelejaLive>('peleja:match');
    begin(live.id);
    const card = live.hand.cards[0];
    const me = live.side === 0 ? 1800 : 1000;
    await a.call('play', { card, x: 900, y: me }).catch(() => null);
    a.offline();
    expect(await b.wait('peleja:link')).toEqual({
      seat: live.seat,
      online: false,
    });
    await a.online();
    const again = await a.call('hello', {});
    expect(again.live).toMatchObject({ id: live.id, side: live.side });
    expect(again.live!.tick).toBeGreaterThan(0);
    expect(await b.wait('peleja:link')).toEqual({
      seat: live.seat,
      online: true,
    });
    await b.call('surrender', {});
  });

  it('treino contra a máquina: ela joga sozinha e a partida paga pouco', async () => {
    const a = await player('Ana');
    await a.call('train', {});
    const live = await a.wait<PelejaLive>('peleja:match');
    expect(live.players[1].userId).toBeNull();
    begin(live.id, 3300 + 240_000);
    const end = await a.wait<PelejaEnd>('peleja:end', 20_000);
    // Contra alguém parado ela pode vencer com poucas cartas.
    const bot = a.seen.filter((e) => e.event === 'peleja:move').length;
    expect(bot).toBeGreaterThan(2);
    expect(end.verdict.crowns[1]).toBeGreaterThan(0);
    expect(end).toMatchObject({ mode: 'cpu', trophies: 0 });
    expect(end.verdict.winner).toBe(1);
  }, 30_000);

  it('baús, baralho e feira passam pelo servidor; dois cliques não abrem duas vezes', async () => {
    const a = await player('Ana');
    const both = await Promise.all([
      a.raw('open', { pack: 'feira' }),
      a.raw('open', { pack: 'feira' }),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const { me } = await a.call('hello', {});
    expect(Object.keys(me.state.cards).length).toBeGreaterThanOrEqual(10);
    expect(
      await a.raw('deck_save', { index: 0, cards: ['recrutas'] }),
    ).toMatchObject({ error: { code: 'INVALID_PAYLOAD' } });
    const twice = await Promise.all([
      a.raw('buy', { slot: 0 }),
      a.raw('buy', { slot: 0 }),
    ]);
    expect(twice.filter((r) => r.ok)).toHaveLength(1);
    await a.call('daily', {});
    expect((await a.call('open', { pack: 'diario' })).loot.cards).toHaveLength(
      4,
    );
  });

  it('amistoso jogado de verdade paga 30 moedas aos dois', async () => {
    const a = await player('Ana');
    const b = await player('Bia');
    const { code } = await a.call('room_create', {});
    await b.call('room_join', { code });
    const live = await a.wait<PelejaLive>('peleja:match');
    begin(live.id, 3300 + 70_000);
    let beat = { t: 0 };
    while (beat.t < 1200) beat = await b.wait('peleja:tick');
    await a.call('surrender', {});
    const [ea, eb] = [
      await a.wait<PelejaEnd>('peleja:end'),
      await b.wait<PelejaEnd>('peleja:end'),
    ];
    expect([ea.coins, eb.coins]).toEqual([30, 30]);
    expect([ea.trophies, eb.trophies]).toEqual([0, 0]);
    expect(eb.xp).toBeGreaterThan(ea.xp);
  }, 20_000);

  it('duplas na fila: par convidado joga junto, sozinhos completam, quatro recebem', async () => {
    const [a, b, c, d] = await Promise.all(
      ['Ana', 'Bia', 'Caio', 'Duda'].map(player),
    );
    const party = await a.call('party_create', {});
    await b.call('party_join', { code: party.code });
    expect(await b.raw('duo_queue', {})).toMatchObject({ ok: false });
    await a.call('duo_queue', {});
    await c.call('duo_queue', {});
    await d.call('duo_queue', {});
    const lives = await Promise.all(
      [a, b, c, d].map((p) => p.wait<PelejaLive>('peleja:match')),
    );
    expect(new Set(lives.map((l) => l.id)).size).toBe(1);
    expect(lives.map((l) => l.seat).sort()).toEqual([0, 1, 2, 3]);
    expect(lives[0]).toMatchObject({ duo: true, mode: 'ranked' });
    expect(lives[0].side).toBe(lives[1].side);
    expect(lives[2].side).toBe(lives[3].side);
    begin(lives[0].id);

    const card = lives[1].hand.cards[0];
    const y = lives[1].side === 0 ? 1800 : 1000;
    await b.call('play', { card, x: 400, y });
    const move = await c.wait<PelejaMove>('peleja:move');
    expect(move).toMatchObject({ card, seat: lives[1].seat });
    const { players } = lives[2];
    const sim = new PelejaSim([players[0].towers, players[1].towers], true);
    sim.add(move);
    let beat = { t: 0, h: 0 };
    while (beat.t < move.t + 10) beat = await d.wait('peleja:tick');
    while (sim.tick < beat.t) sim.step();
    expect(sim.hash()).toBe(beat.h);

    // Um só não encerra: o par precisa concordar.
    await c.call('surrender', {});
    expect(await d.wait('peleja:quit')).toEqual({ seat: lives[2].seat });
    expect((await a.call('hello', {})).live).not.toBeNull();
    await d.call('surrender', {});
    const ends = await Promise.all(
      [a, b, c].map((p) => p.wait<PelejaEnd>('peleja:end')),
    );
    expect(ends[0]).toMatchObject({ duo: true, coins: 30, mate: { name: 'Bia' } }); // prettier-ignore
    expect(ends[1].coins).toBe(30);
    expect(ends[0].trophies).toBeGreaterThan(0);
    expect(ends[2]).toMatchObject({ coins: 0, mate: { name: 'Duda' } });
    expect((await b.call('history', {}))[0]).toMatchObject({
      duo: true,
      result: 'win',
      mate: 'Ana',
    });
    // A equipe continua montada para a próxima.
    expect((await a.call('hello', {})).party?.members).toHaveLength(2);
  }, 30_000);

  it('equipe: convite, quatro amigos, troca de times, saída e robôs', async () => {
    const [a, b, c, d] = await Promise.all(
      ['Ana', 'Bia', 'Caio', 'Duda'].map(player),
    );
    await befriend(a, b);
    const { code } = await a.call('party_create', {});
    await a.call('party_invite', { userId: b.id });
    expect(await b.wait('peleja:challenge')).toMatchObject({ party: true });
    await b.call('challenge_answer', { from: a.id, accept: true });
    await c.call('party_join', { code });
    expect(await a.raw('party_start', {})).toMatchObject({ ok: false });
    expect(await a.raw('duo_queue', {})).toMatchObject({ ok: false });
    await d.call('party_join', { code });
    const before = (await a.call('hello', {})).party!;
    expect(before.members.map((m) => m.name)).toEqual(['Ana', 'Bia', 'Caio', 'Duda']); // prettier-ignore
    await a.call('party_mix', {});
    await a.call('party_start', {});
    const live = await a.wait<PelejaLive>('peleja:match');
    expect(live).toMatchObject({ mode: 'friend', duo: true });
    // Depois da troca, Caio é o par da Ana.
    expect(live.players[(live.seat + 2) % 4].name).toBe('Caio');
    await a.call('surrender', {});
    await c.call('surrender', {});
    expect(await b.wait<PelejaEnd>('peleja:end')).toMatchObject({ coins: 0 });
    await a.wait('peleja:end');

    await a.call('leave', {});
    const left = (await b.call('hello', {})).party!;
    expect(left.members).toHaveLength(3);
    expect(left.host).toBe(left.members[0].userId);
    await a.call('duo_bots', {});
    const bots = await a.wait<PelejaLive>('peleja:match');
    expect(bots.players.map((p) => p.userId)).toEqual([a.id, null, null, null]);
    expect(new Set(bots.players.map((p) => p.name)).size).toBe(4);
    begin(bots.id, 3300 + 240_000);
    const end = await a.wait<PelejaEnd>('peleja:end', 25_000);
    expect(end).toMatchObject({ mode: 'cpu', duo: true, trophies: 0 });
  }, 45_000);
});
