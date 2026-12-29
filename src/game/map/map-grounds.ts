/**
 * The ground between the mansion and the edges of the map: three lanes from
 * lodge to lodge.
 *
 *   North  the forecourt: fountain, a guest cottage at each end, and room to race cars
 *   Middle carriage houses with a loft, then the mansion itself
 *   South  vineyard rows and orchards round a bandstand
 *
 * Garden walls part the lanes and each has three gaps, so you can always change
 * lane, but never see from one end of the map to the other. Same plan metres as
 * `map-long-second.ts`, already spread out. The east half is written down and
 * the west half mirrors it.
 */
import type { Box, Kit } from './map-long-second';
import { OUT_NORTH } from './spread';

const LOW = -2.6;
/** The wall between the forecourt and the coast road. */
const ROAD_WALL = -26.5 - OUT_NORTH;

/** Walls, floors and stairs. */
export function groundsStructure({ B, wall, stair, both, minus }: Kit): Box[] {
  const named = (list: Box[], name: string): Box[] => list.map((b) => [b[0], b[1], b[2], b[3], b[4], b[5], b[6], name]);
  const slabs = (r: number[], holes: number[][], y0: number, y1: number, name: string): Box[] =>
    minus(r, holes).map((q) => B(q[0], q[1], q[2], q[3], y0, y1, 'stone', name));

  const carriageHouse: Box[] = [
    ...wall('x', 24, -14, -2, 0, 3.3, [[-12.5, -10.5, 'w'], [-6, -4, 'd']], 'stone'),
    ...wall('x', 35.5, -14, -2, 0, 3.3, [[-12, -10, 'd'], [-6, -4, 'w']], 'stone'),
    ...wall('z', -14, 24.5, 35.5, 0, 3.3, [[30, 32.4, 'd']], 'stone'),
    ...wall('z', -2.5, 24.5, 35.5, 0, 3.3, [[28, 31, 'o']], 'stone'),
    ...stair([24.6, 26.6, -12, -7.8], 0, 3.6, '-z'),
    ...slabs([24, 36, -14, -2], [[24.5, 26.7, -12, -7.8]], 3.3, 3.6, 'floor'),
    ...wall('x', 26.7, -11, -7.8, 3.6, 4.6, [], 'thin', 0.15),
    ...wall('z', -7.8, 24.5, 26.85, 3.6, 4.6, [], 'thin', 0.15),
    ...wall('x', 24, -14, -2, 3.6, 6.4, [[-12.5, -10.5, 'w'], [-6.5, -3.5, 'w']], 'stone'),
    ...wall('x', 35.5, -14, -2, 3.6, 6.4, [[-12, -9.5, 'w'], [-6, -3.5, 'w']], 'stone'),
    ...wall('z', -14, 24.5, 35.5, 3.6, 6.4, [[29, 31.5, 'w']], 'stone'),
    ...wall('z', -2.5, 24.5, 35.5, 3.6, 6.4, [[28, 31, 'd']], 'stone'),
    B(23.6, 36.4, -14.4, -1.6, 6.4, 6.75, 'stone', 'lodge roof'),
    // The loft's balcony, and a second way up to it from the garden.
    B(27, 32, -2, 0, 3.3, 3.6, 'stone', 'balcony'),
    ...stair([32, 36.2, -1.9, -0.1], 0, 3.6, '-x'),
    ...wall('z', -0.2, 27, 32, 3.6, 4.6, [], 'stone', 0.2),
    ...wall('x', 27, -2, -0.2, 3.6, 4.6, [], 'stone', 0.2),
  ];

  const cottage: Box[] = [
    ...wall('x', 24, -41, -32, 0, 2.8, [[-38, -36, 'd']], 'stone'),
    ...wall('x', 33.5, -41, -32, 0, 2.8, [[-36.5, -34.5, 'w']], 'stone'),
    ...wall('z', -41, 24.5, 33.5, 0, 2.8, [[28, 30, 'd']], 'stone'),
    ...wall('z', -32.5, 24.5, 33.5, 0, 2.8, [[25.5, 27.5, 'w'], [30, 32, 'd']], 'stone'),
    B(24, 34, -41, -32, 2.8, 3.1, 'stone', 'balcony'),
    B(34, 36, -38, -36, 2.8, 3.1, 'stone', 'balcony'),
    ...stair([34, 36, -36, -32], 0, 3.1, '-z'),
    ...wall('x', 24, -41, -32, 3.1, 4.1, [], 'stone', 0.3),
    ...wall('x', 33.7, -41, -32, 3.1, 4.1, [[-38, -36, 'o']], 'stone', 0.3),
    ...wall('z', -41, 24.3, 33.7, 3.1, 4.1, [], 'stone', 0.3),
    ...wall('z', -32.3, 24.3, 33.7, 3.1, 4.1, [], 'stone', 0.3),
  ];

  const lanes: Box[] = [
    // north | middle | south
    ...named(wall('z', -23, 19, 51, 0, 2.4, [[21, 24.5, 'o'], [31, 34.5, 'o'], [40, 43, 'o'], [47.5, 50, 'o']], 'stone'), 'garden wall'),
    ...named(wall('z', 5, 19, 51, 0, 2.4, [[20, 23.5, 'o'], [31, 35, 'o'], [41, 44, 'o']], 'stone'), 'garden wall'),
    // Nobody shoots into a lodge from across the lane.
    B(46.4, 46.9, -8.4, -0.8, 0, 3.1, 'stone', 'screen wall'),
    B(41.4, 41.9, -19.8, -14.6, 0, 2.4, 'stone', 'garden wall'),
    B(44.8, 45.3, 19.6, 25.4, 0, 2.4, 'stone', 'garden wall'),
    B(38.5, 39, 14, 20, 0, 2.4, 'stone', 'garden wall'),
    // The coast road's wall carries on, with two more ways through.
    ...wall('z', ROAD_WALL, 20, 52, 0, 2.6, [[29, 33, 'o'], [40, 43, 'o'], [48, 52, 'o']], 'stone'),
    // A second stair down to the sand.
    ...stair([28, 32, 36, 39.2], LOW, 0, '-z'),
  ];

  const bandstand: Box[] = [
    B(-4.8, 4.8, 18.2, 26.8, 0, 0.3, 'stone', 'landing'),
    B(-4.2, 4.2, 18.8, 26.2, 0.3, 0.6, 'stone', 'landing'),
    B(-4.5, 4.5, 18.5, 26.5, 3.9, 4.2, 'stone', 'lodge roof'),
    B(-2.8, 2.8, 20.1, 24.9, 4.2, 4.7, 'stone', 'lodge roof'),
  ];
  return [...both([...carriageHouse, ...cottage, ...lanes]), ...bandstand];
}

