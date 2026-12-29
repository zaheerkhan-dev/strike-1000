/**
 * How the mansion's old, tight grounds are pulled apart into the big map.
 *
 * The house, terrace and pool stay where they are. Everything further out (the
 * spawn lodges, the coast road, the cliff and the beach) moves away from them,
 * and `map-grounds.ts` fills the ground in between. `scripts/map/spread.mjs`
 * moves the modelled scenery with the same numbers, so the two always agree.
 */
export const CUT_X = 18.45;
export const CUT_NORTH = -23;
export const CUT_SOUTH = 15.3;
export const OUT_X = 32;
export const OUT_NORTH = 42.5;
export const OUT_SOUTH = 14;

export const spreadX = (x: number): number => (x > CUT_X ? x + OUT_X : x < -CUT_X ? x - OUT_X : x);
export const spreadZ = (z: number): number => (z < CUT_NORTH ? z - OUT_NORTH : z > CUT_SOUTH ? z + OUT_SOUTH : z);

/** The siren's mast, out by the coast road. */
export const SIREN_MAST = { x: -20, z: -37.2 - OUT_NORTH };

/** The top of the clock tower hangs over the forecourt after the bomb: it goes with the house. `y` from the garden. */
export const hangsByHouse = (x: number, y: number, z: number): boolean => Math.abs(x) < 4.5 && y > 5.5 && z > -30 && z < CUT_NORTH;
