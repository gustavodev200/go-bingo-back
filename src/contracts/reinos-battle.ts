import {
  REINOS_BUILDINGS,
  REINOS_DEFENSES,
  REINOS_HERO_GROWTH,
  REINOS_HEROES,
  REINOS_HERO_IDS,
  REINOS_MAP,
  REINOS_SPAWNS,
  REINOS_SPELLS,
  REINOS_SPELL_IDS,
  REINOS_TROOP_GROWTH,
  REINOS_TROOP_IDS,
  REINOS_TROOPS,
  reinosBuildingHp,
  reinosGrow,
  reinosSpellPower,
  type ReinosBattleSetup,
  type ReinosBuildingType,
  type ReinosCommand,
  type ReinosDefenseSpec,
  type ReinosHeroId,
  type ReinosLoot,
  type ReinosSpawnId,
  type ReinosSpellId,
  type ReinosTroopId,
  type ReinosUnitSpec,
} from './reinos';

// ---------------------------------------------------------------------------
// Motor de batalha determinístico. Mesmo `setup` + mesmos comandos = mesmo
// resultado em qualquer máquina: o cliente roda para animar, o servidor roda
// para decidir. Por isso aqui só entram + - * / e Math.sqrt/floor/min/max
// (exatos no padrão IEEE). Nada de Math.random, sin, pow ou hypot.
// ---------------------------------------------------------------------------

export const REINOS_TICK_MS = 50;
export const REINOS_BATTLE_TICKS = 3600;
const N = REINOS_MAP;
const DT = REINOS_TICK_MS / 1000;
const HEDGE_COST = 90;
const AGGRO = 4.5;
const GARRISON_AGGRO = 8;
const STAR_PERCENTS = [40, 80] as const;

export type ReinosUnitKind = ReinosTroopId | ReinosHeroId | ReinosSpawnId;
export interface BattleBuildingState {
  type: ReinosBuildingType;
  level: number;
  x: number;
  y: number;
  size: number;
  cx: number;
  cy: number;
  hp: number;
  maxHp: number;
  loot: ReinosLoot | null;
  defense: ReinosDefenseSpec | null;
  damage: number;
  cooldown: number;
  target: BattleUnit | null;
}
export interface BattleUnit {
  id: number;
  kind: ReinosUnitKind;
  /** 0 = atacante, 1 = defensor da vila. */
  side: 0 | 1;
  spec: ReinosUnitSpec;
  hp: number;
  maxHp: number;
  damage: number;
  x: number;
  y: number;
  cooldown: number;
  building: BattleBuildingState | null;
  foe: BattleUnit | null;
  /** Calma de Rio até este tick. */
  calmUntil: number;
  rage: boolean;
  summonAt: number;
  /** Último golpe (tick), para animar. */
  hitAt: number;
  dirX: number;
}
export interface BattleZone {
  id: ReinosSpellId;
  x: number;
  y: number;
  until: number;
  power: number;
}
/** O que aconteceu no último tick, para sons e efeitos. */
export type BattleEvent =
  | {
      e: 'shot';
      by: ReinosBuildingType | ReinosUnitKind;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      air: boolean;
    }
  | { e: 'fall'; building: BattleBuildingState }
  | { e: 'die'; unit: BattleUnit }
  | { e: 'spell'; id: ReinosSpellId; x: number; y: number }
  | { e: 'ability'; unit: BattleUnit }
  | { e: 'star'; stars: number };

