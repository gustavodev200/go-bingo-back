// Arsenal da Tijolada: tabela de balanceamento usada pelo servidor, pela previsão do front e pelo menu de compra.

export type TijoKind =
  'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper' | 'heavy' | 'knife';

export interface TijoWeapon {
  id: string;
  name: string;
  kind: TijoKind;
  price: number;
  /** Dano por projétil no peito, à queima-roupa. */
  dmg: number;
  /** Multiplicador na cabeça. */
  head: number;
  /** Quanto do dano passa pelo colete (0 a 1). */
  pen: number;
  /** Quanto sobra do dano a cada 10 m. */
  falloff: number;
  rpm: number;
  auto: boolean;
  mag: number;
  reserve: number;
  /** Segundos para recarregar. */
  reload: number;
  pellets: number;
  /** Abertura do tiro parado, em radianos. */
  spread: number;
  /** Abertura somada correndo na velocidade máxima. */
  moveSpread: number;
  /** Subida da mira por tiro, em radianos. */
  kick: number;
  /** Velocidade de quem carrega (1 = faca na mão). */
  speed: number;
  /** Campo de visão com a luneta, em graus (0 = sem luneta). */
  scope: number;
  /** Dinheiro por eliminação. */
  reward: number;
}

/** A ordem é o índice que viaja nos quadros: novos itens entram no fim. */
export const TIJO_WEAPONS: readonly TijoWeapon[] = [
  { id: 'faca', name: 'Faca', kind: 'knife', price: 0, dmg: 40, head: 1.5, pen: 0.85, falloff: 1, rpm: 110, auto: true, mag: 0, reserve: 0, reload: 0, pellets: 1, spread: 0, moveSpread: 0, kick: 0, speed: 1, scope: 0, reward: 1200 },
  { id: 'pino', name: 'Pino 9', kind: 'pistol', price: 0, dmg: 28, head: 3.6, pen: 0.55, falloff: 0.88, rpm: 380, auto: false, mag: 15, reserve: 90, reload: 1.7, pellets: 1, spread: 0.006, moveSpread: 0.022, kick: 0.013, speed: 0.98, scope: 0, reward: 300 },
  { id: 'rajadinha', name: 'Rajadinha', kind: 'pistol', price: 500, dmg: 22, head: 3.4, pen: 0.55, falloff: 0.84, rpm: 720, auto: true, mag: 18, reserve: 90, reload: 1.9, pellets: 1, spread: 0.012, moveSpread: 0.028, kick: 0.012, speed: 0.97, scope: 0, reward: 300 },
  { id: 'trovao', name: 'Trovão .50', kind: 'pistol', price: 700, dmg: 54, head: 3.7, pen: 0.88, falloff: 0.9, rpm: 200, auto: false, mag: 7, reserve: 35, reload: 2.1, pellets: 1, spread: 0.005, moveSpread: 0.05, kick: 0.045, speed: 0.95, scope: 0, reward: 300 },
  { id: 'vespa', name: 'Vespa', kind: 'smg', price: 1250, dmg: 24, head: 3.6, pen: 0.58, falloff: 0.84, rpm: 840, auto: true, mag: 30, reserve: 120, reload: 2, pellets: 1, spread: 0.012, moveSpread: 0.014, kick: 0.008, speed: 0.97, scope: 0, reward: 600 },
  { id: 'marimbondo', name: 'Marimbondo', kind: 'smg', price: 2100, dmg: 26, head: 3.6, pen: 0.68, falloff: 0.86, rpm: 800, auto: true, mag: 50, reserve: 100, reload: 2.8, pellets: 1, spread: 0.011, moveSpread: 0.014, kick: 0.008, speed: 0.94, scope: 0, reward: 500 },
  { id: 'rolha', name: 'Rolha 12', kind: 'shotgun', price: 1100, dmg: 20, head: 1.7, pen: 0.55, falloff: 0.5, rpm: 72, auto: false, mag: 7, reserve: 28, reload: 2.7, pellets: 9, spread: 0.05, moveSpread: 0.012, kick: 0.05, speed: 0.92, scope: 0, reward: 900 },
  { id: 'sopapo', name: 'Sopapo', kind: 'shotgun', price: 2000, dmg: 16, head: 1.7, pen: 0.75, falloff: 0.5, rpm: 190, auto: true, mag: 7, reserve: 28, reload: 2.8, pellets: 7, spread: 0.055, moveSpread: 0.012, kick: 0.035, speed: 0.9, scope: 0, reward: 900 },
  { id: 'tijolao', name: 'Tijolão 47', kind: 'rifle', price: 2700, dmg: 36, head: 4, pen: 0.77, falloff: 0.97, rpm: 600, auto: true, mag: 30, reserve: 90, reload: 2.4, pellets: 1, spread: 0.005, moveSpread: 0.055, kick: 0.017, speed: 0.89, scope: 0, reward: 300 },
  { id: 'falcao', name: 'Falcão M', kind: 'rifle', price: 3000, dmg: 31, head: 4, pen: 0.72, falloff: 0.96, rpm: 660, auto: true, mag: 30, reserve: 90, reload: 2.9, pellets: 1, spread: 0.004, moveSpread: 0.045, kick: 0.012, speed: 0.91, scope: 45, reward: 300 },
  { id: 'bemtevi', name: 'Bem-te-vi', kind: 'sniper', price: 1700, dmg: 78, head: 4, pen: 0.85, falloff: 0.98, rpm: 48, auto: false, mag: 10, reserve: 40, reload: 2.8, pellets: 1, spread: 0.002, moveSpread: 0.03, kick: 0.04, speed: 0.96, scope: 28, reward: 300 },
  { id: 'gaviao', name: 'Gavião', kind: 'sniper', price: 4750, dmg: 115, head: 4, pen: 0.97, falloff: 0.99, rpm: 40, auto: false, mag: 5, reserve: 25, reload: 3.4, pellets: 1, spread: 0.001, moveSpread: 0.09, kick: 0.06, speed: 0.82, scope: 20, reward: 100 },
  { id: 'britadeira', name: 'Britadeira', kind: 'heavy', price: 4200, dmg: 32, head: 3.8, pen: 0.74, falloff: 0.94, rpm: 760, auto: true, mag: 100, reserve: 100, reload: 5, pellets: 1, spread: 0.014, moveSpread: 0.06, kick: 0.009, speed: 0.8, scope: 0, reward: 300 },
]; // prettier-ignore