/** Openings the cliff rail needs for the new beach stairs. */
export const RAIL_GAPS: [number, number, 'o'][] = [[-32, -28, 'o'], [28, 32, 'o']];

/** Things standing about in the lanes. Cars need a name each: a name is one model. */
export function groundsObstacles({ B, both, mx }: Kit): [string, Box[]][] {
  const list: [string, Box[]][] = [
    ['Fountain', [B(-2.7, 2.7, -36, -30.6, 0, 0.7, 'hard'), B(-0.6, 0.6, -33.9, -32.7, 0.7, 3, 'hard')]],
    // One by the house, then slim islands down the middle of the open half: cover to run between, and a track to drive round.
    ['Forecourt hedges', both([B(5, 10.6, -25.6, -24.8, 0, 1.35, 'soft'), B(11, 17, -55, -54.2, 0, 1.35, 'soft'), B(33, 39, -55, -54.2, 0, 2.1, 'soft')])],
    ['Stone planters', [B(-1.3, 1.3, -55.1, -54.1, 0, 1.35, 'hard')]],
    ['Avenue hedges', both([B(19.4, 20.2, -20, -14.6, 0, 1.35, 'soft'), B(19.4, 20.2, -1.6, 3.6, 0, 1.35, 'soft')])],
    ['Stone planters', both([B(36.8, 39.4, -21, -20, 0, 1.35, 'hard'), B(43.2, 45.8, 1.2, 2.2, 0, 1.35, 'hard'), B(47.6, 48.6, -18.6, -16, 0, 1.35, 'hard')])],
    ['Bandstand columns', both([B(3.4, 3.9, 19.1, 19.6, 0.6, 3.9, 'hard'), B(3.4, 3.9, 22.2, 22.7, 0.6, 3.9, 'hard'), B(3.4, 3.9, 25.4, 25.9, 0.6, 3.9, 'hard')])],
    ['Bandstand crates', [B(-1.3, 1.3, 21.9, 23.1, 0.6, 1.95, 'thin')]],
    ['Vineyard trellis', both([
      B(25, 32, 9, 9.8, 0, 2.1, 'soft'), B(34.5, 41, 11.4, 12.2, 0, 2.1, 'soft'),
      B(25, 29.4, 13.6, 14.4, 0, 2.1, 'soft'), B(31.6, 37, 16.4, 17.2, 0, 2.1, 'soft'),
      B(25, 32, 19.6, 20.4, 0, 2.1, 'soft'), B(34.5, 41, 22.6, 23.4, 0, 2.1, 'soft'),
      B(25, 30, 25.2, 26, 0, 2.1, 'soft'), B(43, 48.6, 9, 9.8, 0, 2.1, 'soft'), B(42.6, 47.4, 15.4, 16.2, 0, 2.1, 'soft'),
    ])],
    ['Orchard trees', both([[15.4, 18.6], [19.4, 21.6], [15, 24.6], [20.6, 27], [21.8, 17.2], [43.4, 27.4], [48.8, 21.6], [49.4, 12.8], [47.4, -26.6], [22.4, -27.4], [37.4, ROAD_WALL + 1.6], [38.2, -17.6]].map(([x, z]) => B(x - 0.25, x + 0.25, z - 0.25, z + 0.25, 0, 3.4, 'hard')))],
    ['Wine crates', both([B(17, 18.4, 23.4, 24.8, 0, 1.35, 'thin'), B(33.2, 34.6, 24.8, 26.2, 0, 1.35, 'thin'), B(10.4, 11.8, 26.4, 27.8, 0, 1.35, 'thin'), B(48, 49.4, 26.6, 28, 0, 1.35, 'thin')])],
    ['Hay bales', both([B(28.2, 30.6, -10.4, -8.8, 0, 1.35, 'thin'), B(33.4, 35.2, -5.4, -3.6, 0, 1.35, 'thin'), B(37.6, 39.6, -4.4, -2.2, 0, 1.35, 'thin'), B(42.4, 44.2, -6.6, -4.4, 0, 1.35, 'thin'), B(30.6, 32.8, -8.2, -6.6, 3.6, 4.7, 'thin')])],
    ['Cottage table', both([B(27.6, 30, -37.6, -36.2, 0, 0.95, 'thin')])],
    ['Delivery crates', both([B(33.6, 35.4, ROAD_WALL + 0.9, ROAD_WALL + 2.7, 0, 2.3, 'thin'), B(35.4, 36.8, ROAD_WALL + 0.9, ROAD_WALL + 2.3, 0, 1.35, 'thin'), B(24.4, 26, ROAD_WALL + 0.9, ROAD_WALL + 2.5, 0, 1.35, 'thin')])],
    ['Road barriers', both([B(27.2, 30.2, ROAD_WALL - 3.1, ROAD_WALL - 2.5, 0, 0.95, 'hard'), B(38.4, 41.4, ROAD_WALL - 7.5, ROAD_WALL - 6.9, 0, 0.95, 'hard')])],
    ['Beach boulders', both([B(21.6, 24.4, 39.8, 42.4, LOW, LOW + 2.1, 'hard'), B(37, 40, 41.6, 44.4, LOW, LOW + 1.4, 'hard')])],
    ['Beach huts', both([B(25.4, 27.6, 42.6, 45, LOW, LOW + 2.5, 'thin'), B(32.8, 35, 42.6, 45, LOW, LOW + 2.5, 'thin')])],
    ['Beach crates', both([B(41.6, 43, 38.2, 39.6, LOW, LOW + 1.35, 'thin')])],
  ];
  /** A car to drive, nose first: bonnet, cabin, boot, and the glass over the cabin. `systems/vehicles.ts` moves it. */
  const drivable = (x: number, z: number, flip: boolean): Box[] => {
    const at = (a: number, b: number, y0: number, y1: number, m: 'hard' | 'thin' | 'glass'): Box =>
      flip ? B(x + a, x + b, z, z + 1.85, y0, y1, m) : B(x + 4.5 - b, x + 4.5 - a, z, z + 1.85, y0, y1, m);
    return [at(0, 1.5, 0, 0.9, 'hard'), at(1.5, 3, 0, 0.86, 'thin'), at(3, 4.5, 0, 0.96, 'thin'), at(1.5, 3.3, 0.86, 1.27, 'glass')];
  };
  // Guests' cars: parked at the edges of the forecourt, and more left along the lanes and the road.
  const parked: [string, number, number, boolean][] = [
    ['sports', 12.4, -29, false], ['vintage', 3.6, ROAD_WALL + 2.4, false], ['taxi', 43.4, ROAD_WALL + 2.4, true],
    ['sports', 38.6, -13.6, true], ['vintage', 20.2, -10.6, false], ['vintage', 24.2, ROAD_WALL - 7.9, true], ['sports', 34, ROAD_WALL - 5.1, false],
    ['taxi', 41.6, -29.5, true],
  ];
  parked.forEach(([kind, x, z, flip], i) => {
    const boxes = drivable(x, z, flip);
    list.push([`Drive ${kind} car ${i * 2 + 1}`, boxes], [`Drive ${kind} car ${i * 2 + 2}`, boxes.map((b) => mx(b))]);
  });
  return list;
}