const dist2 = (ax: number, ay: number, bx: number, by: number) =>
  (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

/** Distância (ao quadrado) de um ponto à borda da construção. */
function toBuilding2(b: BattleBuildingState, x: number, y: number): number {
  const dx = Math.max(b.x - x, 0, x - b.x - b.size);
  const dy = Math.max(b.y - y, 0, y - b.y - b.size);
  return dx * dx + dy * dy;
}

/**
 * Casas onde dá para soltar tropas: ligadas à borda do mapa sem atravessar
 * cerca, e a pelo menos uma casa de qualquer construção.
 */
export function reinosDeployMask(
  buildings: readonly { type: ReinosBuildingType; x: number; y: number }[],
): Uint8Array {
  const near = new Uint8Array(N * N);
  const wall = new Uint8Array(N * N);
  for (const b of buildings) {
    const size = REINOS_BUILDINGS[b.type].size;
    const pad = b.type === 'hedge' ? 0 : 1;
    for (let y = b.y - pad; y < b.y + size + pad; y++)
      for (let x = b.x - pad; x < b.x + size + pad; x++)
        if (x >= 0 && y >= 0 && x < N && y < N) {
          near[y * N + x] = 1;
          if (b.type === 'hedge') wall[y * N + x] = 1;
        }
  }
  const mask = new Uint8Array(N * N);
  const seen = new Uint8Array(N * N);
  const stack: number[] = [];
  const push = (c: number) => {
    if (!seen[c] && !wall[c]) {
      seen[c] = 1;
      stack.push(c);
    }
  };
  for (let i = 0; i < N; i++) {
    push(i);
    push((N - 1) * N + i);
    push(i * N);
    push(i * N + N - 1);
  }
  while (stack.length > 0) {
    const c = stack.pop()!;
    if (!near[c]) mask[c] = 1;
    const x = c % N;
    if (x > 0) push(c - 1);
    if (x < N - 1) push(c + 1);
    if (c >= N) push(c - N);
    if (c < N * (N - 1)) push(c + N);
  }
  return mask;
}

/** Fila de prioridade de números: custo * 4096 + casa (ordem total, sem empate). */
class Heap {
  private readonly a: number[] = [];
  get size() {
    return this.a.length;
  }
  push(v: number) {
    const a = this.a;
    let i = a.length;
    a.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p] <= v) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = v;
  }
  pop(): number {
    const a = this.a;
    const top = a[0];
    const v = a.pop()!;
    const n = a.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && a[c + 1] < a[c]) c++;
        if (a[c] >= v) break;
        a[i] = a[c];
        i = c;
      }
      a[i] = v;
    }
    return top;
  }
}

export class ReinosBattleSim {
  tick = 0;
  ended = false;
  destruction = 0;
  stars = 0;
  readonly loot: ReinosLoot = { amber: 0, sap: 0, moon: 0 };
  readonly buildings: BattleBuildingState[] = [];
  units: BattleUnit[] = [];
  zones: BattleZone[] = [];
  events: BattleEvent[] = [];
  readonly army: Partial<Record<ReinosTroopId, number>>;
  readonly spells: Partial<Record<ReinosSpellId, number>>;
  readonly used: Partial<Record<ReinosTroopId, number>> = {};
  readonly usedSpells: Partial<Record<ReinosSpellId, number>> = {};
  /** Heróis ainda não soltos (nível). */
  readonly heroes: Partial<Record<ReinosHeroId, number>>;
  readonly heroUnits: Partial<Record<ReinosHeroId, BattleUnit>> = {};
  readonly abilityUsed: Partial<Record<ReinosHeroId, boolean>> = {};
  readonly deployMask: Uint8Array;

  private readonly pending: ReinosCommand[] = [];
  private readonly grid: (BattleBuildingState | null)[] = new Array<null>(
    N * N,
  ).fill(null);
  private fields = new Map<BattleBuildingState, [Int16Array?, Int16Array?]>();
  private nextId = 1;
  private readonly total: number;
  private fallen = 0;
  private garrisonOut = false;
  private readonly garrisonUnits: BattleUnit[] = [];

  constructor(private readonly setup: ReinosBattleSetup) {
    this.army = { ...setup.army };
    this.spells = { ...setup.spells };
    this.heroes = { ...setup.heroes };
    for (const b of setup.buildings) {
      const size = REINOS_BUILDINGS[b.type].size;
      const maxHp = reinosBuildingHp(b.type, b.level);
      const defense = b.level > 0 ? (REINOS_DEFENSES[b.type] ?? null) : null;
      const state: BattleBuildingState = {
        type: b.type,
        level: b.level,
        x: b.x,
        y: b.y,
        size,
        cx: b.x + size / 2,
        cy: b.y + size / 2,
        hp: maxHp,
        maxHp,
        loot: b.loot ?? null,
        defense,
        damage: defense
          ? reinosGrow(defense.damage, defense.growth, b.level)
          : 0,
        cooldown: 0,
        target: null,
      };
      this.buildings.push(state);
      for (let y = b.y; y < b.y + size; y++)
        for (let x = b.x; x < b.x + size; x++) this.grid[y * N + x] = state;
    }
    this.total = this.buildings.filter((b) => b.type !== 'hedge').length;
    this.deployMask = reinosDeployMask(setup.buildings);
    const altar = this.buildings.find((b) => b.type === 'altar');
    if (altar)
      REINOS_HERO_IDS.forEach((id, i) => {
        const level = setup.defenders[id];
        if (level)
          this.spawn(
            id,
            REINOS_HEROES[id],
            1,
            reinosGrow(1, REINOS_HERO_GROWTH, level),
            altar.cx - 1 + i * 2,
            altar.y + altar.size + 0.5,
          );
      });
  }

