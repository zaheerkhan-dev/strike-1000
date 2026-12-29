/** Short names for the parts of the mansion map, shown under the radar. */
import { ACTIVE_MAP } from './active-map';
import { LANE_PLACES } from './map-grounds';
import { LIFT } from './map-long-second';
import { OUT_NORTH, spreadX, spreadZ } from './spread';

/** x0, x1, z0, z1 and the name, in plan metres; the first match wins. */
type Place = [number, number, number, number, string];
const mirror = (x0: number, x1: number, z0: number, z1: number, west: string, east = west): Place[] =>
  [[x0, x1, z0, z1, west], [-x1, -x0, z0, z1, east]];

const LOWER: Place[] = [
  [-7.9, 7.9, -17.5, -4.5, 'Cellar'],
  ...mirror(-11, -7.8, -7, -4.5, 'Cellar'),
  [3.5, 6.7, -4.5, 4, 'Tunnel'],
  [-8, 8, 4, 14, 'Pool'],
  ...mirror(-16.5, -8, 7, 13, 'Pump', 'Winch'),
  ...mirror(-13.6, -10.9, 13, 22, 'Drain', 'Slipway'),
  [-3.6, 1.6, 28, 32, 'Boathouse'],
  [-28, 28, 21.9, 34, 'Beach'],
];
const GROUND: Place[] = [
  ...mirror(-28, -19, -11.5, 2, 'West lodge', 'East lodge'),
  [-17.5, -6.8, -38, -29.5, 'Bus'],
  [-6, 2, -38, -32.5, 'Mixer'],
  [-3, 9, -32.5, -26.2, 'Truck'],
  [11, 18, -31, -26.2, 'Taxi'],
  [-28, 28, -38, -26.2, 'Road'],
  [-3.4, 3.4, -26.2, -22, 'Van'],
  [-28, 28, -26.2, -22, 'Bins'],
  [-4.9, 4.9, -22, -4.4, 'Hall'],
  [-13, -4.9, -22, -13, 'Kitchen'],
  [-13, -4.9, -13, -4.4, 'Dining'],
  [4.9, 13, -22, -13, 'Ballroom'],
  [4.9, 13, -13, -4.4, 'Library'],
  [-28, -13, -22, 6, 'Hedges'],
  [13, 28, -22, 6, 'Roses'],
  [-8, 8, 4, 14, 'Pool'],
  ...mirror(-17.5, -11, 6, 13, 'Pool house', 'Boat store'),
  [-13, 13, -4.4, 14.6, 'Terrace'],
  [-5, 5, 14.6, 19, 'Bar'],
  [-28, 28, 6, 22, 'Cliff'],
];
const UPPER: Place[] = [
  [-7.2, 7.2, -4.4, 0, 'Balcony'],
  [-4.9, 4.9, -22, -4, 'Gallery'],
  [-28, 0, -22, -4, 'West'],
  [0, 28, -22, -4, 'East'],
];

/** The old rooms, moved with the grounds, then the lanes between them. */
const moved = (list: Place[]): Place[] => list.map(([x0, x1, z0, z1, n]) => [spreadX(x0), spreadX(x1), spreadZ(z0), spreadZ(z1), n]);
const LANES: Place[] = LANE_PLACES.flatMap(([x0, x1, z0, z1, east, west]) => mirror(-x1, -x0, z0, z1, west, east));
const [LOW_LIST, GROUND_LIST, UPPER_LIST] = [moved(LOWER), [[-9, 9, 15, 29.5, 'Bandstand'] as Place, [-18.5, 18.5, -26.5 - OUT_NORTH, -22, 'Forecourt'] as Place, ...LANES, ...moved(GROUND)], [...LANES, ...moved(UPPER)]];

export function placeName(x: number, y: number, z: number): string {
  if (ACTIVE_MAP.id !== 'long-second') return ACTIVE_MAP.meta.name;
  const h = y - LIFT;
  const list = h > 6 ? null : h > 2.3 ? UPPER_LIST : h > -1.2 ? GROUND_LIST : LOW_LIST;
  if (!list) return 'Roof';
  for (const [x0, x1, z0, z1, name] of list) {
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    return ACTIVE_MAP.stage > 0 && (name === 'Hall' || (name === 'Cellar' && Math.abs(x) < 4.8)) ? 'Crater' : name;
  }
  return list === LOW_LIST ? 'Beach' : 'Garden';
}
