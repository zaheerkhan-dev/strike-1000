/**
 * Static arena builder.
 * Mounts real 2K photogrammetry PBR materials across the entire subterranean
 * arena: calm compacted earthen-concrete floor, weathered concrete ceiling with
 * structural 3D rusted steel I-beams, true 2-layer physical breakaway sandstone
 * over bulletproof red-brick walls/pillars, photogrammetry red-brick cover, and
 * destructible 3-part Blender wall braziers with live GLSL fire.
 */
import { WEAPON_ORDER } from '../weapons/weapon-specs';
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import { SOLIDS, TORCHES, PICKUPS, MAP_META } from '../map/active-map';
import { BEAM_LINES } from '../map/map-1000';
import type { AABB, WeaponId } from '../types';
import { bindTexture, type TextureSet } from './textures';
import { BrazierSystem, type BrazierHit } from './brazier-system';
import { LightingDirector } from './lighting-director';
import type { BombEvent } from '../systems/bomb-event';
import type { PerfProfile } from './perf-config';
import { PickupSystem, type PickupHit } from './pickup-system';
import {
  DestructibleWallSystem,
  TILE_BRICK,
  type WallDamageResult,
} from './destructible-walls';
import { buildVaultTrim } from './vault-trim';

/* ------------------------------------------------------- geometry utils */

export function boxGeo(w: number, h: number, d: number, uvScale = 1): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry face order: +X, -X, +Y, -Y, +Z, -Z (4 verts each)
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, (uv.getX(k) * dims[f][0]) / uvScale, (uv.getY(k) * dims[f][1]) / uvScale);
    }
  }
  uv.needsUpdate = true;
  return g;
}

export function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : 0;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of geos) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute;
    pos.set(p.array as unknown as number[], vo * 3);
    nor.set(n.array as unknown as number[], vo * 3);
    uv.set(t.array as unknown as number[], vo * 2);
    const gi = g.index;
    if (gi) {
      const arr = gi.array as unknown as number[];
      for (let i = 0; i < arr.length; i++) idx[io + i] = arr[i] + vo;
      io += arr.length;
    }
    vo += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/** One merged geometry for a list of AABBs (full height boxes). */