  /** Agenda um comando para o seu tick (o cliente usa `t = sim.tick`). */
  queue(command: ReinosCommand): void {
    this.pending.push(command);
  }

  canDeploy(x: number, y: number): boolean {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    return (
      cx >= 0 &&
      cy >= 0 &&
      cx < N &&
      cy < N &&
      this.deployMask[cy * N + cx] === 1
    );
  }

  /** Avança um tick. */
  step(): void {
    this.events = [];
    if (this.ended) return;
    while (this.pending.length > 0 && this.pending[0].t <= this.tick)
      this.apply(this.pending.shift()!);
    if (this.ended) return;
    this.stepZones();
    // Quem nasce neste tick (crias) só age no próximo.
    const acting = this.units.slice();
    for (const u of acting) if (u.hp > 0) this.stepUnit(u);
    for (const b of this.buildings)
      if (b.defense && b.hp > 0) this.stepDefense(b, b.defense);
    this.units = this.units.filter((u) => u.hp > 0);
    this.tick++;
    if (
      this.tick >= REINOS_BATTLE_TICKS ||
      this.fallen === this.total ||
      this.exhausted()
    )
      this.ended = true;
  }

  /** Roda até o fim (ou até `limit`) com os comandos já agendados. */
  run(limit = REINOS_BATTLE_TICKS): this {
    while (!this.ended && this.tick < limit) this.step();
    return this;
  }

  /** Nada mais pode causar dano: ninguém em campo nem na reserva. */
  private exhausted(): boolean {
    if (this.units.some((u) => u.side === 0 && u.spec.target !== 'ally'))
      return false;
    if (REINOS_TROOP_IDS.some((id) => (this.army[id] ?? 0) > 0)) return false;
    if (REINOS_HERO_IDS.some((id) => this.heroes[id])) return false;
    return !this.spells.raio;
  }

  private apply(c: ReinosCommand): void {
    if (c.k === 'end') {
      this.ended = true;
      return;
    }
    if (c.k === 'ability') {
      const unit = this.heroUnits[c.id];
      if (!unit || unit.hp <= 0 || this.abilityUsed[c.id]) return;
      this.abilityUsed[c.id] = true;
      this.events.push({ e: 'ability', unit });
      if (c.id === 'capivara') unit.calmUntil = this.tick + 120;
      else this.featherStorm(unit);
      return;
    }
    const x = c.x / 100;
    const y = c.y / 100;
    if (c.k === 'spell') {
      const left = this.spells[c.id] ?? 0;
      if (left < 1) return;
      this.spells[c.id] = left - 1;
      this.usedSpells[c.id] = (this.usedSpells[c.id] ?? 0) + 1;
      this.events.push({ e: 'spell', id: c.id, x, y });
      const spec = REINOS_SPELLS[c.id];
      const power = reinosSpellPower(c.id, this.setup.spellLevel);
      if (c.id === 'raio') this.blast(x, y, spec.radius, power, 0, true, 0);
      else
        this.zones.push({
          id: c.id,
          x,
          y,
          until: this.tick + spec.ticks,
          power,
        });
      return;
    }
    if (!this.canDeploy(x, y)) return;
    if (c.k === 'troop') {
      const left = this.army[c.id] ?? 0;
      if (left < 1) return;
      this.army[c.id] = left - 1;
      this.used[c.id] = (this.used[c.id] ?? 0) + 1;
      this.spawn(
        c.id,
        REINOS_TROOPS[c.id],
        0,
        reinosGrow(1, REINOS_TROOP_GROWTH, this.setup.troopLevels[c.id] ?? 1),
        x,
        y,
      );
      return;
    }
    const level = this.heroes[c.id];
    if (!level) return;
    delete this.heroes[c.id];
    this.heroUnits[c.id] = this.spawn(
      c.id,
      REINOS_HEROES[c.id],
      0,
      reinosGrow(1, REINOS_HERO_GROWTH, level),
      x,
      y,
    );
  }

