// Mapa "Caixote": pequeno, três corredores, simétrico (girar 180° troca as bases). Só caixas alinhadas aos eixos.

export interface TijoBox {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  /** Índice em TIJO_COLORS. */
  c: number;
}

export const TIJO_COLORS = [
  '#a3a9b0', // 0 cinza claro
  '#6b7480', // 1 cinza escuro
  '#d63a2f', // 2 vermelho
  '#2468c9', // 3 azul
  '#f5c22b', // 4 amarelo
  '#3da14a', // 5 verde
  '#f3f1ea', // 6 branco
  '#ef7f24', // 7 laranja
  '#d9b77e', // 8 areia
  '#8a5a34', // 9 marrom
] as const;

export const TIJO_HALF_X = 22;
export const TIJO_HALF_Z = 15;
export const TIJO_WALL_H = 5;

type Row = [
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  top: number,
  c: number,
  bottom?: number,
];

const box = ([x0, z0, x1, z1, top, c, bottom = 0]: Row): TijoBox => ({ x0, y0: bottom, z0, x1, y1: top, z1, c }); // prettier-ignore

/** Metade do mapa; a outra metade é a mesma girada 180°, trocando vermelho e azul. */
const HALF: Row[] = [
  // Biombo da base: do meio não se vê o nascedouro.
  [-16, -4, -15.4, 4, 2.6, 2],
  [-21.6, 11.6, -19.4, 14.6, 1.2, 9],
  // Paredes que separam o meio dos corredores.
  [-12, 5, -4.5, 5.6, 3, 1],
  [-12, -5.6, -4.5, -5, 3, 1],
  // Escada da plataforma central.
  [-3.1, -1.5, -2.5, 1.5, 0.8, 0],
  [-3.7, -1.5, -3.1, 1.5, 0.4, 0],
  // Caixotes do meio.
  [-9.2, -1.2, -7.6, 0.4, 1.5, 9],
  [-10, -1.2, -9.2, 0.4, 0.8, 8],
  [-6.4, 2.6, -5.2, 3.8, 1.2, 7],
  // Mureta no vão entre o meio e o corredor.
  [-2.5, 6.6, 0.5, 7.2, 1.1, 6],
  // Sacada com escada e parapeito.
  [-6, 11.5, 0, 15, 2.4, 5],
  [-6.55, 12.2, -6, 14.6, 2, 0],
  [-7.1, 12.2, -6.55, 14.6, 1.6, 0],
  [-7.65, 12.2, -7.1, 14.6, 1.2, 0],
  [-8.2, 12.2, -7.65, 14.6, 0.8, 0],
  [-8.75, 12.2, -8.2, 14.6, 0.4, 0],
  [-6, 11.5, -1.5, 11.8, 3.2, 6, 2.4],
  // Caixotes do corredor.
  [-11, 8, -9.4, 9.6, 1.5, 9],
  [3, 9, 4.6, 10.6, 1.5, 7],
  [4.6, 9.4, 5.6, 10.4, 0.8, 8],
  [8.6, 12.6, 10.4, 15, 1.2, 9],
  [8, 5.6, 9.4, 7, 1.2, 4],
  // Biombos na boca das bases.
  [13.4, 8.6, 14, 12.4, 2.4, 3],
  [-14, 7.4, -13.4, 10.6, 2.4, 2],
];

const swap = (c: number) => (c === 2 ? 3 : c === 3 ? 2 : c);

const X = TIJO_HALF_X;
const Z = TIJO_HALF_Z;

export const TIJO_BOXES: readonly TijoBox[] = [
  { x0: -X - 1, y0: -1, z0: -Z - 1, x1: X + 1, y1: 0, z1: Z + 1, c: 8 },
  box([-X - 1, -Z - 1, -X, Z + 1, TIJO_WALL_H, 2]),
  box([X, -Z - 1, X + 1, Z + 1, TIJO_WALL_H, 3]),
  box([-X, -Z - 1, X, -Z, TIJO_WALL_H, 0]),
  box([-X, Z, X, Z + 1, TIJO_WALL_H, 0]),
  // Plataforma central com cobertura no meio.
  box([-2.5, -2.5, 2.5, 2.5, 1.2, 4]),
  box([-0.4, -1.4, 0.4, 1.4, 2.3, 2, 1.2]),
  ...HALF.map(box),
  ...HALF.map(([x0, z0, x1, z1, top, c, bottom]) =>
    box([-x1, -z1, -x0, -z0, top, swap(c), bottom]),
  ),
];

/** [x, z, para onde olha] */
export type TijoSpawn = readonly [number, number, number];

const RED_SPAWNS: TijoSpawn[] = [
  [-20.5, 0, -Math.PI / 2],
  [-20.5, 3, -Math.PI / 2],
  [-20.5, -3, -Math.PI / 2],
  [-18, 1.6, -Math.PI / 2],
  [-18, -1.6, -Math.PI / 2],
  [-19, 5.2, -Math.PI / 2],
  [-19, -5.2, -Math.PI / 2],
  [-20.5, 9, -Math.PI / 2],
  [-20.5, -9.5, -Math.PI / 2],
];
const mirror = ([x, z, yaw]: TijoSpawn): TijoSpawn => [-x, -z, yaw + Math.PI];

/** Por time. */
export const TIJO_SPAWNS: readonly [readonly TijoSpawn[], readonly TijoSpawn[]] = [RED_SPAWNS, RED_SPAWNS.map(mirror)]; // prettier-ignore

const FREE: TijoSpawn[] = [
  [-20, 0, -Math.PI / 2],
  [-20, 9, -Math.PI / 2],
  [-20, -12, -Math.PI / 2],
  [-12.6, 13, -Math.PI / 2],
  [-3, 9, 0],
  [-10.5, 3, -Math.PI / 2],
  [-8, -8, Math.PI],
];
/** Todos contra todos: espalhados pelo mapa. */
export const TIJO_FREE_SPAWNS: readonly TijoSpawn[] = [
  ...FREE,
  ...FREE.map(mirror),
];