export const TIJO_WEAPON_INDEX: Readonly<Record<string, number>> =
  Object.fromEntries(TIJO_WEAPONS.map((w, i) => [w.id, i]));
export const TIJO_KNIFE = 0;
export const TIJO_START_PISTOL = 1;
export const TIJO_KNIFE_RANGE = 1.9;

export type TijoGrenade = 'he' | 'flash' | 'smoke';
export const TIJO_GRENADES: readonly TijoGrenade[] = ['he', 'flash', 'smoke'];

export interface TijoGear {
  id: string;
  name: string;
  price: number;
  hint: string;
}
/** Tudo que não é arma de fogo na loja. */
export const TIJO_GEAR: readonly TijoGear[] = [
  { id: 'colete', name: 'Colete', price: 650, hint: 'Segura parte do dano no corpo' },
  { id: 'capacete', name: 'Colete + capacete', price: 1000, hint: 'Protege também a cabeça' },
  { id: 'he', name: 'Granada', price: 300, hint: 'Explode e machuca em volta' },
  { id: 'flash', name: 'Clarão', price: 200, hint: 'Cega quem estiver olhando' },
  { id: 'smoke', name: 'Fumaça', price: 300, hint: 'Tampa a visão por 12 s' },
]; // prettier-ignore

export const TIJO_SHOP: readonly {
  id: TijoKind | 'gear';
  label: string;
}[] = [
  { id: 'pistol', label: 'Pistolas' },
  { id: 'smg', label: 'Submetralhadoras' },
  { id: 'shotgun', label: 'Escopetas' },
  { id: 'rifle', label: 'Fuzis' },
  { id: 'sniper', label: 'Precisão' },
  { id: 'heavy', label: 'Pesadas' },
  { id: 'gear', label: 'Equipamento' },
];

export const TIJO_ITEM_IDS: readonly string[] = [
  ...TIJO_WEAPONS.filter((w) => w.price > 0).map((w) => w.id),
  ...TIJO_GEAR.map((g) => g.id),
];

export function tijoPrice(id: string): number {
  return (
    TIJO_WEAPONS[TIJO_WEAPON_INDEX[id] ?? -1]?.price ??
    TIJO_GEAR.find((g) => g.id === id)?.price ??
    0
  );
}
export function tijoItemName(id: string): string {
  return (
    TIJO_WEAPONS[TIJO_WEAPON_INDEX[id] ?? -1]?.name ??
    TIJO_GEAR.find((g) => g.id === id)?.name ??
    id
  );
}

export const TIJO_MONEY = {
  start: 800,
  max: 12_000,
  assist: 100,
  /** Consolo por morte; cresce a cada morte seguida sem eliminar ninguém. */
  death: 500,
  deathStep: 250,
  deathMax: 1_500,
  /** Pinga para todo mundo a cada TIJO_MONEY.dripEvery segundos. */
  drip: 100,
  dripEvery: 5,
} as const;
