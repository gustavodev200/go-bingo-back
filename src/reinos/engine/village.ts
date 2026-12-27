import { dayStart, weekKey, weekStart } from '../../arena/week';
import {
  REINOS_ACHIEVEMENTS,
  REINOS_BUILDINGS,
  REINOS_DAILY,
  REINOS_HERO_IDS,
  REINOS_HERO_MAX_LEVEL,
  REINOS_HEROES,
  REINOS_PRODUCERS,
  REINOS_SHIELD_OFFER,
  REINOS_SPELL_IDS,
  REINOS_SPELLS,
  REINOS_THEMES,
  REINOS_TROOP_MAX_LEVEL,
  REINOS_TROOPS,
  REINOS_WEEKLY,
  reinosArmySpace,
  reinosBuildCost,
  reinosCampSpace,
  reinosCanPlace,
  reinosCaps,
  reinosHeroCost,
  reinosIsSpell,
  reinosLevelOf,
  reinosPending,
  reinosPerHour,
  reinosResearchCost,
  reinosRushCost,
  reinosSpellSpace,
  reinosTreeNeeded,
  type ReinosBuilding,
  type ReinosBuildingType,
  type ReinosHeroId,
  type ReinosLoot,
  type ReinosParsed,
  type ReinosResource,
  type ReinosStat,
  type ReinosThemeId,
  type ReinosTrainable,
  type ReinosTroopId,
  type ReinosVillageState,
  type ReinosWallet,
} from '../../contracts';
import { DomainError } from '../../core/domain-error';

/**
 * Regras da vila, puras: recebem a vila e o relógio, alteram o objeto ou lançam
 * DomainError sem ter mexido em nada. Quem persiste (e trava a linha) é o VillageService.
 */
export interface Village {
  wallet: ReinosWallet;
  xp: number;
  state: ReinosVillageState;
}

const fail = (message: string): never => {
  throw new DomainError('INVALID_STATE', message);
};

const START: [ReinosBuildingType, number, number][] = [
  ['tree', 19, 19],
  ['amber_mine', 14, 18],
  ['sap_well', 14, 22],
  ['amber_vault', 19, 14],
  ['sap_barrel', 23, 14],
  ['den', 25, 19],
  ['camp', 19, 26],
  ['sling', 24, 24],
  ['hut', 16, 15],
  ['hut', 15, 26],
];

export function dayKey(now: number): string {
  return weekDate(dayStart(new Date(now)));
}
function weekDate(date: Date): string {
  return weekKey(date).toISOString().slice(0, 10);
}
export const seasonKey = (now: number) => dayKey(now).slice(0, 7);
/** Fim da temporada: dia 1º do mês seguinte, 00:00 em São Paulo. */
export function seasonEnd(key: string): number {
  const [year, month] = key.split('-').map(Number);
  return Date.UTC(year, month, 1, 3);
}

export function newVillage(now: number): Village {
  return {
    wallet: { amber: 1200, sap: 1200, moon: 0, crystals: 100 },
    xp: 0,
    state: {
      buildings: START.map(([type, x, y], i) => ({
        id: i + 1,
        type,
        level: 1,
        x,
        y,
        // Já nasce com meia hora de produção para a primeira coleta ter graça.
        ...(REINOS_PRODUCERS[type] ? { since: now - 30 * 60_000 } : {}),
      })),
      nextId: START.length + 1,
      troops: {},
      research: null,
      army: { quati: 10 },
      spells: {},
      queue: [],
      headEndsAt: null,
      heroes: {},
      garrison: [],
      stats: {},
      achievements: [],
      daily: { key: '', counts: {}, claimed: [] },
      weekly: { key: '', counts: {}, claimed: [] },
      themes: ['clareira'],
      theme: 'clareira',
      tutorialDone: false,
    },
  };
}

export const treeLevel = (v: Village) =>
  reinosLevelOf(v.state.buildings, 'tree');
export const campSpace = (v: Village) =>
  v.state.buildings
    .filter((b) => b.type === 'camp')
    .reduce((n, b) => n + reinosCampSpace(b.level), 0);
