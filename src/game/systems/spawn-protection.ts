import type { MatchMode } from '../types';

/** Opening spawns and other modes retain their usual cancellation rules. */
export function keepsSpawnShield(mode: MatchMode, deaths: number): boolean {
  return mode === 'TDM' && deaths > 0;
}

export function tickSpawnShield(seconds: number, dt: number): number {
  // Repeated 1/60 s steps can leave a tiny positive remainder after 120 ticks.
  return seconds - dt > 1e-9 ? seconds - dt : 0;
}