function boxesToGeometry(boxes: AABB[], uvScale: number): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  for (const b of boxes) {
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const d = b.maxZ - b.minZ;
    const g = boxGeo(w, h, d, uvScale);
    g.translate((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
    geos.push(g);
  }
  return mergeGeometries(geos);
}

/* ------------------------------------------------------------- builder */

/** Extra controls of maps that change during the match. */
export interface StagedScene {
  /** Do one small slice of building the later stages. Returns true while there is more. */
  prepare: () => boolean;
  /** Show the active map stage: its blocks, light and sky. */
  setStage: (stage: number) => void;
  update: (ev: BombEvent, dt: number) => void;
}

export interface StaticScene {
  /** The night version's fireworks over the garden. */
  night?: (fireworks: boolean, time: number, dt: number) => void;
  group: THREE.Group;
  staged?: StagedScene;
  /** Resolves once everything the first picture needs is there. */
  ready?: () => Promise<void>;
  /** The match begins: from now on anything new is put up bit by bit. */
  begin?: () => void;
  walls: Pick<DestructibleWallSystem, 'onCellBroken'>;
  update: (
    time: number,
    dt?: number,
    frustum?: THREE.Frustum,
    camX?: number,
    camZ?: number,
    camFwdX?: number,
    camFwdZ?: number,
    camY?: number,
  ) => void;
  setProfile: (profile: PerfProfile) => void;
  triggerBlastLight: (
    x: number,
    y: number,
    z: number,
    colorHex: number,
    peak: number,
    duration: number,
    distance: number,
  ) => void;
  getActiveLightCount: () => number;
  getVisibleBrazierCount: () => number;
  sampleNearestBrazierLight: (
    px: number,
    py: number,
    pz: number,
    out: { x: number; y: number; z: number; intensity: number },
  ) => void;
  raycastBrazier: (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxT: number,
  ) => BrazierHit | null;
  destroyBrazier: (index: number, dx: number, dy: number, dz: number) => boolean;
  kickBrazier: (
    index: number,
    part: 0 | 1,
    dx: number,
    dy: number,
    dz: number,
    damage: number,
  ) => boolean;
  raycastPickup: (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxT: number,
  ) => PickupHit | null;
  kickPickup: (
    index: number,
    dx: number,
    dy: number,
    dz: number,
    damage: number,
    hx: number,
    hy: number,
    hz: number,
  ) => boolean;
  blastPickups: (cx: number, cy: number, cz: number, radius: number) => number;
  pickupX: (index: number) => number;
  pickupY: (index: number) => number;
  pickupZ: (index: number) => number;
  damageWall: (
    solidIndex: number,
    hx: number,
    hy: number,
    hz: number,
    nx: number,
    ny: number,
    nz: number,
    dx: number,
    dy: number,
    dz: number,
    weaponDamage: number,
    weaponId: WeaponId,
  ) => WallDamageResult;
  blastWalls: (cx: number, cy: number, cz: number, radius: number) => number;
  blastBraziers: (cx: number, cy: number, cz: number, radius: number) => number;
  getWallStats: () => { totalCells: number; brokenCells: number; activeDebris: number };
  reset: () => void;
  dispose: () => void;
  drawCalls: number;
}

/**
 * Structural 3D rusted steel ceiling I-beams (1 merged draw call).
 * Every beam line comes from `BEAM_LINES` — pillar faces, wall faces and bay
 * boundaries — so the ceiling rhythm can never drift off the floorplan.
 * Section sizes scale with `CEILING_Y` so the +15 % headroom keeps its mass.
 */
function buildCeilingBeamsGeometry(): THREE.BufferGeometry {
  const k = CEILING_Y / 3.2; // BP-01 section × headroom ratio
  const beamZs = BEAM_LINES.z;
  const girderXs = BEAM_LINES.x;
  const spanX = MAP_META.width + 0.6;
  const spanZ = MAP_META.depth + 0.6;
  const parts: THREE.BufferGeometry[] = [];

  for (let i = 0; i < beamZs.length; i++) {
    const z = beamZs[i];
    // Vertical steel web tucked flush against the ceiling slab
    const web = boxGeo(spanX, 0.112 * k, 0.056 * k, 1.5);
    web.translate(0, CEILING_Y - 0.056 * k, z);
    parts.push(web);
    // Lower horizontal flange catching warm torchlight rims
    const flange = boxGeo(spanX, 0.026 * k, 0.175 * k, 1.5);
    flange.translate(0, CEILING_Y - 0.112 * k, z);
    parts.push(flange);
  }

  // Primary N-S structural girders over every pillar / pier / hall-wall line so
  // the E-W corridors also get an overhead rhythm without a busy grid.
  for (let i = 0; i < girderXs.length; i++) {
    const x = girderXs[i];
    const web = boxGeo(0.058 * k, 0.104 * k, spanZ, 1.5);
    web.translate(x, CEILING_Y - 0.052 * k, 0);
    parts.push(web);
    const flange = boxGeo(0.170 * k, 0.024 * k, spanZ, 1.5);
    flange.translate(x, CEILING_Y - 0.104 * k, 0);
    parts.push(flange);
  }

  // Web stiffeners along every beam, and a bolted plate where beam meets girder.
  for (const z of beamZs) {
    for (let x = -spanX / 2 + 0.8; x < spanX / 2 - 0.4; x += 1.6) {
      const rib = boxGeo(0.03 * k, 0.096 * k, 0.13 * k, 1.5);
      rib.translate(x, CEILING_Y - 0.052 * k, z);
      parts.push(rib);
    }
    for (const x of girderXs) {
      const plate = boxGeo(0.27 * k, 0.014 * k, 0.25 * k, 1.5);
      plate.translate(x, CEILING_Y - 0.132 * k, z);
      parts.push(plate);
      for (const dx of [-0.095, 0.095]) {
        for (const dz of [-0.085, 0.085]) {
          const bolt = boxGeo(0.032 * k, 0.018 * k, 0.032 * k, 1.5);
          bolt.translate(x + dx * k, CEILING_Y - 0.147 * k, z + dz * k);
          parts.push(bolt);
        }
      }
    }
  }

  return mergeGeometries(parts);
}

/**
 * Soft quadratic contact-AO gradient strip along every wall/pillar/brick floor base
 * AND stone wall-to-ceiling crown (1 merged draw call) so the arena feels naturally
 * grounded without harsh cast-shadow noise.
 */
function buildContactAoTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    for (let y = 0; y < 64; y++) {
      const t = y / 63; // 0 = tight against wall, 1 = outer floor/ceiling fade
      const a = Math.pow(1 - t, 2.15) * 0.50;
      ctx.fillStyle = `rgba(14, 10, 7, ${a.toFixed(4)})`;
      ctx.fillRect(0, y, 4, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function buildContactAoGeometry(allSolids: AABB[], stoneSolids: AABB[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const pushStrip = (
    x0: number, z0: number, x1: number, z1: number,
    nx: number, nz: number,
    y: number, width: number, facingUp: boolean,
  ) => {
    const base = pos.length / 3;
    const ny = facingUp ? 1 : -1;
    // Inner edge (against wall, v = 0 -> dark AO) & outer edge (v = 1 -> transparent)
    const ox0 = x0 + nx * width;
    const oz0 = z0 + nz * width;
    const ox1 = x1 + nx * width;
    const oz1 = z1 + nz * width;
    pos.push(x0, y, z0, x1, y, z1, ox1, y, oz1, ox0, y, oz0);
    nor.push(0, ny, 0, 0, ny, 0, 0, ny, 0, 0, ny, 0);
    // CanvasTexture default flipY=true maps v=1 to top (y=0, dark) and v=0 to bottom (y=63, clear)
    uv.push(0, 1, 1, 1, 1, 0, 0, 0);
    if (facingUp) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };

  const addBoxStrips = (boxes: AABB[], y: number, w: number, facingUp: boolean) => {
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      // +Z face strip (extends toward +Z)
      pushStrip(b.minX, b.maxZ, b.maxX, b.maxZ, 0, 1, y, w, facingUp);
      // -Z face strip (extends toward -Z)
      pushStrip(b.maxX, b.minZ, b.minX, b.minZ, 0, -1, y, w, facingUp);
      // +X face strip (extends toward +X)
      pushStrip(b.maxX, b.maxZ, b.maxX, b.minZ, 1, 0, y, w, facingUp);
      // -X face strip (extends toward -X)
      pushStrip(b.minX, b.minZ, b.minX, b.maxZ, -1, 0, y, w, facingUp);
    }
  };

  const k = CEILING_Y / 3.2; // strip width follows the +15 % headroom
  // Floor contact shadow around ALL walls, pillars & red-brick cover
  addBoxStrips(allSolids, 0.004, 0.30 * k, true);
  // Subtle ceiling-wall junction contact AO around full-height stone solids
  addBoxStrips(stoneSolids, CEILING_Y - 0.005, 0.24 * k, false);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export function buildStaticScene(
  stoneSolids: AABB[],
  brickSolids: AABB[],
  textures: TextureSet,
  profile: PerfProfile,
): StaticScene {
  const group = new THREE.Group();
  group.name = 'arena';

  /* ------------------------------------------------------------ floor */
  // Calm, low-noise compacted earthen-concrete photogrammetry floor at exact 2.0 m
  // scan scale so bots, pickups, tracers, and fallen sandstone rubble read crisply.
  const floorTex = textures.floor;
  floorTex.repeat.set(1, 1);
  const floorGeo = new THREE.PlaneGeometry(MAP_META.width + 2, MAP_META.depth + 2, 1, 1);
  const fuv = floorGeo.attributes.uv as THREE.BufferAttribute;
  const floorRepX = (MAP_META.width + 2) / 2;
  const floorRepZ = (MAP_META.depth + 2) / 2;
  for (let i = 0; i < fuv.count; i++) fuv.setXY(i, fuv.getX(i) * floorRepX, fuv.getY(i) * floorRepZ);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    normalMap: textures.floorNormal,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: textures.floorOrm,
    roughness: 1.0,
    aoMap: textures.floorOrm,
    aoMapIntensity: 0.56,
    metalness: 0.0,
    color: 0xcabaa4,
    emissive: new THREE.Color(0x110d08),
    emissiveIntensity: 0.22,
  });
  bindTexture(textures, 'floor', floorMat, 'map');
  bindTexture(textures, 'floorNormal', floorMat, 'normalMap');
  bindTexture(textures, 'floorOrm', floorMat, 'roughnessMap');
  bindTexture(textures, 'floorOrm', floorMat, 'aoMap');
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = false;
  group.add(floor);

  /* --------------------------------------- ceiling slabs + steel I-beams */
  const ceilTex = textures.ceiling;
  const ceilGeo = new THREE.PlaneGeometry(MAP_META.width + 2, MAP_META.depth + 2, 1, 1);
  const cuv = ceilGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < cuv.count; i++) cuv.setXY(i, cuv.getX(i) * floorRepX, cuv.getY(i) * floorRepZ);
  const ceilMat = new THREE.MeshStandardMaterial({
    map: ceilTex,
    normalMap: textures.ceilingNormal,
    normalScale: new THREE.Vector2(0.96, 0.96),
    roughnessMap: textures.ceilingOrm,
    roughness: 1.0,
    aoMap: textures.ceilingOrm,
    aoMapIntensity: 0.58,
    metalness: 0.0,
    color: 0xd6c8b6,
    emissive: new THREE.Color(0x1c150e),
    emissiveIntensity: 0.28,
    side: THREE.FrontSide,
  });
  bindTexture(textures, 'ceiling', ceilMat, 'map');
  bindTexture(textures, 'ceilingNormal', ceilMat, 'normalMap');
  bindTexture(textures, 'ceilingOrm', ceilMat, 'roughnessMap');
  bindTexture(textures, 'ceilingOrm', ceilMat, 'aoMap');
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING_Y;
  group.add(ceiling);

  const beamsGeo = buildCeilingBeamsGeometry();
  const beamsMat = new THREE.MeshStandardMaterial({
    color: 0x3f2d20,
    normalMap: textures.ceilingNormal,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: 0.66,
    metalness: 0.45,
    emissive: new THREE.Color(0x180e07),
    emissiveIntensity: 0.26,
  });
  bindTexture(textures, 'ceilingNormal', beamsMat, 'normalMap');
  const ceilingBeams = new THREE.Mesh(beamsGeo, beamsMat);
  ceilingBeams.name = 'ceiling-steel-beams';
  group.add(ceilingBeams);

  /* --------------------------------------- grounded wall-to-floor/roof AO */
  const contactAoTex = buildContactAoTexture();
  const contactAoGeo = buildContactAoGeometry(SOLIDS, stoneSolids);
  const contactAoMat = new THREE.MeshBasicMaterial({
    map: contactAoTex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const contactAoMesh = new THREE.Mesh(contactAoGeo, contactAoMat);
  contactAoMesh.name = 'contact-ao-strips';
  contactAoMesh.renderOrder = 1;
  group.add(contactAoMesh);

  /* ---------------------------- 2-layer breakable stone walls & pillars */
  const walls = new DestructibleWallSystem(stoneSolids, SOLIDS, TORCHES, textures);
  group.add(walls.group);

  /* ------------------------------------------------------- brick cover */
  const brickGeo = boxesToGeometry(brickSolids, TILE_BRICK);
  const brickMat = new THREE.MeshStandardMaterial({
    map: textures.brick,
    normalMap: textures.brickNormal,
    normalScale: new THREE.Vector2(0.92, 0.92),
    roughnessMap: textures.brickOrm,
    roughness: 1.0,
    aoMap: textures.brickOrm,
    aoMapIntensity: 0.55,
    metalness: 0.0,
    color: 0xf2e2d8,
    emissive: new THREE.Color(0x1b0b06),
    emissiveIntensity: 0.26,
  });
  bindTexture(textures, 'brick', brickMat, 'map');
  bindTexture(textures, 'brickNormal', brickMat, 'normalMap');
  bindTexture(textures, 'brickOrm', brickMat, 'roughnessMap');
  bindTexture(textures, 'brickOrm', brickMat, 'aoMap');
  const brickMesh = new THREE.Mesh(brickGeo, brickMat);
  group.add(brickMesh);
  group.add(buildVaultTrim(brickSolids, SOLIDS, textures));

  /* ----------------------------------- destructible 3-part wall braziers */
  const braziers = new BrazierSystem(TORCHES, SOLIDS, textures, profile);
  group.add(braziers.group);

  /* -------------------------- dynamic nearest-N corridor lighting director */
  const lighting = new LightingDirector(TORCHES, profile);
  group.add(lighting.group);

  /* --------------------------------------------- shootable floor pickups */
  const pickups = new PickupSystem(PICKUPS, SOLIDS, textures.glow);
  group.add(pickups.group);

  /* Async upgrade of the floor pads to real LOD2 InstancedMeshes (one draw call per weapon) */
  for (const id of WEAPON_ORDER) pickups.hydrateAuthored(id);

  /* ------------------------------------------------------------ update */
  let prevTime = 0;

  const update = (
    time: number,
    dt?: number,
    frustum?: THREE.Frustum,
    camX?: number,
    camZ?: number,
    camFwdX?: number,
    camFwdZ?: number,
  ): void => {
    const stepDt = dt !== undefined ? dt : Math.max(0, Math.min(0.05, time - prevTime));
    prevTime = time;
    braziers.update(time, stepDt, frustum, camX, camZ);
    walls.update(stepDt);
    pickups.update(stepDt);
    lighting.update(
      time,
      stepDt,
      camX ?? 0,
      camZ ?? 0,
      camFwdX ?? 0,
      camFwdZ ?? -1,
      braziers.lightFactors,
    );
  };

  const setProfile = (next: PerfProfile): void => {
    braziers.setProfile(next);
    lighting.setProfile(next);
  };

  const reset = (): void => {
    braziers.reset();
    walls.reset();
    pickups.reset();
    lighting.reset();
  };

  const dispose = (): void => {
    braziers.dispose();
    walls.dispose();
    pickups.dispose();
    lighting.dispose();
    contactAoTex.dispose();
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    group.clear();
  };

  return {
    group,
    walls,
    update,
    setProfile,
    triggerBlastLight: (x, y, z, colorHex, peak, duration, distance) =>
      lighting.triggerBurst(x, y, z, colorHex, peak, duration, distance),
    getActiveLightCount: () => lighting.activeLightCount,
    getVisibleBrazierCount: () => braziers.visibleCount,
    sampleNearestBrazierLight: (px, py, pz, out) =>
      braziers.sampleNearestLight(px, py, pz, out),
    raycastBrazier: (ox, oy, oz, dx, dy, dz, maxT) =>
      braziers.raycastHit(ox, oy, oz, dx, dy, dz, maxT),
    destroyBrazier: (index, dx, dy, dz) => braziers.destroyAt(index, dx, dy, dz),
    kickBrazier: (index, part, dx, dy, dz, damage) =>
      braziers.kickAt(index, part, dx, dy, dz, damage),
    raycastPickup: (ox, oy, oz, dx, dy, dz, maxT) =>
      pickups.raycastHit(ox, oy, oz, dx, dy, dz, maxT),
    kickPickup: (index, dx, dy, dz, damage, hx, hy, hz) =>
      pickups.kickAt(index, dx, dy, dz, damage, hx, hy, hz),
    blastPickups: (cx, cy, cz, radius) => pickups.blastNear(cx, cy, cz, radius),
    pickupX: (index) => pickups.x(index),
    pickupY: (index) => pickups.y(index),
    pickupZ: (index) => pickups.z(index),
    damageWall: (
      solidIndex,
      hx,
      hy,
      hz,
      nx,
      ny,
      nz,
      dx,
      dy,
      dz,
      weaponDamage,
      weaponId,
    ) => walls.damageAt(solidIndex, hx, hy, hz, nx, ny, nz, dx, dy, dz, weaponDamage, weaponId),
    blastWalls: (cx, cy, cz, radius) => walls.blastAt(cx, cy, cz, radius),
    blastBraziers: (cx, cy, cz, radius) => braziers.blastNear(cx, cy, cz, radius),
    getWallStats: () => walls.getStats(),
    reset,
    dispose,
    drawCalls: 14,
  };
}
