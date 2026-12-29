/**
 * Pictures for the thumb buttons. A phone screen has no room for words, so each
 * of these has to say by itself what the button does.
 */
import type { ReactNode } from 'react';
import type { WeaponId } from '../game/types';

export interface IconProps {
  size?: number;
}

const line = (size: number, children: ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const solid = (size: number, children: ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {children}
  </svg>
);

/** A round, standing at a slant: fire. */
export const BulletIcon = ({ size = 24 }: IconProps) => solid(size, (
  <g transform="rotate(40 12 12)">
    <path d="M8.6 9.4C8.6 5.6 10.2 3 12 1.4c1.8 1.6 3.4 4.2 3.4 8z" />
    <path d="M8.6 10.8h6.8v8.4H8.6z" />
    <path d="M8 20.6h8v2H8z" />
  </g>
));

/** A blade: slash. */
export const BladeIcon = ({ size = 24 }: IconProps) => solid(size, (
  <g transform="rotate(-45 12 12)">
    <path d="M8.6 9.4h10.6q3 .4 4.4 2.4-4 2.2-8.6 2.2H8.6z" />
    <path d="M6.4 7.8h1.4v7.8H6.4z" />
    <path d="M.4 9.8q2.6.9 5.2.2v3.8q-2.6-.6-5.2.4-.7-2.2 0-4.4z" opacity="0.75" />
  </g>
));

/** Both knees up: jump. */
export const JumpIcon = ({ size = 24 }: IconProps) => line(size, (
  <>
    <circle cx="12" cy="5" r="2.1" fill="currentColor" stroke="none" />
    <path d="M12 9.2v4.4M12 10 7.2 8.2 5.4 4M12 10l4.8-1.8L18.6 4" />
    <path d="M12 13.6 8 15.6l1.2 3.6M12 13.6l4 2-1.2 3.6" />
    <path d="M6 22.6h12" strokeWidth={1.6} opacity="0.7" />
  </>
));

/** Down on one knee: crouch. */
export const CrouchIcon = ({ size = 24 }: IconProps) => line(size, (
  <>
    <circle cx="13.4" cy="6.4" r="2.2" fill="currentColor" stroke="none" />
    <path d="M11.4 10.6Q7 11.6 6.6 16.4" />
    <path d="M6.6 16.4l7.4-2 1.4 6.4h3" />
    <path d="M6.6 16.4l4.2 1-1.6 3.4H4.8" />
    <path d="M11.4 10.6l3 1.8 4.6-1" />
  </>
));

/** Running: the stick keeps going by itself. */
export const RunIcon = ({ size = 24 }: IconProps) => line(size, (
  <>
    <circle cx="15" cy="4" r="2" fill="currentColor" stroke="none" />
    <path d="M12.8 8.4 10.4 13.6l4 2.4-1 5" />
    <path d="M10.4 13.6 8.6 17.4H4.4" />
    <path d="M12.8 8.4 8.8 8 6.6 11M12.8 8.4l2.8 3.2h3.6" />
  </>
));

/** A magazine with an arrow round it: reload. */
export const ReloadIcon = ({ size = 24 }: IconProps) => line(size, (
  <>
    <path d="M20.6 12a8.6 8.6 0 1 1-2.6-6.2" />
    <path d="M20.8 2.4v4.4h-4.4" />
    <path d="M10 8.4h4.2l-.4 4.2q-.2 2 1 3.4h-4.2q-1-1.6-.8-3.6z" fill="currentColor" stroke="none" />
  </>
));

/** A boot meeting a door: kick. */
export const KickIcon = ({ size = 24 }: IconProps) => line(size, (
  <>
    <path d="M3 4.6l5.6 1.6-1 6 6.6 2.4q2.2.8 1.8 3.2l-.2 1L3.4 15.2z" fill="currentColor" stroke="none" />
    <path d="M20 3v18" />
    <path d="M17 7.6l-2.6-1.8M17.2 11h-3" strokeWidth={1.7} />
  </>
));

/** Outlines of the six guns, muzzle to the left. */
const GUN_PATHS: Partial<Record<WeaponId, string>> = {
  1: 'M2 8h12V6h3v2h9V6h16l3 2h15v7l-13-2-5 1-3 6h-6l3-6h-6l-3 1 1 8-7 1-2-9H17v-2H2z',
  2: 'M2 9h10V6h3v3h8V7h7V3h13v4h3l2 1h7V7h9v8h-9l-7-2h-3l-3 7h-5l1-7h-5l-1 8h-6l-1-8H18v-2H2z',
  3: 'M8 9h8V7h22l3 2h5l2 1h12v2l-9 1v5h-5v-4h-6l-2 6h-5l1-6h-3l-1 9h-6V14H16v-2H8z',
  4: 'M12 5h36l2 2v4l-1 2 3 9H42l-4-8H28v-2H12z',
  5: 'M0 10h24V8h4V6h-4V2h22v4h-4v2h8l12 2v8h-9l-6-4h-5l-3 5h-4l1-5h-8v3h-5v-4H0z',
  6: 'M2 7h36l4 1 8 2 12 3v6l-12-3-6-2-3 4h-4l1-5h-6v2H14v-3H2z',
};

export const GunIcon = ({ id, width = 54 }: { id: WeaponId; width?: number }) => (
  <svg width={width} height={(width * 24) / 64} viewBox="0 0 64 24" fill="currentColor" aria-hidden="true">
    <path d={GUN_PATHS[id] ?? GUN_PATHS[1]} />
  </svg>
);