  private spawn(
    kind: ReinosUnitKind,
    spec: ReinosUnitSpec,
    side: 0 | 1,
    power: number,
    x: number,
    y: number,
  ): BattleUnit {
    const hp = Math.round(spec.hp * power);
    const unit: BattleUnit = {
      id: this.nextId++,
      kind,
      side,
      spec,
      hp,
      maxHp: hp,
      damage: spec.damage * power,
      x,
      y,
      cooldown: 0,
      building: null,
      foe: null,
      calmUntil: 0,
      rage: false,
      summonAt: this.tick + 40,
      hitAt: -99,
      dirX: 1,
    };
    this.units.push(unit);
    return unit;
  }

  private stepZones(): void {
    for (const u of this.units) u.rage = false;
    this.zones = this.zones.filter((z) => z.until > this.tick);
    for (const z of this.zones) {
      const r = REINOS_SPELLS[z.id].radius;
      const pulse = z.id === 'chuva' && this.tick % 10 === 0;
      for (const u of this.units) {
        if (u.side !== 0 || dist2(u.x, u.y, z.x, z.y) > r * r) continue;
        if (z.id === 'tambor') u.rage = true;
        else if (pulse) u.hp = Math.min(u.maxHp, u.hp + z.power);
      }
    }
  }

  private featherStorm(unit: BattleUnit): void {
    const targets = this.buildings
      .filter((b) => b.hp > 0 && b.type !== 'hedge')
      .map((b, i) => ({ b, i, d: dist2(unit.x, unit.y, b.cx, b.cy) }))
      .sort((p, q) => p.d - q.d || p.i - q.i)
      .slice(0, 6);
    for (const { b } of targets) {
      this.shot(unit.kind, unit.x, unit.y, b.cx, b.cy, false);
      this.hurtBuilding(b, unit.damage * 4);
    }
  }

  // ----- Unidades -----------------------------------------------------------

  private stepUnit(u: BattleUnit): void {
    if (u.cooldown > 0) u.cooldown -= u.rage ? 1.5 : 1;
    if (u.spec.target === 'ally') return this.stepHealer(u);
    if (u.kind === 'morcega') this.summon(u);
    if (u.foe && u.foe.hp <= 0) u.foe = null;
    if ((this.tick + u.id) % 8 === 0 && u.spec.target === 'any')
      u.foe = this.nearestFoe(u, u.side === 1 ? GARRISON_AGGRO : AGGRO);
    if (u.foe) return this.chase(u, u.foe);
    if (u.side === 1) return;
    if (!u.building || u.building.hp <= 0) u.building = this.pickBuilding(u);
    const target = u.building;
    if (!target) return;
    const reach = u.spec.range * u.spec.range;
    if (toBuilding2(target, u.x, u.y) <= reach) return this.hit(u, target);
    if (u.spec.flying) return this.walk(u, target.cx, target.cy);

    const jump = u.kind === 'lobo';
    const cell = Math.floor(u.y) * N + Math.floor(u.x);
    const next = this.field(target, jump)[cell];
    if (next < 0) return this.walk(u, target.cx, target.cy);
    const block = this.grid[next];
    if (block && block !== target && block.type === 'hedge' && !jump) {
      if (toBuilding2(block, u.x, u.y) <= reach) return this.hit(u, block);
    }
    // Pequeno desvio por unidade para o bando não andar empilhado.
    const jx = (((u.id * 37) % 11) - 5) / 18;
    const jy = (((u.id * 53) % 11) - 5) / 18;
    this.walk(u, (next % N) + 0.5 + jx, Math.floor(next / N) + 0.5 + jy);
  }

  private walk(u: BattleUnit, x: number, y: number): void {
    const dx = x - u.x;
    const dy = y - u.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const step = u.spec.speed * (u.rage ? 1.5 : 1) * DT;
    // Direção na tela isométrica: x cresce para a direita, y para a esquerda.
    if (Math.abs(dx - dy) > 0.01) u.dirX = dx - dy > 0 ? 1 : -1;
    if (d <= step) {
      u.x = x;
      u.y = y;
    } else {
      u.x += (dx / d) * step;
      u.y += (dy / d) * step;
    }
    u.x = Math.min(N - 0.01, Math.max(0, u.x));
    u.y = Math.min(N - 0.01, Math.max(0, u.y));
  }