/** Weapons and grenades that make the outer lanes worth taking. East side; west mirrors. */
export const LANE_PICKUPS: [number, number, number, 1 | 2 | 3 | 4 | 5, string][] = [
  [30, -4.6, 3.6, 5, 'AWP'],
  [29, -34.6, 0, 2, 'M4A1'],
  [30.6, 22, 0, 1, 'AK-47'],
  [21.5, -4.6, 0, 3, 'MP5'],
  [30, 41.2, LOW, 1, 'AK-47'],
];
export const LANE_GRENADES: [number, number, number, 'he' | 'smoke' | 'flash' | 'fire'][] = [
  [28.8, -39.4, 3.1, 'he'], [33.4, -11, 0, 'he'], [22, 8.4, 0, 'smoke'], [11.6, -33.4, 0, 'smoke'], [27.6, 17, 0, 'flash'], [42, -26, 0, 'flash'],
  [31, -16.6, 0, 'fire'],
];
/** Free-for-all spots out in the lanes. */
export const LANE_SPAWNS: [number, number][] = [
  [27, -39], [-27, -39], [33, -8], [-33, -8], [27, 28], [-27, 28], [22, -18], [-22, -18], [16, -42], [-16, -42], [14, -62], [-14, -62], [36, -60], [-36, -60],
];

/** x0, x1, z0, z1, name: callouts, first match wins. East side; west mirrors. */
export const LANE_PLACES: [number, number, number, number, string, string][] = [
  [23.5, 36.5, -14.5, 0, 'Coach house', 'Stables'],
  [23.5, 36.5, -41.5, -31.5, 'Guest house', 'Gate house'],
  [18.5, 51, ROAD_WALL, -23, 'East drive', 'West drive'],
  [18.5, 24, -23, 5, 'East avenue', 'West avenue'],
  [36, 51, -23, 5, 'East yard', 'West yard'],
  [24, 51, 5, 30, 'Vineyard', 'Vines'],
  [13, 24, 5, 30, 'Orchard', 'Olive grove'],
];
