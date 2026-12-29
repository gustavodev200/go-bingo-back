import {
  TIJO_BOXES,
  TIJO_HALF_X,
  TIJO_HALF_Z,
  type TijoBox,
} from './tijolada-map';
import {
  TIJO_GEAR,
  TIJO_KNIFE,
  TIJO_KNIFE_RANGE,
  TIJO_START_PISTOL,
  TIJO_WEAPONS,
  TIJO_WEAPON_INDEX,
  tijoPrice,
  type TijoGrenade,
  type TijoWeapon,
} from './tijolada-items';

// Simulação de um jogador. O servidor é a autoridade; o front roda o mesmo código para prever o próprio boneco.

export const TIJO_TICK_RATE = 30;
export const TIJO_TICK_MS = 1000 / TIJO_TICK_RATE;
export const TIJO_DT = 1 / TIJO_TICK_RATE;

export const TIJO_RADIUS = 0.32;
export const TIJO_HEIGHT = 1.8;
export const TIJO_HEIGHT_CROUCH = 1.3;
export const TIJO_EYE = 1.62;
export const TIJO_EYE_CROUCH = 1.12;
export const TIJO_STEP = 0.55;
export const TIJO_SPEED = 5.4;
export const TIJO_GRAVITY = 19;
export const TIJO_JUMP = 6.4;
/** Tempo para sacar a arma depois de trocar. */
export const TIJO_DRAW = 0.45;

export const TijoBit = {
  JUMP: 1,
  CROUCH: 2,
  WALK: 4,
  FIRE: 8,
  RELOAD: 16,
  ZOOM: 32,
} as const;

/** 0 principal, 1 pistola, 2 faca, 3 granada, 4 clarão, 5 fumaça. */
export const TIJO_SLOTS = 6;
export const TIJO_GRENADE_SLOT: Record<number, TijoGrenade> = {
  3: 'he',
  4: 'flash',
  5: 'smoke',
};

export interface TijoCommand {
  /** Sequência do cliente; também semeia o espalhamento do tiro. */
  s: number;
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  b: number;
  /** Slot que o jogador quer na mão. */
  w: number;
}

/** Só números, para viajar compacto e ser repetido na previsão. */
export interface TijoBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ground: number;
  /** 0 em pé, 1 agachado (transição suave). */
  crouch: number;
  /** Lentidão depois de levar tiro, 0 a 1. */
  slow: number;
  slot: number;
  /** Índice em TIJO_WEAPONS; -1 = sem arma principal. */
  primary: number;
  pistol: number;
  ammo0: number;
  res0: number;
  ammo1: number;
  res1: number;
  he: number;
  flash: number;
  smoke: number;
  /** Segundos até poder atirar. */
  cd: number;
  /** Segundos que faltam da recarga (0 = não está recarregando). */
  reload: number;
  /** Tiros acumulados: controla a subida da mira. */
  heat: number;
  /** Gatilho segurado no passo anterior. */
  trig: number;
  zoom: number;
}

export const TIJO_BODY_KEYS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz', 'ground', 'crouch', 'slow', 'slot', 'primary', 'pistol',
  'ammo0', 'res0', 'ammo1', 'res1', 'he', 'flash', 'smoke', 'cd', 'reload', 'heat', 'trig', 'zoom',
] as const satisfies readonly (keyof TijoBody)[]; // prettier-ignore

export const tijoPack = (b: TijoBody): number[] =>
  TIJO_BODY_KEYS.map((k) => Math.round(b[k] * 1e4) / 1e4);
export function tijoUnpack(a: readonly number[]): TijoBody {
  const out = {} as TijoBody;
  TIJO_BODY_KEYS.forEach((k, i) => (out[k] = a[i]));
  return out;
}

