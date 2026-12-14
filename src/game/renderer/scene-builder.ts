/**
 * Static arena builder.
 * Merges stone walls/pillars & brick cover by material, mounts Cycles-baked
 * PBR sandstone maps + instanced 3D interlocking corner quoins + destructible
 * 3-part Blender wall braziers with live GLSL fire & dynamic corridor lighting.
 */
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import { SOLIDS, TORCHES, PICKUPS, MAP_META } from '../map/map-1000';
import type { AABB } from '../types';
import type { TextureSet } from './textures';
import { BrazierSystem, type BrazierHit } from './brazier-system';
import { QuoinSystem } from './quoin-system';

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

export interface StaticScene {
  group: THREE.Group;
  update: (time: number, dt?: number) => void;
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
  reset: () => void;
  dispose: () => void;
  drawCalls: number;
}

export function buildStaticScene(
  stoneSolids: AABB[],
  brickSolids: AABB[],
  textures: TextureSet,
): StaticScene {
  const group = new THREE.Group();
  group.name = 'arena';

  /* ------------------------------------------------------------ floor */
  const floorTex = textures.floor;
  floorTex.repeat.set(1, 1);
  const floorGeo = new THREE.PlaneGeometry(MAP_META.width + 2, MAP_META.depth + 2, 1, 1);
  const fuv = floorGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < fuv.count; i++) fuv.setXY(i, fuv.getX(i) * 10, fuv.getY(i) * 10);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.96,
    metalness: 0.0,
    color: 0xe4d4b2,
    emissive: new THREE.Color(0x161008),
    emissiveIntensity: 0.42,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = false;
  group.add(floor);

  /* ---------------------------------------------------------- ceiling */
  const ceilTex = textures.ceiling;
  const ceilGeo = new THREE.PlaneGeometry(MAP_META.width + 2, MAP_META.depth + 2, 1, 1);
  const cuv = ceilGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < cuv.count; i++) cuv.setXY(i, cuv.getX(i) * 9, cuv.getY(i) * 9);
  const ceilMat = new THREE.MeshStandardMaterial({
    map: ceilTex,
    roughness: 0.95,
    metalness: 0.0,
    color: 0xb09a7c,
    emissive: new THREE.Color(0x1e1308),
    emissiveIntensity: 0.28,
    side: THREE.DoubleSide,
  });
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING_Y;
  group.add(ceiling);

  /* ------------------------------------------------- stone walls/pillars */
  // Exact 3.2m x 3.2m seamless Cycles-baked sandstone ashlar PBR + normal + ORM
  const stoneGeo = boxesToGeometry(stoneSolids, 3.2);
  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone,
    normalMap: textures.stoneNormal,
    normalScale: new THREE.Vector2(1.48, 1.48),
    roughnessMap: textures.stoneOrm,
    roughness: 1.0,
    aoMap: textures.stoneOrm,
    aoMapIntensity: 0.78,
    metalness: 0.0,
    color: 0xe6dcd0,
    emissive: new THREE.Color(0x0b0703),
    emissiveIntensity: 0.18,
  });
  const stoneMesh = new THREE.Mesh(stoneGeo, stoneMat);
  group.add(stoneMesh);

  /* ----------------------------------------- 3D interlocking corner quoins */
  const quoins = new QuoinSystem(stoneSolids);
  group.add(quoins.group);

  /* ------------------------------------------------------- brick cover */
  const brickGeo = boxesToGeometry(brickSolids, 1.2);
  const brickMat = new THREE.MeshStandardMaterial({
    map: textures.brick,
    roughness: 0.88,
    metalness: 0.0,
    color: 0xe2bda2,
    emissive: new THREE.Color(0x220f08),
    emissiveIntensity: 0.75,
  });
  const brickMesh = new THREE.Mesh(brickGeo, brickMat);
  group.add(brickMesh);

  /* ----------------------------------- destructible 3-part wall braziers */
  const braziers = new BrazierSystem(TORCHES, SOLIDS, textures);
  group.add(braziers.group);

  /* ------------------------------------------------------ pooled lights */
  const lightDefs: { x: number; y: number; z: number; intensity: number }[] = [
    { x: 0, y: 2.55, z: -2.6, intensity: 30 },
    { x: 0, y: 2.55, z: 2.6, intensity: 30 },
    { x: -7.6, y: 2.5, z: 0, intensity: 24 },
    { x: 7.6, y: 2.5, z: 0, intensity: 24 },
    { x: -14.2, y: 2.45, z: 0, intensity: 20 },
    { x: 14.2, y: 2.45, z: 0, intensity: 20 },
    { x: 0, y: 2.5, z: -13.2, intensity: 24 },
    { x: 0, y: 2.5, z: 13.2, intensity: 24 },
  ];
  const lights: THREE.PointLight[] = [];
  const lightPhase: number[] = [];
  const lightBase: number[] = [];
  const lightTorches: number[][] = [];

  lightDefs.forEach((d, i) => {
    const l = new THREE.PointLight(0xffa042, d.intensity, 24, 2);
    l.position.set(d.x, d.y, d.z);
    l.castShadow = false;
    group.add(l);
    lights.push(l);
    lightBase.push(d.intensity);
    lightPhase.push(i * 2.3 + Math.random());

    // Bind each pooled corridor light to its nearest torches for tactical dimming
    const scored = TORCHES.map((t, ti) => ({
      ti,
      dist: Math.hypot(t.x - d.x, t.z - d.z),
    })).sort((a, b) => a.dist - b.dist);
    const nearby = scored.filter((s) => s.dist <= 9.2).map((s) => s.ti);
    lightTorches.push(nearby.length > 0 ? nearby : scored.slice(0, 2).map((s) => s.ti));
  });

  // Balanced subterranean fill so normal-mapped stone relief reads richly under
  // torchlight pools while keeping CT/T silhouettes readable everywhere.
  const ambient = new THREE.AmbientLight(0x887056, 0.56);
  group.add(ambient);
  const hemi = new THREE.HemisphereLight(0x9a8360, 0x4b3b2a, 0.78);
  group.add(hemi);
  const fill = new THREE.DirectionalLight(0xb8cde8, 0.52);
  fill.position.set(0.4, 1, 0.25);
  group.add(fill);
  const bounce = new THREE.DirectionalLight(0xffb877, 0.28);
  bounce.position.set(0, -1, 0.15);
  group.add(bounce);

  /* ------------------------------------------------------- floor pickups */
  const pkReceiver = boxGeo(0.055, 0.075, 0.28, 1);
  const pkBarrel = boxGeo(0.022, 0.024, 0.28, 1);
  pkBarrel.translate(0, 0.012, -0.25);
  const pkStock = boxGeo(0.046, 0.082, 0.2, 1);
  pkStock.translate(0, -0.008, 0.22);
  const pkMag = boxGeo(0.034, 0.13, 0.06, 1);
  pkMag.rotateX(0.22);
  pkMag.translate(0, -0.085, -0.05);
  const pickupBoxGeo = mergeGeometries([pkReceiver, pkBarrel, pkStock, pkMag]);
  pickupBoxGeo.rotateZ(Math.PI / 2);
  const pickupMat = new THREE.MeshStandardMaterial({
    color: 0x45474e,
    roughness: 0.44,
    metalness: 0.52,
    emissive: new THREE.Color(0x2e1e0a),
    emissiveIntensity: 0.85,
  });
  const pickups = new THREE.InstancedMesh(pickupBoxGeo, pickupMat, PICKUPS.length);
  const glowPlane = new THREE.PlaneGeometry(0.9, 0.9);
  const glowMat = new THREE.MeshBasicMaterial({
    map: textures.glow,
    color: 0xffa848,
    transparent: true,
    opacity: 0.4,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pickupGlow = new THREE.InstancedMesh(glowPlane, glowMat, PICKUPS.length);
  const mat4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qFlat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const scl = new THREE.Vector3(1, 1, 1);
  PICKUPS.forEach((p, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.7);
    mat4.compose(new THREE.Vector3(p.x, 0.05, p.z), q, scl);
    pickups.setMatrixAt(i, mat4);
    mat4.compose(new THREE.Vector3(p.x, 0.025, p.z), qFlat, scl);
    pickupGlow.setMatrixAt(i, mat4);
  });
  pickups.instanceMatrix.needsUpdate = true;
  pickupGlow.instanceMatrix.needsUpdate = true;
  pickupGlow.renderOrder = 1;
  group.add(pickups);
  group.add(pickupGlow);

  /* ------------------------------------------------------------ update */
  let prevTime = 0;

  const update = (time: number, dt?: number): void => {
    const stepDt = dt !== undefined ? dt : Math.max(0, Math.min(0.05, time - prevTime));
    prevTime = time;
    braziers.update(time, stepDt);

    for (let i = 0; i < lights.length; i++) {
      const linked = lightTorches[i];
      let sum = 0;
      for (let k = 0; k < linked.length; k++) sum += braziers.lightFactors[linked[k]];
      const aliveRatio = linked.length > 0 ? sum / linked.length : 1;
      const p = lightPhase[i];
      const flicker =
        0.84 +
        0.11 * Math.sin(time * 8.7 + p) +
        0.05 * Math.sin(time * 19.3 + p * 1.9) +
        0.03 * Math.sin(time * 2.6 + p * 0.6);
      lights[i].intensity = lightBase[i] * flicker * (0.16 + 0.84 * aliveRatio);
    }
    pickups.rotation.y = 0;
  };

  const reset = (): void => {
    braziers.reset();
  };

  const dispose = (): void => {
    braziers.dispose();
    quoins.dispose();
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
    update,
    raycastBrazier: (ox, oy, oz, dx, dy, dz, maxT) =>
      braziers.raycastHit(ox, oy, oz, dx, dy, dz, maxT),
    destroyBrazier: (index, dx, dy, dz) => braziers.destroyAt(index, dx, dy, dz),
    reset,
    dispose,
    drawCalls: 14,
  };
}