const unitTime = (unit: ReinosTrainable) =>
  (reinosIsSpell(unit) ? REINOS_SPELLS[unit] : REINOS_TROOPS[unit]).time * 1000;

export function bump(v: Village, stat: ReinosStat, amount: number): void {
  for (const bag of [
    v.state.stats,
    v.state.daily.counts,
    v.state.weekly.counts,
  ])
    bag[stat] = (bag[stat] ?? 0) + amount;
}

/** Soma recursos respeitando o limite dos depósitos; devolve o que coube. */
export function deposit(v: Village, loot: ReinosLoot): ReinosLoot {
  const caps = reinosCaps(v.state.buildings);
  const got = { amber: 0, sap: 0, moon: 0 };
  for (const r of ['amber', 'sap', 'moon'] as const) {
    got[r] = Math.max(0, Math.min(loot[r], caps[r] - v.wallet[r]));
    v.wallet[r] += got[r];
  }
  return got;
}

/**
 * Tira o saque da vila: primeiro dos depósitos, depois do que está parado nos
 * coletores. Ajusta `taken` ao que existia, para o atacante nunca criar recurso.
 */
export function rob(v: Village, taken: ReinosLoot, now: number): void {
  for (const r of ['amber', 'sap', 'moon'] as const) {
    const stored = Math.min(taken[r], v.wallet[r]);
    v.wallet[r] -= stored;
    let short = taken[r] - stored;
    for (const b of v.state.buildings) {
      if (short < 1) break;
      if (REINOS_PRODUCERS[b.type]?.resource !== r || b.since === undefined)
        continue;
      const pending = reinosPending(b.type, b.level, b.since, now);
      const cut = Math.min(short, pending);
      if (cut < 1) continue;
      b.since = Math.floor(
        now - ((pending - cut) / reinosPerHour(b.type, b.level)) * 3_600_000,
      );
      short -= cut;
    }
    taken[r] -= short;
  }
}

function pay(v: Village, resource: ReinosResource, amount: number): void {
  if (v.wallet[resource] < amount)
    throw new DomainError('INSUFFICIENT_COINS', 'Recursos insuficientes');
  v.wallet[resource] -= amount;
}

function completeBuilding(v: Village, b: ReinosBuilding, at: number): void {
  const { xp } = reinosBuildCost(b.type, b.level + 1);
  b.level++;
  delete b.endsAt;
  if (REINOS_PRODUCERS[b.type] && b.level === 1) b.since = at;
  v.xp += xp;
  bump(v, b.type === 'hedge' ? 'hedges' : 'built', 1);
}

/** Coloca a vila em dia: obras, pesquisa, heróis e treinos que venceram, missões do dia/semana. */
export function settle(v: Village, now: number): string[] {
  const s = v.state;
  const done: string[] = [];
  const day = dayKey(now);
  const week = weekDate(weekStart(new Date(now)));
  if (s.daily.key !== day) s.daily = { key: day, counts: {}, claimed: [] };
  if (s.weekly.key !== week) s.weekly = { key: week, counts: {}, claimed: [] };
  for (const b of s.buildings)
    if (b.endsAt !== undefined && b.endsAt <= now) {
      completeBuilding(v, b, b.endsAt);
      done.push(`${REINOS_BUILDINGS[b.type].name} chegou ao nível ${b.level}`);
    }
  if (s.research && s.research.endsAt <= now) {
    const { troop } = s.research;
    s.troops[troop] = (s.troops[troop] ?? 1) + 1;
    s.research = null;
    v.xp += 15;
    done.push(
      `${REINOS_TROOPS[troop].name} evoluiu para o nível ${s.troops[troop]}`,
    );
  }
  for (const id of REINOS_HERO_IDS) {
    const hero = s.heroes[id];
    if (hero?.endsAt !== undefined && hero.endsAt <= now) {
      hero.level++;
      delete hero.endsAt;
      v.xp += 20;
      done.push(`${REINOS_HEROES[id].name} chegou ao nível ${hero.level}`);
    }
  }
  while (s.queue.length > 0 && s.headEndsAt !== null && s.headEndsAt <= now) {
    const head = s.queue[0];
    if (reinosIsSpell(head.unit))
      s.spells[head.unit] = (s.spells[head.unit] ?? 0) + 1;
    else s.army[head.unit] = (s.army[head.unit] ?? 0) + 1;
    bump(v, 'trained', 1);
    if (--head.count === 0) s.queue.shift();
    s.headEndsAt =
      s.queue.length > 0 ? s.headEndsAt + unitTime(s.queue[0].unit) : null;
  }
  return done;
}

