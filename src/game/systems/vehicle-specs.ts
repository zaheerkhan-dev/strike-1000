/**
 * Everything you can drive. A new car is one more entry here, plus its name on
 * the map: a box named `Drive <id> car 7` is car number 7 of that kind.
 *
 * Metres, seconds and radians. Car space: x right, y up, the nose points to -z.
 */
export interface VehicleSpec {
  id: string;
  label: string;
  /** Stretch of the shared body shape: width, height, length. */
  scale: [number, number, number];
  wheelbase: number;
  /** m/s forward and backward. */
  top: number;
  reverse: number;
  /** m/s² from standstill, and on the brakes. */
  power: number;
  brake: number;
  /** How fast sideways sliding dies away: normal, and on the handbrake. */
  grip: number;
  slide: number;
  /** Largest steering angle, and the speed at which half of it is left. */
  lock: number;
  lockSpeed: number;
  health: number;
  paints: number[];
}

const base: VehicleSpec = {
  id: 'sports', label: 'Strada GT', scale: [1, 1, 1], wheelbase: 2.62,
  top: 25, reverse: 9, power: 10.5, brake: 24, grip: 7.5, slide: 1.5, lock: 0.62, lockSpeed: 13,
  health: 340, paints: [0xb5140f, 0x0f3f9e, 0xd8dadd, 0x121417, 0xe07a10, 0x0d5a4a],
};

export const VEHICLES: Record<string, VehicleSpec> = {
  sports: base,
  vintage: { ...base, id: 'vintage', label: 'Bella 68', scale: [0.96, 1.05, 0.95], wheelbase: 2.5, top: 19, power: 7.5, grip: 5.6, slide: 1.2, health: 300, paints: [0xa3171a, 0x1f4d3a, 0xe8dcc0, 0x244a72] },
  taxi: { ...base, id: 'taxi', label: 'City Cab', scale: [0.98, 1.08, 1], wheelbase: 2.62, top: 21, power: 8, grip: 6.8, slide: 1.4, health: 400, paints: [0xf0ae12] },
};

/** Name of a car's boxes on the map: kind and number. */
export const DRIVE_NAME = /^Drive (\w+) car (\d+)$/;

/** Layout of the shared body shape before `scale`. */
export const BODY = {
  length: 4.5,
  width: 1.86,
  /** Wheel hubs: half track, front and rear z, radius. */
  hubX: 0.79,
  frontZ: -1.32,
  rearZ: 1.3,
  wheelR: 0.345,
  /** The driver's hips, and the middle of the steering wheel. */
  seat: { x: -0.36, y: 0.31, z: 0.44 },
  helm: { x: -0.36, y: 0.79, z: 0.02, tilt: 0.42, r: 0.175 },
  /** Eyes in the inside view. */
  eye: { x: -0.36, y: 1.08, z: 0.4 },
  /** Hinge line of the driver's door. */
  hinge: { x: -0.86, z: -0.66 },
} as const;
