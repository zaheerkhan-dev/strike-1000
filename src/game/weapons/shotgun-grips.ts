/**
 * Hands on the shotgun, borrowed from grasps that are already solved: its pistol
 * grip is cut to the M4's, its pump to the M4's fore-end, and a shell is held in
 * the fingertips the way the sniper's magazine is.
 */
import { GRIP_LIBRARY } from './grip-data';
import type { GripPair, HandGrip, ObjectGrips } from './grip-types';

const pair = (g: GripPair, f: (h: HandGrip) => HandGrip): GripPair => ({ bare: f(g.bare), gloved: f(g.gloved) });

/** From the M4's fore-end to the pump. */
const onPump = (h: HandGrip): HandGrip => ({ ...h, p: [h.p[0], h.p[1] - 0.0125, h.p[2] - 0.035] });

/** Where the loose shell waits, out of sight inside the receiver. */
export const SHELL_REST = [0, 0.066, -0.06] as const;

/** Where thumb, index and middle finger meet on the sniper's magazine. */
const PINCH = [0.006, 0.026, -0.158];
/** The fingers hold it by the brass end. */
const BEHIND = 0.012;
/** Swung out to the left, so the arm stays clear of the hand on the trigger. */
const SWING = (-40 * Math.PI) / 180;

/** The hand on the shell in its resting place. */
function onShell(h: HandGrip): HandGrip {
  const x = h.p[0] - PINCH[0];
  const z = h.p[2] - PINCH[2];
  const c = Math.cos(SWING);
  const s = Math.sin(SWING);
  const hs = Math.sin(SWING / 2);
  const hc = Math.cos(SWING / 2);
  const [qx, qy, qz, qw] = h.q;
  return {
    p: [x * c + z * s + SHELL_REST[0], h.p[1] - PINCH[1] + SHELL_REST[1], z * c - x * s + SHELL_REST[2] + BEHIND],
    q: [hc * qx + hs * qz, hc * qy + hs * qw, hc * qz - hs * qx, hc * qw - hs * qy],
    f: h.f,
  };
}

const m4 = GRIP_LIBRARY['2'];
const awp = GRIP_LIBRARY['5'];

/** `mag` is the hand on a loose shell. */
export const SHOTGUN_GRIPS: ObjectGrips = {
  right: m4.right,
  support: pair(m4.support!, onPump),
  mag: pair(awp.mag!, onShell),
};