function find(v: Village, id: number): ReinosBuilding {
  const b = v.state.buildings.find((o) => o.id === id);
  if (!b) throw new DomainError('NOT_FOUND', 'Construção não encontrada');
  return b;
}
export const builders = (v: Village) => ({
  total: v.state.buildings.filter((b) => b.type === 'hut').length,
  busy: v.state.buildings.filter((b) => b.endsAt !== undefined).length,
});
function needBuilder(v: Village): void {
  const { total, busy } = builders(v);
  if (busy >= total) fail('Todos os joões-de-barro estão ocupados');
}

export function build(
  v: Village,
  type: ReinosBuildingType,
  x: number,
  y: number,
  now: number,
): void {
  const s = v.state;
  const owned = s.buildings.filter((b) => b.type === type).length;
  if (owned >= REINOS_BUILDINGS[type].counts[treeLevel(v) - 1])
    fail('Evolua a Árvore-Mãe para construir mais desta');
  if (!reinosCanPlace(s.buildings, type, x, y))
    throw new DomainError('INVALID_MOVE', 'Não cabe aí');
  const cost = reinosBuildCost(type, 1, owned);
  if (cost.seconds > 0) needBuilder(v);
  pay(v, cost.pay, cost.amount);
  const b: ReinosBuilding = { id: s.nextId++, type, level: 0, x, y };
  s.buildings.push(b);
  if (cost.seconds > 0) b.endsAt = now + cost.seconds * 1000;
  else completeBuilding(v, b, now);
}

export function move(v: Village, id: number, x: number, y: number): void {
  const b = find(v, id);
  if (!reinosCanPlace(v.state.buildings, b.type, x, y, id))
    throw new DomainError('INVALID_MOVE', 'Não cabe aí');
  b.x = x;
  b.y = y;
}

export function upgrade(v: Village, id: number, now: number): void {
  const b = find(v, id);
  if (b.endsAt !== undefined) fail('Já está em obra');
  const next = b.level + 1;
  if (next > REINOS_BUILDINGS[b.type].maxLevel) fail('Já está no nível máximo');
  const need = reinosTreeNeeded(b.type, next);
  if (treeLevel(v) < need) fail(`Precisa da Árvore-Mãe nível ${need}`);
  const cost = reinosBuildCost(b.type, next);
  if (cost.seconds > 0) needBuilder(v);
  pay(v, cost.pay, cost.amount);
  if (cost.seconds > 0) b.endsAt = now + cost.seconds * 1000;
  else completeBuilding(v, b, now);
}

/** Desiste da obra e recebe metade de volta. */
export function cancel(v: Village, id: number): void {
  const b = find(v, id);
  if (b.endsAt === undefined) fail('Não está em obra');
  const cost = reinosBuildCost(b.type, b.level + 1);
  const refund = { amber: 0, sap: 0, moon: 0 };
  if (cost.pay !== 'crystals') refund[cost.pay] = Math.floor(cost.amount / 2);
  delete b.endsAt;
  if (b.level === 0)
    v.state.buildings = v.state.buildings.filter((o) => o !== b);
  deposit(v, refund);
}