export function tijoNewBody(x = 0, z = 0): TijoBody {
  return {
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    ground: 1,
    crouch: 0,
    slow: 0,
    slot: 1,
    primary: -1,
    pistol: TIJO_START_PISTOL,
    ammo0: 0,
    res0: 0,
    ammo1: TIJO_WEAPONS[TIJO_START_PISTOL].mag,
    res1: TIJO_WEAPONS[TIJO_START_PISTOL].reserve,
    he: 0,
    flash: 0,
    smoke: 0,
    cd: 0,
    reload: 0,
    heat: 0,
    trig: 0,
    zoom: 0,
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const tijoHeight = (crouch: number) =>
  lerp(TIJO_HEIGHT, TIJO_HEIGHT_CROUCH, crouch);
export const tijoEye = (crouch: number) =>
  lerp(TIJO_EYE, TIJO_EYE_CROUCH, crouch);

/** Direção da mira. Yaw 0 olha para -Z; pitch positivo olha para cima. */
export function tijoDir(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch);
  return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}

/** Arma na mão, ou null com granada. */
export function tijoHeld(b: TijoBody): TijoWeapon | null {
  const i = tijoHeldIndex(b);
  return i < 0 ? null : TIJO_WEAPONS[i];
}
/** Índice da arma na mão; granadas são -2 (granada), -3 (clarão) e -4 (fumaça). */
export function tijoHeldIndex(b: TijoBody): number {
  if (b.slot === 0) return b.primary;
  if (b.slot === 1) return b.pistol;
  if (b.slot === 2) return TIJO_KNIFE;
  return 1 - b.slot;
}

export function tijoHas(b: TijoBody, slot: number): boolean {
  if (slot === 0) return b.primary >= 0;
  if (slot === 3) return b.he > 0;
  if (slot === 4) return b.flash > 0;
  if (slot === 5) return b.smoke > 0;
  return slot === 1 || slot === 2;
}

// ---------------------------------------------------------------------------
// Movimento
// ---------------------------------------------------------------------------

const R = TIJO_RADIUS;
const EPS = 1e-4;

/** Caixas perto de cada metro quadrado do mapa: colisão só olha as vizinhas. */
const GRID_X = Math.ceil(TIJO_HALF_X) + 1;
const GRID_Z = Math.ceil(TIJO_HALF_Z) + 1;
const NEAR: TijoBox[][] = Array.from(
  { length: GRID_X * 2 * GRID_Z * 2 },
  (_, i) => {
    const x = (i % (GRID_X * 2)) - GRID_X;
    const z = Math.floor(i / (GRID_X * 2)) - GRID_Z;
    return TIJO_BOXES.filter((b) => b.x0 < x + 1.5 && b.x1 > x - 0.5 && b.z0 < z + 1.5 && b.z1 > z - 0.5); // prettier-ignore
  },
);
function near(x: number, z: number): readonly TijoBox[] {
  const i = Math.floor(z + GRID_Z) * GRID_X * 2 + Math.floor(x + GRID_X);
  return NEAR[i] ?? TIJO_BOXES;
}

function hits(x: number, y: number, z: number, h: number): TijoBox | null {
  for (const b of near(x, z))
    if (x + R > b.x0 + EPS && x - R < b.x1 - EPS && z + R > b.z0 + EPS && z - R < b.z1 - EPS && y < b.y1 - EPS && y + h > b.y0 + EPS) return b; // prettier-ignore
  return null;
}

/** Topo mais alto sob os pés, até `drop` abaixo de `y`. */
function support(x: number, y: number, z: number, drop: number): number | null {
  let best: number | null = null;
  for (const b of near(x, z))
    if (x + R > b.x0 + EPS && x - R < b.x1 - EPS && z + R > b.z0 + EPS && z - R < b.z1 - EPS && b.y1 <= y + EPS && b.y1 >= y - drop && (best === null || b.y1 > best)) best = b.y1; // prettier-ignore
  return best;
}

function slide(p: TijoBody, axis: 'x' | 'z', d: number, h: number): void {
  if (!d) return;
  p[axis] += d;
  // Várias caixas podem encostar no mesmo passo.
  for (let i = 0; i < 4; i++) {
    const b = hits(p.x, p.y, p.z, h);
    if (!b) return;
    if (p.ground && b.y1 - p.y <= TIJO_STEP && !hits(p.x, b.y1, p.z, h)) {
      p.y = b.y1;
      return;
    }
    p[axis] = d > 0 ? b[`${axis}0`] - R : b[`${axis}1`] + R;
    if (axis === 'x') p.vx = 0;
    else p.vz = 0;
  }
}

/** Um passo de movimento. `frozen` = contagem: só olha em volta. */
export function tijoMove(p: TijoBody, c: TijoCommand, frozen = false): void {
  const dt = TIJO_DT;
  const target = c.b & TijoBit.CROUCH ? 1 : 0;
  p.crouch += Math.sign(target - p.crouch) * Math.min(Math.abs(target - p.crouch), dt * 7); // prettier-ignore
  p.slow = Math.max(0, p.slow - dt * 1.8);
  const h = tijoHeight(p.crouch);

  const len = Math.hypot(c.mx, c.mz);
  const k = frozen ? 0 : len > 1 ? 1 / len : 1;
  const sin = Math.sin(c.yaw);
  const cos = Math.cos(c.yaw);
  let speed = TIJO_SPEED * (tijoHeld(p)?.speed ?? 0.97) * (1 - 0.45 * p.slow);
  if (p.zoom) speed *= 0.55;
  if (c.b & TijoBit.WALK) speed *= 0.52;
  if (p.ground) speed *= 1 - 0.58 * p.crouch;
  const wx = (cos * c.mx - sin * c.mz) * k * speed;
  const wz = (-sin * c.mx - cos * c.mz) * k * speed;
  // No chão responde na hora; no ar só corrige um pouco.
  const grip = Math.min(1, dt * (p.ground ? 13 : 2.2));
  p.vx += (wx - p.vx) * grip;
  p.vz += (wz - p.vz) * grip;

  const walked = p.ground === 1;
  let jumped = false;
  if (!frozen && p.ground && c.b & TijoBit.JUMP) {
    p.vy = TIJO_JUMP;
    p.ground = 0;
    jumped = true;
  }
  slide(p, 'x', p.vx * dt, h);
  slide(p, 'z', p.vz * dt, h);

  p.vy -= TIJO_GRAVITY * dt;
  const from = p.y;
  p.y += p.vy * dt;
  p.ground = 0;
  const floor = p.vy <= 0 ? support(p.x, from, p.z, from - p.y + EPS) : null;
  if (floor !== null) {
    p.y = floor;
    p.vy = 0;
    p.ground = 1;
  } else if (p.vy > 0) {
    const roof = hits(p.x, p.y, p.z, h);
    if (roof) {
      p.y = roof.y0 - h;
      p.vy = 0;
    }
  } else if (walked && !jumped) {
    // Descer escada sem ficar quicando.
    const stair = support(p.x, from, p.z, TIJO_STEP);
    if (stair !== null) {
      p.y = stair;
      p.vy = 0;
      p.ground = 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Armas
// ---------------------------------------------------------------------------

export type TijoAction =
  | { k: 'shot'; weapon: number; heat: number }
  | { k: 'throw'; grenade: TijoGrenade }
  | { k: 'reload' }
  | { k: 'empty' };

/** Subida da mira acumulada: [yaw, pitch] a somar no ponto para onde a câmera olha. */
export function tijoPunch(
  w: TijoWeapon | null,
  heat: number,
): [number, number] {
  if (!w || heat <= 0) return [0, 0];
  const n = Math.min(heat, 14);
  const pitch = w.kick * (n < 7 ? n : 7 + (n - 7) * 0.25);
  const yaw = w.kick * 1.6 * Math.sin(n * 0.75) * Math.min(1, n / 5);
  return [yaw, pitch];
}

/** Abertura atual em radianos: também desenha a mira. */
export function tijoSpread(p: TijoBody, heat = p.heat): number {
  const w = tijoHeld(p);
  if (!w) return 0.01;
  const speed = Math.hypot(p.vx, p.vz) / TIJO_SPEED;
  // Andando devagar ou agachado continua preciso.
  const moving = Math.max(0, speed - 0.3) / 0.7;
  let s = w.spread + w.moveSpread * Math.min(1, moving) + (p.ground ? 0 : 0.07);
  if (w.pellets === 1) s += w.spread * Math.min(heat, 10) * 0.18;
  if (w.kind === 'sniper' && !p.zoom) s += 0.07;
  if (p.zoom && w.kind === 'rifle') s *= 0.7;
  return s * (1 - 0.3 * p.crouch);
}

/** Ruído repetível: servidor e front abrem o tiro do mesmo jeito. */
function noise(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Direções de cada projétil de um disparo. */
export function tijoShotDirs(
  p: TijoBody,
  c: Pick<TijoCommand, 'yaw' | 'pitch' | 's'>,
  weapon: number,
  heat: number,
  seat: number,
): [number, number, number][] {
  const w = TIJO_WEAPONS[weapon];
  const [py, pp] = tijoPunch(w, heat);
  const spread = tijoSpread(p, heat);
  return Array.from({ length: w.pellets }, (_, i) => {
    const angle = noise(c.s, seat + 1, i * 2 + 1) * Math.PI * 2;
    const r = Math.sqrt(noise(c.s, seat + 1, i * 2 + 2)) * spread;
    return tijoDir(
      c.yaw + py + Math.cos(angle) * r,
      c.pitch + pp + Math.sin(angle) * r,
    );
  });
}

/** Um passo do que está na mão: troca, recarga, tiro e arremesso. */
export function tijoArm(
  p: TijoBody,
  c: TijoCommand,
  frozen = false,
): TijoAction[] {
  const dt = TIJO_DT;
  const out: TijoAction[] = [];
  p.cd = Math.max(p.cd - dt, -dt);

  if (c.w !== p.slot && tijoHas(p, c.w)) {
    p.slot = c.w;
    p.cd = TIJO_DRAW;
    p.reload = 0;
    p.heat = 0;
    p.zoom = 0;
  }
  const w = tijoHeld(p);
  const trigger = !frozen && (c.b & TijoBit.FIRE) !== 0;
  const pulled = trigger && !p.trig;
  p.trig = trigger ? 1 : 0;

  if (!w) {
    p.zoom = 0;
    if (pulled && p.cd <= 0) {
      const grenade = TIJO_GRENADE_SLOT[p.slot];
      p[grenade]--;
      p.slot = p.primary >= 0 ? 0 : 1;
      p.cd = 0.7;
      out.push({ k: 'throw', grenade });
    }
    return out;
  }

  const long = p.slot === 0;
  const ammo = long ? 'ammo0' : 'ammo1';
  const res = long ? 'res0' : 'res1';
  const melee = w.kind === 'knife';

  if (p.reload > 0) {
    p.reload = Math.max(0, p.reload - dt);
    if (p.reload === 0) {
      const n = Math.min(w.mag - p[ammo], p[res]);
      p[ammo] += n;
      p[res] -= n;
    }
  }
  p.zoom = w.scope && c.b & TijoBit.ZOOM && p.reload === 0 ? 1 : 0;

  const wantsReload = (c.b & TijoBit.RELOAD) !== 0 || (!melee && p[ammo] === 0);
  if (
    !melee &&
    wantsReload &&
    p.reload === 0 &&
    p.cd <= 0 &&
    p[res] > 0 &&
    p[ammo] < w.mag
  ) {
    // prettier-ignore
    p.reload = w.reload;
    p.heat = 0;
    p.zoom = 0;
    out.push({ k: 'reload' });
  }

  if (p.cd <= 0) p.heat = Math.max(0, p.heat - dt * 14);
  if (!trigger || p.cd > 0 || p.reload > 0 || !(w.auto || pulled)) {
    // Clique durante a espera de arma semiautomática conta assim que ela liberar.
    if (pulled && !w.auto && p.cd > 0 && p.cd < 0.12) p.trig = 0;
    return out;
  }
  if (!melee && p[ammo] === 0) {
    if (pulled) out.push({ k: 'empty' });
    return out;
  }
  if (!melee) p[ammo]--;
  p.cd += 60 / w.rpm;
  out.push({ k: 'shot', weapon: tijoHeldIndex(p), heat: p.heat });
  if (!melee) p.heat += 1;
  return out;
}

// ---------------------------------------------------------------------------
// Tiros
// ---------------------------------------------------------------------------

type Vec = readonly [number, number, number];

/** Eixo da face atingida no último rayBox que acertou (evita criar objeto por caixa). */
let rayAxis = 0;
/** Distância até a caixa ao longo do raio, ou -1. `d` não precisa ser unitário. */
function rayBox(
  o: Vec,
  d: Vec,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  max: number,
): number {
  // prettier-ignore
  let near = 0;
  let far = max;
  let axis = 1;
  for (let i = 0; i < 3; i++) {
    const lo = i === 0 ? x0 : i === 1 ? y0 : z0;
    const hi = i === 0 ? x1 : i === 1 ? y1 : z1;
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < lo || o[i] > hi) return -1;
      continue;
    }
    const a = (lo - o[i]) / d[i];
    const b = (hi - o[i]) / d[i];
    const enter = a < b ? a : b;
    const leave = a < b ? b : a;
    if (enter > near) {
      near = enter;
      axis = i;
    }
    if (leave < far) far = leave;
    if (near > far) return -1;
  }
  rayAxis = axis;
  return near;
}

/** Primeira parede no caminho: distância (até `max`) e eixo da face atingida. */
export function tijoRayWorld(
  o: Vec,
  d: Vec,
  max: number,
): { t: number; axis: number | null } {
  // prettier-ignore
  let t = max;
  let axis: number | null = null;
  for (const b of TIJO_BOXES) {
    const hit = rayBox(o, d, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1, t);
    if (hit < 0 || hit >= t) continue;
    t = hit;
    axis = rayAxis;
  }
  return { t, axis };
}

/** Nenhuma parede entre os dois pontos. */
export function tijoSees(a: Vec, b: Vec): boolean {
  const d: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  for (const w of TIJO_BOXES)
    if (rayBox(a, d, w.x0, w.y0, w.z0, w.x1, w.y1, w.z1, 1) >= 0) return false;
  return true;
}

export type TijoPart = 'head' | 'body' | 'legs';

/** Onde o raio acerta um boneco, ou null. */
export function tijoRayBody(
  o: Vec,
  d: Vec,
  t: { x: number; y: number; z: number; crouch: number },
): { t: number; part: TijoPart } | null {
  // prettier-ignore
  const h = tijoHeight(t.crouch);
  const neck = t.y + h - 0.44;
  const hip = t.y + h * 0.4;
  let best: { t: number; part: TijoPart } | null = null;
  const test = (part: TijoPart, r: number, y0: number, y1: number) => {
    const hit = rayBox(o, d, t.x - r, y0, t.z - r, t.x + r, y1, t.z + r, Infinity); // prettier-ignore
    if (hit >= 0 && (!best || hit < best.t)) best = { t: hit, part };
  };
  test('head', 0.2, neck, t.y + h + 0.04);
  test('body', 0.32, hip, neck);
  test('legs', 0.27, t.y, hip);
  return best;
}

/** Dano final: distância, parte do corpo e colete. Devolve também quanto o colete gastou. */
export function tijoDamage(
  weapon: number,
  dist: number,
  part: TijoPart,
  armor: number,
  helmet: boolean,
): { hp: number; armor: number } {
  const w = TIJO_WEAPONS[weapon];
  let dmg = w.dmg * Math.pow(w.falloff, dist / 10);
  if (part === 'head') dmg *= w.head;
  if (part === 'legs') dmg *= 0.75;
  const covered = armor > 0 && (part === 'body' || (part === 'head' && helmet));
  if (!covered) return { hp: dmg, armor: 0 };
  const through = dmg * w.pen;
  return { hp: through, armor: Math.min(armor, (dmg - through) * 0.5) };
}

export const TIJO_MAX_RANGE = 80;
export const tijoRange = (weapon: number) =>
  TIJO_WEAPONS[weapon].kind === 'knife' ? TIJO_KNIFE_RANGE : TIJO_MAX_RANGE;

// ---------------------------------------------------------------------------
// Granadas
// ---------------------------------------------------------------------------

export interface TijoProjectile {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/** Um passo do arremesso: cai, quica nas caixas e perde força. */
export function tijoFly(g: TijoProjectile): void {
  const r = 0.1;
  g.vy -= 14 * TIJO_DT;
  for (const axis of ['x', 'y', 'z'] as const) {
    const v = axis === 'x' ? 'vx' : axis === 'y' ? 'vy' : 'vz';
    const before = g[axis];
    g[axis] += g[v] * TIJO_DT;
    const inside = near(g.x, g.z).some((b) => g.x > b.x0 - r && g.x < b.x1 + r && g.y > b.y0 - r && g.y < b.y1 + r && g.z > b.z0 - r && g.z < b.z1 + r); // prettier-ignore
    if (!inside) continue;
    g[axis] = before;
    g[v] *= -0.42;
    if (axis === 'y') {
      g.vx *= 0.72;
      g.vz *= 0.72;
    }
  }
}

// ---------------------------------------------------------------------------
// Loja
// ---------------------------------------------------------------------------

export interface TijoWallet {
  body: TijoBody;
  money: number;
  armor: number;
  helmet: boolean;
}

/** Por que não dá para comprar agora, ou null. O menu usa a mesma regra do servidor. */
export function tijoBuyProblem(w: TijoWallet, id: string): string | null {
  const weapon = TIJO_WEAPON_INDEX[id];
  const gear = TIJO_GEAR.some((g) => g.id === id);
  if ((weapon === undefined || TIJO_WEAPONS[weapon].price === 0) && !gear)
    return 'Item desconhecido';
  if (
    weapon !== undefined &&
    (w.body.primary === weapon || w.body.pistol === weapon)
  )
    // prettier-ignore
    return 'Você já tem';
  if (id === 'colete' && w.armor >= 100) return 'Você já tem';
  if (id === 'capacete' && w.armor >= 100 && w.helmet) return 'Você já tem';
  if ((id === 'he' || id === 'flash' || id === 'smoke') && w.body[id] > 0)
    return 'Você já tem';
  return w.money < tijoPrice(id) ? 'Falta dinheiro' : null;
}

/** Compra na hora: paga, entrega e já saca a arma nova. */
export function tijoBuy(w: TijoWallet, id: string): string | null {
  const problem = tijoBuyProblem(w, id);
  if (problem) return problem;
  w.money -= tijoPrice(id);
  const index = TIJO_WEAPON_INDEX[id];
  const b = w.body;
  if (index !== undefined) {
    const def = TIJO_WEAPONS[index];
    const slot = def.kind === 'pistol' ? 1 : 0;
    if (slot) {
      b.pistol = index;
      b.ammo1 = def.mag;
      b.res1 = def.reserve;
    } else {
      b.primary = index;
      b.ammo0 = def.mag;
      b.res0 = def.reserve;
    }
    if (slot === 0 || b.primary < 0) b.slot = slot;
    b.cd = TIJO_DRAW;
    b.reload = 0;
    b.heat = 0;
    b.zoom = 0;
  } else if (id === 'colete' || id === 'capacete') {
    w.armor = 100;
    if (id === 'capacete') w.helmet = true;
  } else b[id as TijoGrenade] = 1;
  return null;
}
