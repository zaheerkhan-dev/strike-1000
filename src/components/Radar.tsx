/**
 * BP-02 minimap — rendered straight from the same solids array the physics
 * engine collides against, so the radar is always the true floorplan.
 * View box, floor grid and blip sizes all derive from the map's own bounds.
 * On maps with several storeys it shows the one the player is standing on, and
 * marks everyone else as above or below.
 */
import { memo, type ReactElement } from 'react';
import { ACTIVE_MAP, getMapDef } from '../game/map/active-map';
import type { MapDef } from '../game/map/map-def';
import type { AABB, MapId, RadarBlip } from '../game/types';

/** Which storey a pair of feet is on. */
function storeyAt(levels: { from: number }[], y: number): number {
  let level = 0;
  for (let i = 1; i < levels.length; i++) if (y >= levels[i].from) level = i;
  return level;
}

const floorplans = new Map<string, ReactElement>();

/** Floorplan of one storey, drawn once so 12 Hz radar refreshes only diff live blips. */
function floorplan(map: MapDef, level: number): ReactElement {
  const key = `${map.id}:${map.stage}:${level}`;
  const cached = floorplans.get(key);
  if (cached) return cached;

  const B = map.meta.bounds;
  let shown = map.solids;
  let ground: AABB[] = [];
  if (map.levels.length > 1) {
    const { floor } = map.levels[level];
    ground = shown.filter((s) => !s.noStand && Math.abs(s.maxY - floor) < 0.05);
    shown = shown.filter((s) => !s.unseen && s.minY < floor + 1.1 && s.maxY > floor + 0.7);
  }
  /* 4 m floor grid, derived independently from X and Z shell bounds. */
  const gridX: number[] = [];
  for (let g = Math.ceil(B.minX / 4) * 4; g <= B.maxX; g += 4) gridX.push(g);
  const gridZ: number[] = [];
  for (let g = Math.ceil(B.minZ / 4) * 4; g <= B.maxZ; g += 4) gridZ.push(g);
  const rect = (s: AABB) => ({ x: s.minX, y: s.minZ, width: s.maxX - s.minX, height: s.maxZ - s.minZ });

  const plan = (
    <>
      <rect x={B.minX} y={B.minZ} width={B.maxX - B.minX} height={B.maxZ - B.minZ} fill="#0d0b09" />
      {ground.map((s, i) => (
        <rect key={`g${i}`} {...rect(s)} fill="#1f1c17" />
      ))}
      {/* floor grid */}
      <g stroke="rgba(120,140,170,0.09)" strokeWidth={0.08}>
        {gridX.map((gx) => (
          <line key={`x${gx}`} x1={gx} y1={B.minZ} x2={gx} y2={B.maxZ} />
        ))}
        {gridZ.map((gz) => (
          <line key={`z${gz}`} x1={B.minX} y1={gz} x2={B.maxX} y2={gz} />
        ))}
      </g>

      {/* walls and pillars */}
      {shown.filter((s) => s.kind === 'stone').map((s, i) => (
        <rect key={`s${i}`} {...rect(s)} fill="#4a3f30" stroke="rgba(200,180,150,0.22)" strokeWidth={0.09} />
      ))}

      {/* cover */}
      {shown.filter((s) => s.kind === 'brick').map((s, i) => (
        <rect key={`b${i}`} {...rect(s)} fill="#a8503a" stroke="#d0735a" strokeWidth={0.1} />
      ))}
    </>
  );
  floorplans.set(key, plan);
  return plan;
}

export const Radar = memo(function Radar({
  blips,
  ffa = false,
  map: mapId,
  alarm = false,
  drop = null,
}: {
  blips: RadarBlip[];
  ffa?: boolean;
  /** Preview another map; defaults to the one being played. */
  map?: MapId;
  /** The siren is running: mark where the bomb kills. */
  alarm?: boolean;
  /** A supply crate, down or on its way. */
  drop?: { x: number; z: number } | null;
}) {
  const map = mapId ? getMapDef(mapId) : ACTIVE_MAP;
  const B = map.meta.bounds;
  /** Blip geometry keeps its on-screen size as the floorplan grows. */
  const S = map.meta.width / 36;
  const me = blips.find((b) => b.isPlayer);
  const level = me ? storeyAt(map.levels, me.y) : Math.min(1, map.levels.length - 1);
  return (
    <svg
      viewBox={`${B.minX} ${B.minZ} ${B.maxX - B.minX} ${B.maxZ - B.minZ}`}
      width="100%"
      height="100%"
      style={{ display: 'block', shapeRendering: 'crispEdges' }}
      aria-label={`${map.meta.name} radar`}
    >
      <defs>
        <clipPath id="radarClip">
          <rect x={B.minX} y={B.minZ} width={B.maxX - B.minX} height={B.maxZ - B.minZ} />
        </clipPath>
      </defs>
      <g clipPath="url(#radarClip)">
        {floorplan(map, level)}
        {alarm &&
          map.danger.map((d, i) => (
            <rect key={`d${i}`} x={d.minX} y={d.minZ} width={d.maxX - d.minX} height={d.maxZ - d.minZ} fill="rgba(240,60,40,0.34)" />
          ))}

        {drop && (
          <path d="M0 -1.9 L1.9 0 L0 1.9 L-1.9 0 Z" transform={`translate(${drop.x} ${drop.z}) scale(${S})`} fill="#ffd166" stroke="#0a0806" strokeWidth={0.35} />
        )}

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
            const other = storeyAt(map.levels, b.y) - level;
            return (
              <g key={`e${i}`} transform={`translate(${b.x} ${b.z}) scale(${S})`} opacity={b.spotted ? (other === 0 ? 1 : 0.62) : 0.42}>
                {other === 0 ? (
                  <circle r={1.35} fill={color} stroke="#0a0806" strokeWidth={0.3} />
                ) : (
                  <path
                    d={other > 0 ? 'M0 -1.6 L1.6 1.2 L-1.6 1.2 Z' : 'M0 1.6 L1.6 -1.2 L-1.6 -1.2 Z'}
                    fill={color}
                    stroke="#0a0806"
                    strokeWidth={0.3}
                  />
                )}
                {b.spotted && other === 0 && (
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