export function rush(
  v: Village,
  input: ReinosParsed<'rush'>,
  now: number,
): string[] {
  const s = v.state;
  const charge = (endsAt: number) =>
    pay(v, 'crystals', reinosRushCost(endsAt - now));
  if (input.what === 'building') {
    const b = find(v, input.id ?? 0);
    if (b.endsAt === undefined) return fail('Não está em obra');
    charge(b.endsAt);
    b.endsAt = now;
  } else if (input.what === 'research') {
    if (!s.research) return fail('Nenhuma pesquisa em andamento');
    charge(s.research.endsAt);
    s.research.endsAt = now;
  } else if (input.what === 'hero') {
    const hero = input.hero && s.heroes[input.hero];
    if (!hero) return fail('Herói ainda não despertou');
    if (hero.endsAt !== undefined) {
      charge(hero.endsAt);
      hero.endsAt = now;
    } else if ((hero.readyAt ?? 0) > now) {
      charge(hero.readyAt!);
      delete hero.readyAt;
    } else return fail('O herói já está pronto');
  } else {
    if (s.headEndsAt === null) return fail('Nada em treino');
    const end = queueEnd(v)!;
    charge(end);
    // Adianta a fila inteira para terminar agora.
    s.headEndsAt -= end - now;
  }
  return settle(v, now);
}
export function queueEnd(v: Village): number | null {
  const { queue, headEndsAt } = v.state;
  if (headEndsAt === null) return null;
  return queue.reduce(
    (t, q, i) => t + unitTime(q.unit) * (q.count - (i === 0 ? 1 : 0)),
    headEndsAt,
  );
}

export function collect(v: Village, id: number | undefined, now: number): void {
  const targets =
    id === undefined
      ? v.state.buildings.filter((b) => REINOS_PRODUCERS[b.type])
      : [find(v, id)];
  for (const b of targets) {
    const producer = REINOS_PRODUCERS[b.type];
    if (!producer || b.level < 1 || b.since === undefined) continue;
    const pending = reinosPending(b.type, b.level, b.since, now);
    if (pending < 1) continue;
    const loot = { amber: 0, sap: 0, moon: 0 };
    loot[producer.resource] = pending;
    const got = deposit(v, loot)[producer.resource];
    if (got < 1) continue;
    // O que não coube continua no coletor.
    b.since = Math.floor(
      now - ((pending - got) / reinosPerHour(b.type, b.level)) * 3_600_000,
    );
    bump(v, 'collected', got);
  }
}

export function train(
  v: Village,
  unit: ReinosTrainable,
  count: number,
  now: number,
): void {
  const s = v.state;
  const queued = (spell: boolean) =>
    s.queue.filter((q) => reinosIsSpell(q.unit) === spell);
  if (reinosIsSpell(unit)) {
    const lab = reinosLevelOf(s.buildings, 'lab');
    if (lab < REINOS_SPELLS[unit].lab)
      fail(`Precisa da Oficina de Ervas nível ${REINOS_SPELLS[unit].lab}`);
    const have =
      REINOS_SPELL_IDS.reduce((n, id) => n + (s.spells[id] ?? 0), 0) +
      queued(true).reduce((n, q) => n + q.count, 0);
    if (have + count > reinosSpellSpace(lab))
      fail('Sem espaço para mais encantos');
    pay(v, 'sap', REINOS_SPELLS[unit].cost * count);
  } else {
    const spec = REINOS_TROOPS[unit];
    if (reinosLevelOf(s.buildings, 'den') < spec.den)
      fail(`Precisa da Toca de Treino nível ${spec.den}`);
    const waiting = queued(false).reduce(
      (n, q) => n + REINOS_TROOPS[q.unit as ReinosTroopId].space * q.count,
      0,
    );
    if (reinosArmySpace(s.army) + waiting + spec.space * count > campSpace(v))
      fail('Acampamento cheio');
    pay(v, spec.pay, spec.cost * count);
  }
  const last = s.queue.at(-1);
  if (last?.unit === unit) last.count += count;
  else {
    if (s.queue.length >= 12) fail('Fila de treino cheia');
    s.queue.push({ unit, count });
  }
  s.headEndsAt ??= now + unitTime(unit);
}

