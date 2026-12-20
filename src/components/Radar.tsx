/**
 * BP-02 minimap — rendered straight from the same solids array the physics
 * engine collides against, so the radar is always the true floorplan.
 * View box, floor grid and blip sizes all derive from `MAP_META`.
 */
import { memo } from 'react';
import { MAP_META, SOLIDS } from '../game/map/map-1000';
import type { RadarBlip } from '../game/types';

const STONE = SOLIDS.filter((s) => s.kind === 'stone');
const BRICK = SOLIDS.filter((s) => s.kind === 'brick');
const B = MAP_META.bounds;
const VB = `${B.minX} ${B.minZ} ${B.maxX - B.minX} ${B.maxZ - B.minZ}`;

/** 4 m floor grid, derived independently from X and Z shell bounds. */
const GRID_X: number[] = [];
for (let g = Math.ceil(B.minX / 4) * 4; g <= B.maxX; g += 4) GRID_X.push(g);
const GRID_Z: number[] = [];
for (let g = Math.ceil(B.minZ / 4) * 4; g <= B.maxZ; g += 4) GRID_Z.push(g);

/** Blip geometry keeps its on-screen size as the floorplan grows. */
const S = MAP_META.width / 36;

/** Static arena floorplan hoisted once so 12 Hz radar refreshes only diff live blips. */
const STATIC_RADAR_FLOORPLAN = (
  <>
    <rect
      x={B.minX}
      y={B.minZ}
      width={B.maxX - B.minX}
      height={B.maxZ - B.minZ}
      fill="#0d0b09"
    />
    {/* floor grid */}
    <g stroke="rgba(120,140,170,0.09)" strokeWidth={0.08}>
      {GRID_X.map((gx) => (
        <line key={`x${gx}`} x1={gx} y1={B.minZ} x2={gx} y2={B.maxZ} />
      ))}
      {GRID_Z.map((gz) => (
        <line key={`z${gz}`} x1={B.minX} y1={gz} x2={B.maxX} y2={gz} />
      ))}
    </g>

    {/* ashlar shell + pillars */}
    {STONE.map((s, i) => (
      <rect
        key={`s${i}`}
        x={s.minX}
        y={s.minZ}
        width={s.maxX - s.minX}
        height={s.maxZ - s.minZ}
        fill="#4a3f30"
        stroke="rgba(200,180,150,0.22)"
        strokeWidth={0.09}
      />
    ))}

    {/* 1.35 m brick cover */}
    {BRICK.map((s, i) => (
      <rect
        key={`b${i}`}
        x={s.minX}
        y={s.minZ}
        width={s.maxX - s.minX}
        height={s.maxZ - s.minZ}
        fill="#a8503a"
        stroke="#d0735a"
        strokeWidth={0.1}
      />
    ))}
  </>
);

export const Radar = memo(function Radar({ blips, ffa = false }: { blips: RadarBlip[]; ffa?: boolean }) {
  return (
    <svg
      viewBox={VB}
      width="100%"
      height="100%"
      style={{ display: 'block', shapeRendering: 'crispEdges' }}
      aria-label={`${MAP_META.name} radar`}
    >
      <defs>
        <clipPath id="radarClip">
          <rect x={B.minX} y={B.minZ} width={B.maxX - B.minX} height={B.maxZ - B.minZ} />
        </clipPath>
      </defs>
      <g clipPath="url(#radarClip)">
        {STATIC_RADAR_FLOORPLAN}

        {/* player view cone */}
        {blips
          .filter((b) => b.isPlayer && b.alive)
          .map((p, i) => {
            const yawDeg = -(p.yaw * 180) / Math.PI;
            return (
              <g key={`p${i}`} transform={`translate(${p.x} ${p.z}) rotate(${yawDeg}) scale(${S})`}>
                <path
                  d="M0 0 L -6.4 -11 A 12.8 12.8 0 0 1 6.4 -11 Z"
                  fill="rgba(249,115,22,0.16)"
                />
                <path d="M0 -2.9 L2.3 2.2 L0 1.1 L-2.3 2.2 Z" fill="#f97316" />
              </g>
            );
          })}

        {/* combatants */}
        {blips
          .filter((b) => !b.isPlayer && b.alive)
          .map((b, i) => {
            const yawDeg = -(b.yaw * 180) / Math.PI;
            const color = ffa ? '#e0674a' : b.team === 'CT' ? '#5b9bd5' : '#e0674a';
            return (
              <g key={`e${i}`} transform={`translate(${b.x} ${b.z}) scale(${S})`} opacity={b.spotted ? 1 : 0.42}>
                <circle r={1.35} fill={color} stroke="#0a0806" strokeWidth={0.3} />
                {b.spotted && (
                  <g transform={`rotate(${yawDeg})`}>
                    <path d="M0 -2.6 L0.9 -1.4 L-0.9 -1.4 Z" fill="#fff" opacity={0.85} />
                  </g>
                )}
              </g>
            );
          })}
      </g>
    </svg>
  );
});