  private chase(u: BattleUnit, foe: BattleUnit): void {
    const reach = u.spec.range + 0.2;
    if (dist2(u.x, u.y, foe.x, foe.y) > reach * reach)
      return this.walk(u, foe.x, foe.y);
    if (u.cooldown > 0) return;
    u.cooldown = u.spec.every;
    u.hitAt = this.tick;
    const damage = u.damage * (u.rage ? REINOS_SPELLS.tambor.power : 1);
    this.shot(u.kind, u.x, u.y, foe.x, foe.y, foe.spec.flying);
    if (u.spec.splash > 0)
      this.splashUnits(
        foe.x,
        foe.y,
        u.spec.splash,
        damage,
        u.side === 0 ? 1 : 0,
        true,
        u.spec.hitsAir,
      );
    else this.hurtUnit(foe, damage);
  }

  private hit(u: BattleUnit, b: BattleBuildingState): void {
    if (u.cooldown > 0) return;
    u.cooldown = u.spec.every;
    u.hitAt = this.tick;
    let damage = u.damage * (u.rage ? REINOS_SPELLS.tambor.power : 1);
    if (
      u.kind === 'guaxinim' &&
      REINOS_BUILDINGS[b.type].category === 'resource'
    )
      damage *= 2;
    this.shot(u.kind, u.x, u.y, b.cx, b.cy, false);
    if (u.kind === 'caititu') {
      this.blast(b.cx, b.cy, u.spec.splash, damage, 0, false, 32);
      this.hurtUnit(u, u.maxHp * 9);
      return;
    }
    if (u.spec.splash > 0) {
      this.blast(b.cx, b.cy, u.spec.splash, damage, 0, false, 1, b);
    } else this.hurtBuilding(b, damage);
  }

  private stepHealer(u: BattleUnit): void {
    // Segue o guerreiro de terra mais próximo; entre os feridos, prefere os feridos.
    if (!u.foe || u.foe.hp <= 0 || (this.tick + u.id) % 20 === 0) {
      let best: BattleUnit | null = null;
      let bestScore = Infinity;
      for (const a of this.units) {
        if (a.side !== u.side || a.spec.flying || a.hp <= 0) continue;
        const score = dist2(u.x, u.y, a.x, a.y) + (a.hp < a.maxHp ? 0 : 10_000);
        if (score < bestScore) {
          bestScore = score;
          best = a;
        }
      }
      u.foe = best;
    }
    const ally = u.foe;
    if (!ally) return;
    if (dist2(u.x, u.y, ally.x, ally.y) > u.spec.range * u.spec.range)
      return this.walk(u, ally.x, ally.y);
    if (u.cooldown > 0 || ally.hp >= ally.maxHp) return;
    u.cooldown = u.spec.every;
    u.hitAt = this.tick;
    this.shot(u.kind, u.x, u.y, ally.x, ally.y, false);
    const r2 = u.spec.splash * u.spec.splash;
    for (const a of this.units)
      if (
        a.side === u.side &&
        !a.spec.flying &&
        a.hp > 0 &&
        dist2(a.x, a.y, ally.x, ally.y) <= r2
      )
        a.hp = Math.min(a.maxHp, a.hp + u.damage);
  }

  private summon(u: BattleUnit): void {
    if (this.tick < u.summonAt) return;
    const brood = this.units.filter(
      (o) => o.kind === 'morceguinho' && o.side === u.side,
    ).length;
    u.summonAt = this.tick + 130;
    if (brood >= 16) return;
    const power = u.maxHp / u.spec.hp;
    for (let i = 0; i < 3; i++)
      this.spawn(
        'morceguinho',
        REINOS_SPAWNS.morceguinho,
        u.side,
        power,
        Math.min(N - 0.5, Math.max(0.5, u.x + (i - 1) * 0.8)),
        Math.min(N - 0.5, Math.max(0.5, u.y + (i === 1 ? 0.8 : -0.4))),
      );
  }