export function untrain(v: Village, index: number, now: number): void {
  const s = v.state;
  if (index >= s.queue.length) fail('Esse treino já terminou');
  const [q] = s.queue.splice(index, 1);
  const refund = { amber: 0, sap: 0, moon: 0 };
  if (reinosIsSpell(q.unit)) refund.sap = REINOS_SPELLS[q.unit].cost * q.count;
  else {
    const spec = REINOS_TROOPS[q.unit];
    refund[spec.pay] = spec.cost * q.count;
  }
  deposit(v, refund);
  if (index === 0)
    s.headEndsAt = s.queue.length > 0 ? now + unitTime(s.queue[0].unit) : null;
}

export function research(v: Village, troop: ReinosTroopId, now: number): void {
  const s = v.state;
  if (s.research) fail('A Oficina já está pesquisando');
  const to = (s.troops[troop] ?? 1) + 1;
  if (to > REINOS_TROOP_MAX_LEVEL) fail('Já está no nível máximo');
  if (reinosLevelOf(s.buildings, 'den') < REINOS_TROOPS[troop].den)
    fail('Libere este guerreiro na Toca primeiro');
  const cost = reinosResearchCost(troop, to);
  if (reinosLevelOf(s.buildings, 'lab') < cost.lab)
    fail(`Precisa da Oficina de Ervas nível ${cost.lab}`);
  pay(v, cost.pay, cost.amount);
  s.research = { troop, endsAt: now + cost.seconds * 1000 };
}

export function raiseHero(v: Village, id: ReinosHeroId, now: number): void {
  const hero = v.state.heroes[id] ?? { level: 0 };
  if (hero.endsAt !== undefined) fail('O herói já está evoluindo');
  const to = hero.level + 1;
  if (to > REINOS_HERO_MAX_LEVEL) fail('Já está no nível máximo');
  const cost = reinosHeroCost(id, to);
  if (reinosLevelOf(v.state.buildings, 'altar') < cost.altar)
    fail(`Precisa do Altar dos Guardiões nível ${cost.altar}`);
  pay(v, 'moon', cost.amount);
  v.state.heroes[id] = hero;
  if (cost.seconds === 0) hero.level = to;
  else hero.endsAt = now + cost.seconds * 1000;
}

export function buyTheme(v: Village, theme: ReinosThemeId): void {
  if (!v.state.themes.includes(theme)) {
    pay(v, 'crystals', REINOS_THEMES[theme].price);
    v.state.themes.push(theme);
  }
  v.state.theme = theme;
}
export const payShield = (v: Village) =>
  pay(v, 'crystals', REINOS_SHIELD_OFFER.price);
export const payClan = (v: Village, amount: number) => pay(v, 'amber', amount);

export function claimGoal(v: Village, id: string): void {
  const s = v.state;
  const groups = [
    { goals: REINOS_DAILY, counts: s.daily.counts, claimed: s.daily.claimed },
    {
      goals: REINOS_WEEKLY,
      counts: s.weekly.counts,
      claimed: s.weekly.claimed,
    },
    { goals: REINOS_ACHIEVEMENTS, counts: s.stats, claimed: s.achievements },
  ];
  for (const { goals, counts, claimed } of groups) {
    const goal = goals.find((g) => g.id === id);
    if (!goal) continue;
    if (claimed.includes(id)) fail('Recompensa já resgatada');
    if ((counts[goal.stat] ?? 0) < goal.goal) fail('Ainda falta um pouco');
    claimed.push(id);
    v.wallet.crystals += goal.crystals;
    v.xp += goal.xp;
    return;
  }
  throw new DomainError('NOT_FOUND', 'Missão não encontrada');
}

export function finishTutorial(v: Village): void {
  if (v.state.tutorialDone) return;
  v.state.tutorialDone = true;
  v.wallet.crystals += 50;
}

/** Heróis em condição de lutar: acordados, sem evoluir e descansados. */
export function readyHeroes(
  v: Village,
  now: number,
): Partial<Record<ReinosHeroId, number>> {
  const ready: Partial<Record<ReinosHeroId, number>> = {};
  for (const id of REINOS_HERO_IDS) {
    const h = v.state.heroes[id];
    if (h && h.level > 0 && h.endsAt === undefined && (h.readyAt ?? 0) <= now)
      ready[id] = h.level;
  }
  return ready;
}
