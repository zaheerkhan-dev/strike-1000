/**
 * Hand-grip contract shared by the first-person arms, third-person bots and lobby operator.
 * Data is generated offline (`scripts/handrig/grips.py`) by solving hand-to-surface contact.
 */

/** One solved hand: wrist in held-object space plus local finger rotations. */
export interface HandGrip {
  /** Hand bone position (metres, object space). */
  readonly p: readonly number[];
  /** Hand bone quaternion xyzw (object space). */
  readonly q: readonly number[];
  /** 15 local finger quaternions xyzw, thumb..pinky, proximal to distal. */
  readonly f: readonly number[];
}

/** The same grip solved for bare skin and for glove thickness. */
export interface GripPair {
  readonly bare: HandGrip;
  readonly gloved: HandGrip;
}

export interface ObjectGrips {
  /** Firing hand / grenade palm. */
  readonly right: GripPair;
  /** Support hand on the fore-end or around the firing hand. */
  readonly support?: GripPair;
  /** Support hand on the seated magazine. */
  readonly mag?: GripPair;
  /** Free hand with the index hooked in the pull ring. */
  readonly pin?: GripPair;
  /** Free hand pinching the ring between thumb and index, as the pin comes out. */
  readonly pull?: GripPair;
}

/** Keyed by `WeaponId` (1..5) or `GrenadeKind`. */
export type GripLibrary = Readonly<Record<string, ObjectGrips>>;

/** 15 finger quaternions per side for a hand that holds nothing. */
export interface FreeHands {
  readonly left: readonly number[];
  readonly right: readonly number[];
}