  private nearestFoe(u: BattleUnit, radius: number): BattleUnit | null {
    let best: BattleUnit | null = null;
    let bestD = radius * radius;
    for (const o of this.units) {
      if (o.side === u.side || o.hp <= 0) continue;
      if (o.spec.flying && !u.spec.hitsAir) continue;
      const d = dist2(u.x, u.y, o.x, o.y);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  private pickBuilding(u: BattleUnit): BattleBuildingState | null {
    const want = u.spec.target;
    let best: BattleBuildingState | null = null;
    let bestD = Infinity;
    let any: BattleBuildingState | null = null;
    let anyD = Infinity;
    for (const b of this.buildings) {
      if (b.hp <= 0) continue;
      const d = dist2(u.x, u.y, b.cx, b.cy);
      const category = REINOS_BUILDINGS[b.type].category;
      if (category !== 'wall' && d < anyD) {
        anyD = d;
        any = b;
      }
      if (category === want && d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best ?? any;
  }

  /** Campo de fluxo até a construção: para cada casa, a próxima casa do caminho mais barato. */
  private field(target: BattleBuildingState, jump: boolean): Int16Array {
    let pair = this.fields.get(target);
    if (!pair) this.fields.set(target, (pair = []));
    const slot = jump ? 1 : 0;
    const cached = pair[slot];
    if (cached) return cached;
    const next = new Int16Array(N * N).fill(-1);
    const cost = new Int32Array(N * N).fill(1 << 30);
    const heap = new Heap();
    for (let y = target.y; y < target.y + target.size; y++)
      for (let x = target.x; x < target.x + target.size; x++) {
        cost[y * N + x] = 0;
        heap.push(y * N + x);
      }
    while (heap.size > 0) {
      const v = heap.pop();
      const c = v % 4096;
      const base = Math.floor(v / 4096);
      if (base > cost[c]) continue;
      const cx = c % N;
      const cy = Math.floor(c / N);
      // Entrar em `c` custa mais se houver cerca nela.
      const here = this.grid[c];
      const enter =
        here && here !== target && here.type === 'hedge' && !jump
          ? HEDGE_COST
          : 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= N || y >= N) continue;
          const o = y * N + x;
          const b = this.grid[o];
          if (b && b !== target && b.type !== 'hedge') continue;
          if (dx !== 0 && dy !== 0) {
            // Sem cortar quina de cerca ou construção.
            const p = this.grid[cy * N + x];
            const q = this.grid[y * N + cx];
            if ((p && p !== target) || (q && q !== target)) continue;
          }
          const total = base + enter + (dx !== 0 && dy !== 0 ? 14 : 10);
          if (total < cost[o]) {
            cost[o] = total;
            next[o] = c;
            heap.push(total * 4096 + o);
          }
        }
    }
    pair[slot] = next;
    return next;
  }

  // ----- Defesas ------------------------------------------------------------

  private stepDefense(b: BattleBuildingState, spec: ReinosDefenseSpec): void {
    if (b.cooldown > 0) b.cooldown--;
    const r2 = spec.range * spec.range;
    const inRange = (u: BattleUnit) =>
      u.hp > 0 && dist2(u.x, u.y, b.cx, b.cy) <= r2;
    const lure = this.heroUnits.capivara;
    const lured =
      lure !== undefined &&
      lure.calmUntil > this.tick &&
      spec.ground &&
      inRange(lure);
    if (lured) b.target = lure;
    else if (!b.target || !inRange(b.target)) {
      b.target = null;
      if ((this.tick + b.x) % 4 !== 0) return;
      let bestD = r2;
      for (const u of this.units) {
        if (u.side !== 0 || u.hp <= 0) continue;
        if (u.spec.flying ? !spec.air : !spec.ground) continue;
        const d = dist2(u.x, u.y, b.cx, b.cy);
        if (d <= bestD) {
          bestD = d;
          b.target = u;
        }
      }
    }
    const target = b.target;
    if (!target || b.cooldown > 0) return;
    b.cooldown = spec.every;
    this.shot(b.type, b.cx, b.cy, target.x, target.y, target.spec.flying);
    if (spec.splash > 0)
      this.splashUnits(
        target.x,
        target.y,
        spec.splash,
        b.damage,
        0,
        spec.ground,
        spec.air,
      );
    else this.hurtUnit(target, b.damage);
  }

  private releaseGarrison(): void {
    if (this.garrisonOut) return;
    this.garrisonOut = true;
    const house = this.buildings.find((b) => b.type === 'ally_house');
    if (!house || house.hp <= 0) return;
    this.setup.garrison.forEach((g, i) => {
      const unit = this.spawn(
        g.troop,
        REINOS_TROOPS[g.troop],
        1,
        reinosGrow(1, REINOS_TROOP_GROWTH, g.level),
        house.x + (i % 4),
        house.y + house.size + 0.4 + Math.floor(i / 4) * 0.4,
      );
      this.garrisonUnits.push(unit);
    });
  }

  /** Aliados da Casa da Aliança que sobreviveram (ou nem precisaram sair). */
  garrisonLeft(): ReinosBattleSetup['garrison'] {
    if (this.garrisonUnits.length === 0) return this.setup.garrison;
    return this.setup.garrison.filter((_, i) => this.garrisonUnits[i].hp > 0);
  }

  // ----- Dano ---------------------------------------------------------------

  private shot(
    by: ReinosBuildingType | ReinosUnitKind,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    air: boolean,
  ): void {
    this.events.push({ e: 'shot', by, x0, y0, x1, y1, air });
  }

  /**
   * Explosão do atacante (lado 0). `hedge` multiplica o dano nas cercas
   * (0 = não atinge); `main` leva dano cheio mesmo sendo grande.
   */
  private blast(
    x: number,
    y: number,
    radius: number,
    damage: number,
    _side: 0,
    hitsUnits: boolean,
    hedge: number,
    main?: BattleBuildingState,
  ): void {
    const r2 = radius * radius;
    for (const b of this.buildings) {
      if (b.hp <= 0) continue;
      if (b !== main && toBuilding2(b, x, y) > r2) continue;
      if (b.type === 'hedge') {
        if (hedge > 0) this.hurtBuilding(b, damage * hedge);
      } else this.hurtBuilding(b, b === main || !main ? damage : damage * 0.4);
    }
    if (hitsUnits) this.splashUnits(x, y, radius, damage, 1, true, true);
  }

  private splashUnits(
    x: number,
    y: number,
    radius: number,
    damage: number,
    side: 0 | 1,
    ground: boolean,
    air: boolean,
  ): void {
    const r2 = radius * radius;
    for (const u of this.units.slice())
      if (
        u.side === side &&
        u.hp > 0 &&
        (u.spec.flying ? air : ground) &&
        dist2(u.x, u.y, x, y) <= r2
      )
        this.hurtUnit(u, damage);
  }

  private hurtUnit(u: BattleUnit, damage: number): void {
    if (u.hp <= 0) return;
    u.hp -= u.calmUntil > this.tick ? damage / 3 : damage;
    if (u.hp > 0) return;
    u.hp = 0;
    this.events.push({ e: 'die', unit: u });
    if (u.kind === 'jabuti')
      for (const side of [-0.6, 0.6])
        this.spawn(
          'jabutinho',
          REINOS_SPAWNS.jabutinho,
          u.side,
          u.maxHp / u.spec.hp,
          Math.min(N - 0.5, Math.max(0.5, u.x + side)),
          u.y,
        );
  }

  private hurtBuilding(b: BattleBuildingState, damage: number): void {
    if (b.hp <= 0) return;
    if (b.type !== 'hedge') this.releaseGarrison();
    b.hp -= damage;
    if (b.hp > 0) return;
    b.hp = 0;
    this.events.push({ e: 'fall', building: b });
    for (let y = b.y; y < b.y + b.size; y++)
      for (let x = b.x; x < b.x + b.size; x++) this.grid[y * N + x] = null;
    this.fields = new Map();
    if (b.type === 'hedge') return;
    this.fallen++;
    if (b.loot) {
      this.loot.amber += b.loot.amber;
      this.loot.sap += b.loot.sap;
      this.loot.moon += b.loot.moon;
    }
    this.destruction = Math.floor((this.fallen * 100) / this.total);
    const tree = this.buildings.find((o) => o.type === 'tree');
    const stars =
      STAR_PERCENTS.filter((p) => this.destruction >= p).length +
      (tree && tree.hp <= 0 ? 1 : 0);
    if (stars > this.stars) {
      this.stars = stars;
      this.events.push({ e: 'star', stars });
    }
  }

  /** Fração de vida perdida por herói solto (para o descanso). */
  heroWounds(): Partial<Record<ReinosHeroId, number>> {
    const wounds: Partial<Record<ReinosHeroId, number>> = {};
    for (const id of REINOS_HERO_IDS) {
      const u = this.heroUnits[id];
      if (u) wounds[id] = 1 - u.hp / u.maxHp;
    }
    return wounds;
  }

  spellsLeft(): number {
    return REINOS_SPELL_IDS.reduce((n, id) => n + (this.spells[id] ?? 0), 0);
  }
}
