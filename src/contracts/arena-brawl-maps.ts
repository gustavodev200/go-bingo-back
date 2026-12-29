/**
 * Mapas do Arena Brawl em texto. Um caractere por bloco de 1 unidade; o centro do mapa é (0, 0),
 * x cresce para a direita e z para baixo (linha 0 = z mais negativo).
 *
 * Mapas de time são escritos pela metade de baixo (time A) e girados 180° para o time B; os do
 * solo são um quadrante espelhado nos dois eixos. Assim ninguém nasce em vantagem.
 */

export const BRAWL_TILE = {
  FLOOR: '.',
  /** Parede fixa: bloqueia gente e tiro. */
  WALL: '#',
  /** Parede quebrável: supers e gol de ouro derrubam. */
  BREAKABLE: 'x',
  BUSH: 'b',
  /** Caixa com HP que solta um cubo de energia (só no solo). */
  CRATE: 'C',
  /** Gol defendido pelo time A / pelo time B. Dá para andar em cima. */
  GOAL_A: 'g',
  GOAL_B: 'h',
} as const;

export const BRAWL_MAP_IDS = [
  'clareira',
  'ruinas',
  'canion',
  'trincheira',
  'campinho',
  'beco',
] as const;
export type BrawlMapId = (typeof BRAWL_MAP_IDS)[number];

type MapMode = 'solo_showdown' | 'knockout' | 'brawl_ball';

export interface BrawlMapData {
  id: BrawlMapId;
  name: string;
  mode: MapMode;
  width: number;
  height: number;
  /** Linhas de cima para baixo com os caracteres de BRAWL_TILE. */
  rows: string[];
  /** Solo: um ponto por lugar. Times: `spawns[0..2]` do A e `spawns[3..5]` do B. */
  spawns: { x: number; z: number }[];
}

const flip = (row: string) => [...row].reverse().join('');

/** `half` = metade de baixo, da linha logo após o centro até a borda. */
function teamMap(
  id: BrawlMapId,
  name: string,
  mode: MapMode,
  center: string,
  half: string[],
): BrawlMapData {
  const top = [...half]
    .reverse()
    .map((r) => flip(r).replaceAll('A', 'B').replaceAll('g', 'h'));
  return build(id, name, mode, [...top, center, ...half]);
}

/** Quadrante de cima à esquerda; a última linha e a última coluna são as do meio. */
function soloMap(id: BrawlMapId, name: string, quad: string[]): BrawlMapData {
  const left = quad.map((r) => r + flip(r.slice(0, -1)));
  return build(id, name, 'solo_showdown', [
    ...left,
    ...left.slice(0, -1).reverse(),
  ]);
}

function build(
  id: BrawlMapId,
  name: string,
  mode: MapMode,
  raw: string[],
): BrawlMapData {
  const height = raw.length;
  const width = raw[0].length;
  const find = (ch: string) =>
    raw.flatMap((row, r) =>
      [...row].flatMap((c, i) =>
        c === ch ? [{ x: i - width / 2 + 0.5, z: r - height / 2 + 0.5 }] : [],
      ),
    );
  const solo = find('S');
  // Solo: cantos opostos primeiro, para 2 ou 3 jogadores nascerem longe um do outro.
  const spawns =
    mode === 'solo_showdown'
      ? [solo[0], solo[5], solo[2], solo[3], solo[1], solo[4]]
      : [...find('A'), ...find('B')];
  return {
    id,
    name,
    mode,
    width,
    height,
    rows: raw.map((r) => r.replace(/[SABo]/g, BRAWL_TILE.FLOOR)),
    spawns,
  };
}

export const BRAWL_MAPS: Record<BrawlMapId, BrawlMapData> = {
  clareira: soloMap('clareira', 'Clareira', [
    '##############',
    '#.............',
    '#.S...bbb....S',
    '#.....bb......',
    '#..##....x....',
    '#..#.....x..bb',
    '#.bb..C.....bb',
    '#.bb.....##...',
    '#........#....',
    '#..xx......C..',
    '#......bb.....',
    '#.C....bb..x..',
    '#..........x..',
    '#...bb..C....b',
  ]),
  ruinas: soloMap('ruinas', 'Ruínas', [
    '##############',
    '#.............',
    '#.S..x.......S',
    '#....x..bbb...',
    '#.......bbb.##',
    '#.xx....C.....',
    '#......##.....',
    '#.bbb..#...xx.',
    '#.bbb......x..',
    '#....C........',
    '#........bb...',
    '#.##.....bb.C.',
    '#.#...........',
    '#....x..C....b',
  ]),
  canion: teamMap('canion', 'Cânion', 'knockout', '#...x...bbb...x...#', [
    '#.................#',
    '#..##....x....##..#',
    '#..#...........#..#',
    '#.....bb...bb.....#',
    '#.....bb...bb.....#',
    '#.x.............x.#',
    '#.x.....###.....x.#',
    '#.................#',
    '#.bbb..x...x..bbb.#',
    '#.................#',
    '#.....xx...xx.....#',
    '#...A....A....A...#',
    '###################',
  ]),
  trincheira: teamMap(
    'trincheira',
    'Trincheira',
    'knockout',
    '#.bb...........bb.#',
    [
      '#.bb....xxx....bb.#',
      '#.................#',
      '#.....#.....#.....#',
      '#..x..#..b..#..x..#',
      '#..x.....b.....x..#',
      '#........b........#',
      '#.bbb.........bbb.#',
      '#.......###.......#',
      '#..xx.........xx..#',
      '#.................#',
      '#....bb.....bb....#',
      '#...A....A....A...#',
      '###################',
    ],
  ),
  campinho: teamMap(
    'campinho',
    'Campinho',
    'brawl_ball',
    '#........o........#',
    [
      '#.................#',
      '#..bb.........bb..#',
      '#..bb...xxx...bb..#',
      '#.................#',
      '#.##...........##.#',
      '#.......bbb.......#',
      '#.................#',
      '#....xx.....xx....#',
      '#.................#',
      '#.bb...x...x...bb.#',
      '#.................#',
      '#...A....A....A...#',
      '########ggg########',
    ],
  ),
  beco: teamMap('beco', 'Beco', 'brawl_ball', '#.x......o......x.#', [
    '#.x.............x.#',
    '#......bb.bb......#',
    '#..#...........#..#',
    '#..#....xxx....#..#',
    '#.................#',
    '#bb...#.....#...bb#',
    '#bb.............bb#',
    '#.....xx...xx.....#',
    '#.................#',
    '#...b...xxx...b...#',
    '#.................#',
    '#...A....A....A...#',
    '########ggg########',
  ]),
};

export function brawlMapsFor(mode: MapMode): BrawlMapId[] {
  return BRAWL_MAP_IDS.filter((id) => BRAWL_MAPS[id].mode === mode);
}
