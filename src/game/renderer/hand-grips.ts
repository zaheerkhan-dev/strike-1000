/**
 * Resolves solved grasps (`grip-data.ts`) into matrices, once per object / socket / hand skin.
 *
 * The held object is the authority: a grip says where the Hand bone sits in the object's
 * space, so first person, bots and lobby all wrap the same surface with the same pose.
 */
import * as THREE from '../three';
import type { GrenadeKind, WeaponId } from '../types';
import { GRIP_LIBRARY, GUIDE_HAND, RELAXED_HANDS, RELEASE_HAND, SHIELD_HANDS } from '../weapons/grip-data';
import type { GripLibrary, GripPair, HandGrip, ObjectGrips } from '../weapons/grip-types';
import { KNIFE_GRIP, KNIFE_GUARD } from '../weapons/knife-grip';
import { SHOTGUN_GRIPS } from '../weapons/shotgun-grips';

export type GripSocket = keyof ObjectGrips;

export interface ResolvedGrip {
  /** Hand bone in object space. */
  readonly hand: THREE.Matrix4;
  /** Object in Hand bone space. */
  readonly object: THREE.Matrix4;
  readonly fingers: readonly number[];
}

type ResolvedPair = Record<'bare' | 'gloved', ResolvedGrip>;

const ONE = new THREE.Vector3(1, 1, 1);

function resolve(g: HandGrip): ResolvedGrip {
  const hand = new THREE.Matrix4().compose(
    new THREE.Vector3(g.p[0], g.p[1], g.p[2]),
    new THREE.Quaternion(g.q[0], g.q[1], g.q[2], g.q[3]).normalize(),
    ONE,
  );
  return { hand, object: hand.clone().invert(), fingers: g.f };
}

/** The knife is held in one hand; the other has a place beside it for anything that asks. */
const knifeFree: GripPair = { bare: { ...KNIFE_GUARD, p: [-0.24, 0.02, 0.06] }, gloved: { ...KNIFE_GUARD, p: [-0.24, 0.02, 0.06] } };
const HELD: GripLibrary = { ...GRIP_LIBRARY, 7: { right: KNIFE_GRIP, support: knifeFree, mag: knifeFree } };

/** Resolved up front: lookups happen several times per operator per frame. */
const GRIPS: Record<string, Partial<Record<GripSocket, ResolvedPair>>> = {};
for (const [held, sockets] of Object.entries({ ...HELD, 6: SHOTGUN_GRIPS })) {
  GRIPS[held] = {};
  for (const [socket, pair] of Object.entries(sockets) as [GripSocket, GripPair][]) {
    GRIPS[held][socket] = { bare: resolve(pair.bare), gloved: resolve(pair.gloved) };
  }
}

/** The bottle is the smoke canister's size where the hand goes round it. */
GRIPS.fire = GRIPS.smoke;

export function resolveGrip(held: WeaponId | GrenadeKind, socket: GripSocket, gloved: boolean): ResolvedGrip {
  const pair = GRIPS[held]?.[socket];
  if (!pair) throw new Error(`[hand-grips] No "${socket}" grip solved for "${held}"`);
  return gloved ? pair.gloved : pair.bare;
}

/** Open free hands in camera space at arm scale 1: balancing a throw (left), just let go (right). */
export const GUIDE = resolve(GUIDE_HAND);
export const RELEASE = resolve(RELEASE_HAND);
/** The free hand up as a guard while the other holds the knife; the same space. */
export const GUARD = resolve(KNIFE_GUARD);

export { RELAXED_HANDS, SHIELD_HANDS };
