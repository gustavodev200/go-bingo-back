import { io, type Socket } from 'socket.io-client';
import type {
  Ack,
  ReinosCommand,
  ReinosInput,
  ReinosLiveBattle,
  ReinosOp,
  ReinosOutput,
  ReinosVillageState,
} from '../src/contracts';
import {
  BATTLE_GRACE_MS,
  BATTLE_MS,
  BattleService,
} from '../src/reinos/battle.service';
import { SocialService } from '../src/reinos/social.service';
import { WarService } from '../src/reinos/war.service';
import { createTestApp, TestApp } from './support/app';
import { makeUser } from './support/factories';

const HOUR = 3_600_000;

describe('Reinos da Mata', () => {
  let t: TestApp;
  const sockets: Socket[] = [];
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.app.close());
  beforeEach(async () => {
    await t.resetDb();
    await t.prisma.$executeRawUnsafe(
      'TRUNCATE "ReinosClan","ReinosWar","ReinosVillage" CASCADE',
    );
  });
  afterEach(() => sockets.splice(0).forEach((s) => s.close()));

  async function player(name: string) {
    const user = await makeUser(t, name);
    const open = async () => {
      const socket = io(`${t.url}/reinos`, {
        auth: { token: user.token },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      sockets.push(socket);
      await new Promise<void>((ok, no) => {
        socket.once('connect', ok);
        socket.once('connect_error', no);
      });
      return socket;
    };
    let socket = await open();
    const raw = <K extends ReinosOp>(op: K, data: ReinosInput<K>) =>
      socket.emitWithAck('reinos:call', { op, data }) as Promise<
        Ack<ReinosOutput<K>>
      >;
    return {
      id: user.id,
      raw,
      async call<K extends ReinosOp>(op: K, data: ReinosInput<K>) {
        const res = await raw(op, data);
        if (!res.ok) throw new Error(`${op}: ${res.error.message}`);
        return res.data;
      },
      async offline() {
        socket.close();
        await new Promise((r) => setTimeout(r, 60));
      },
      async online() {
        socket = await open();
      },
      once: (event: string) =>
        new Promise<unknown>((r) => socket.once(event, r)),
    };
  }
  type Player = Awaited<ReturnType<typeof player>>;
  const patch = async (
    p: Player,
    fn: (s: ReinosVillageState) => void,
    data = {},
  ) => {
    const row = await t.prisma.reinosVillage.findUniqueOrThrow({
      where: { userId: p.id },
    });
    const state = row.state as unknown as ReinosVillageState;
    fn(state);
    await t.prisma.reinosVillage.update({
      where: { userId: p.id },
      data: { state: state as never, ...data },
    });
  };
  /** Finge que a batalha começou há `ms` (o servidor confere pelo relógio dele). */
  const rewind = (id: string, ms: number) =>
    t.prisma.reinosBattle.update({
      where: { id },
      data: { startedAt: new Date(Date.now() - ms) },
    });
  const swarm = (n: number, at: number): ReinosCommand[] =>
    Array.from({ length: n }, (_, i) => ({
      k: 'troop',
      id: 'quati',
      t: at,
      x: 100 + (i % 38) * 100,
      y: 100,
    }));
  async function fight(p: Player, live: ReinosLiveBattle, n: number) {
    await p.call('battle_commands', {
      battleId: live.id,
      from: 0,
      commands: swarm(Math.min(n, 60), 0),
    });
    await rewind(live.id, BATTLE_MS);
    return p.call('battle_finish', { battleId: live.id });
  }

  it('exige apelido e sessão', async () => {
    const user = await makeUser(t, null);
    const socket = io(`${t.url}/reinos`, {
      auth: { token: user.token },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    const error = await new Promise<Error>((r) =>
      socket.once('connect_error', r),
    );
    expect(error.message).toBe('NICKNAME_REQUIRED');
  });

  it('cria a vila uma vez e recusa operação inventada ou payload torto', async () => {
    const ana = await player('Ana');
    const snap = await ana.call('load', {});
    expect(snap).toMatchObject({ name: 'Ana', trophies: 0, clanId: null });
    expect(await ana.raw('constructor' as never, {} as never)).toMatchObject({
      ok: false,
    });
    expect(await ana.raw('train', { unit: 'quati', count: -5 })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
    expect(await ana.raw('load', { amber: 999 } as never)).toMatchObject({
      ok: false,
    });
  });

  it('gastos simultâneos não passam do saldo', async () => {
    const ana = await player('Ana');
    await patch(ana, (s) => (s.army = {}), { sap: 100 });
    const res = await Promise.all(
      Array.from({ length: 6 }, () =>
        ana.raw('train', { unit: 'quati', count: 2 }),
      ),
    );
    expect(res.filter((r) => r.ok)).toHaveLength(2);
    expect((await ana.call('load', {})).wallet.sap).toBe(20);
  });

  it('invade outro jogador: servidor decide, saque é conservado, vira escudo e aviso', async () => {
    const [ana, bia] = [await player('Ana'), await player('Bia')];
    await patch(ana, (s) => (s.army = { quati: 60 }), {
      amber: 0,
      sap: 0,
    });
    await patch(bia, (s) => (s.garrison = []), { shieldUntil: null });
    // Online não aparece na busca.
    expect((await ana.call('find', {})).userId).toBeNull();
    await bia.offline();
    const foe = await ana.call('find', {});
    expect(foe).toMatchObject({ userId: bia.id, name: 'Bia' });
    const live = await ana.call('battle_start', {});
    // Exército saiu; não dá para começar outra nem terminar antes da hora.
    expect((await ana.call('load', {})).state.army).toEqual({});
    expect(await ana.raw('battle_finish', { battleId: live.id })).toMatchObject(
      { ok: false },
    );
    // Vila invadida não pode ser mexida.
    await bia.online();
    expect(await bia.raw('collect', {})).toMatchObject({
      ok: false,
      error: { code: 'GAME_IN_PROGRESS' },
    });
    const before = await t.prisma.reinosVillage.findUniqueOrThrow({
      where: { userId: bia.id },
    });
    const result = await fight(ana, live, 60);
    expect(result.stars).toBeGreaterThan(0);
    expect(result.loot.amber).toBeGreaterThan(0);
    const after = await t.prisma.reinosVillage.findUniqueOrThrow({
      where: { userId: bia.id },
    });
    expect(before.amber - after.amber).toBeGreaterThan(0);
    expect(before.amber - after.amber).toBeLessThanOrEqual(result.loot.amber);
    expect(after.shieldUntil!.getTime()).toBeGreaterThan(Date.now());
    const mine = await ana.call('load', {});
    expect(mine.wallet.amber).toBe(result.loot.amber + result.bonus.amber);
    expect(mine.trophies).toBe(result.trophies);
    // Finalizar de novo devolve o mesmo e não paga duas vezes.
    expect(await ana.call('battle_finish', { battleId: live.id })).toEqual(
      result,
    );
    expect((await ana.call('load', {})).wallet).toEqual(mine.wallet);
    const notices = await bia.call('notices', {});
    expect(notices[0]).toMatchObject({ kind: 'ATTACKED' });
    expect((await bia.call('history', {}))[0]).toMatchObject({
      attack: false,
      rival: 'Ana',
      stars: result.stars,
    });
    const replay = await bia.call('replay', { battleId: live.id });
    expect(replay.commands).toHaveLength(60);
    expect((await ana.call('ranking', { scope: 'season' })).me).toMatchObject({
      rank: 1,
      value: result.trophies,
    });
  });

  it('comandos: reenvio não duplica, passado e futuro são recusados', async () => {
    const ana = await player('Ana');
    await ana.call('find', {});
    const live = await ana.call('battle_start', {});
    const send = (from: number, commands: ReinosCommand[]) =>
      ana.raw('battle_commands', { battleId: live.id, from, commands });
    expect((await send(0, swarm(3, 0))).ok).toBe(true);
    expect((await send(0, swarm(3, 0))).ok).toBe(true);
    expect((await ana.call('battle_resume', {}))!.commands).toHaveLength(3);
    expect((await send(3, swarm(1, 3000))).ok).toBe(false);
    expect((await send(9, swarm(1, 0))).ok).toBe(false);
    await rewind(live.id, 60_000);
    expect((await send(3, swarm(1, 5))).ok).toBe(false);
  });

  it('atacante some: o servidor encerra sozinho e devolve quem não lutou', async () => {
    const ana = await player('Ana');
    await ana.call('find', {});
    const live = await ana.call('battle_start', {});
    await ana.offline();
    await rewind(live.id, BATTLE_MS + BATTLE_GRACE_MS + 1000);
    expect(await t.app.get(BattleService).closeExpired()).toBe(1);
    await ana.online();
    const snap = await ana.call('load', {});
    expect(snap.battleId).toBeNull();
    expect(snap.state.army).toEqual({ quati: 10 });
  });

  it('clã: criar, pedir, aprovar, cargos, chat privado, doar e passar a liderança', async () => {
    const [ana, bia, caio] = [
      await player('Ana'),
      await player('Bia'),
      await player('Caio'),
    ];
    const clan = await ana.call('clan_create', {
      name: 'Onças',
      description: 'só na maciota',
      emblem: { icon: 'pata', color: 'ocre' },
      access: 'REQUEST',
    });
    expect((await ana.call('load', {})).wallet.amber).toBe(200);
    expect(await bia.call('clan_join', { clanId: clan.id })).toEqual({
      joined: false,
    });
    expect(
      await bia.raw('clan_decide', { userId: bia.id, accept: true }),
    ).toMatchObject({ ok: false });
    await ana.call('clan_decide', { userId: bia.id, accept: true });
    expect(await caio.raw('chat_list', { channel: 'clan' })).toMatchObject({
      ok: false,
    });
    const heard = bia.once('reinos:chat');
    await ana.call('chat_send', { channel: 'clan', text: '  oi\nclã ' });
    expect(await heard).toMatchObject({ text: 'oi clã', name: 'Ana' });

    await patch(bia, (s) =>
      s.buildings.push({ id: 99, type: 'ally_house', level: 1, x: 5, y: 5 }),
    );
    const asked = await bia.call('donate_ask', {});
    const requestId = asked.donations[0].id;
    expect(
      await bia.raw('donate', { requestId, troop: 'quati' }),
    ).toMatchObject({ ok: false });
    for (let i = 0; i < 5; i++)
      await ana.call('donate', { requestId, troop: 'quati' });
    expect(
      await ana.raw('donate', { requestId, troop: 'quati' }),
    ).toMatchObject({ ok: false });
    expect((await bia.call('load', {})).state.garrison).toHaveLength(5);
    expect((await ana.call('load', {})).state.army.quati).toBe(5);

    expect(await bia.raw('clan_kick', { userId: ana.id })).toMatchObject({
      ok: false,
    });
    await ana.call('clan_leave', {});
    expect((await bia.call('clan_view', {}))!.myRole).toBe('LEADER');
    await bia.call('clan_leave', {});
    expect(await caio.call('clan_search', { query: '' })).toEqual([]);
  });

  it('guerra entre dois clãs: dois ataques por pessoa, placar e prêmio único', async () => {
    const [ana, bia] = [await player('Ana'), await player('Bia')];
    for (const [p, name] of [
      [ana, 'Norte'],
      [bia, 'Sul do Rio'],
    ] as const) {
      await p.call('clan_create', {
        name,
        description: '',
        emblem: { icon: 'lua', color: 'azul' },
        access: 'OPEN',
      });
      await p.call('war_search', {});
    }
    const wars = t.app.get(WarService);
    expect(await wars.matchmake()).toBe(1);
    const view = await ana.call('war', {});
    expect(view).toMatchObject({
      status: 'BATTLE',
      us: { name: 'Norte' },
      them: { name: 'Sul do Rio', roster: [{ name: 'Bia' }] },
    });
    await patch(ana, (s) => (s.army = { quati: 60 }));
    const live = await ana.call('battle_start', { warSlot: 0 });
    const result = await fight(ana, live, 60);
    expect(result).toMatchObject({ kind: 'WAR', trophies: 0 });
    expect(await ana.raw('battle_start', { warSlot: 0 })).toMatchObject({
      ok: false,
    });
    expect((await bia.call('war', {})).them).toMatchObject({
      stars: result.stars,
    });
    const crystals = (await ana.call('load', {})).wallet.crystals;
    const end = Date.now() + 25 * HOUR;
    expect(await wars.settleEnded(end)).toBe(1);
    expect(await wars.settleEnded(end)).toBe(0);
    expect((await ana.call('load', {})).wallet.crystals).toBe(crystals + 30);
    expect((await ana.call('war', {})).result).toBe('WIN');
  });

  it('sem clã rival, um clã selvagem aceita a guerra', async () => {
    const ana = await player('Ana');
    await ana.call('clan_create', {
      name: 'Sozinhos',
      description: '',
      emblem: { icon: 'sol', color: 'coral' },
      access: 'OPEN',
    });
    await ana.call('war_search', {});
    const wars = t.app.get(WarService);
    expect(await wars.matchmake()).toBe(0);
    expect(await wars.matchmake(Date.now() + 3 * 60_000)).toBe(1);
    const foe = await ana.call('war_scout', { slot: 0 });
    expect(foe.setup.buildings.length).toBeGreaterThan(5);
  });

  it('amigos por etiqueta, visita sem dados privados e temporada paga uma vez', async () => {
    const [ana, bia] = [await player('Ana'), await player('Bia')];
    const { tag } = await bia.call('load', {});
    await ana.call('friend_add', { tag: `#${tag.toLowerCase()}` });
    expect((await bia.call('friends', {}))[0].status).toBe('RECEIVED');
    await bia.call('friend_accept', { userId: ana.id });
    expect((await ana.call('friends', {}))[0]).toMatchObject({
      status: 'FRIEND',
      online: true,
    });
    const visit = await ana.call('visit', { userId: bia.id });
    expect(JSON.stringify(visit)).not.toMatch(/since|wallet|army/);
    await t.prisma.reinosSeasonScore.create({
      data: { userId: ana.id, seasonKey: '2026-01', points: 50 },
    });
    const social = t.app.get(SocialService);
    expect(await social.paySeasons()).toBe(1);
    expect(await social.paySeasons()).toBe(0);
    expect((await ana.call('load', {})).wallet.crystals).toBe(600);
  });
});
