/**
 * Static arena builder.
 * Everything is merged by material → ~10 draw calls for the whole map.
 * Torches are instanced iron brackets + one instanced billboard flame draw.
 */
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import { TORCHES, PICKUPS, MAP_META } from '../map/map-1000';
import type { AABB } from '../types';
import type { TextureSet } from './textures';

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

/* ------------------------------------------------------- flame shader */

const FLAME_VERT = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec2 iScale;
  attribute float iPhase;
  uniform float uTime;
  varying vec2 vUv;
  varying float vFlicker;
  void main() {
    vUv = uv;
    float f = 0.86 + 0.10 * sin(uTime * 9.3 + iPhase)
                  + 0.06 * sin(uTime * 21.7 + iPhase * 2.1)
                  + 0.04 * sin(uTime * 3.1 + iPhase * 0.7);
    vFlicker = f;
    vec4 mv = modelViewMatrix * vec4(iOffset, 1.0);
    mv.xy += position.xy * iScale * f;
    gl_Position = projectionMatrix * mv;
  }
`;

const FLAME_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vFlicker;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    float a = t.a * uOpacity * (0.75 + vFlicker * 0.35);
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor * t.rgb * (1.15 + vFlicker * 0.5), a);
  }
`;

function instancedBillboards(
  mounts: { x: number; y: number; z: number; scale: number }[],
  width: number,
  height: number,
  texture: THREE.Texture,
  color: number,
  opacity: number,
): THREE.Mesh {
  const plane = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = plane.index;
  geo.setAttribute('position', plane.attributes.position);
  geo.setAttribute('uv', plane.attributes.uv);

  const n = mounts.length;
  const off = new Float32Array(n * 3);
  const sc = new Float32Array(n * 2);
  const ph = new Float32Array(n);
  mounts.forEach((m, i) => {
    off[i * 3] = m.x;
    off[i * 3 + 1] = m.y;
    off[i * 3 + 2] = m.z;
    sc[i * 2] = width * m.scale;
    sc[i * 2 + 1] = height * m.scale;
    ph[i] = i * 1.7 + Math.random() * 2;
  });
  geo.setAttribute('iOffset', new THREE.InstancedBufferAttribute(off, 3));
  geo.setAttribute('iScale', new THREE.InstancedBufferAttribute(sc, 2));
  geo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(ph, 1));
  geo.instanceCount = n;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 40);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: texture },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
    },
    vertexShader: FLAME_VERT,
    fragmentShader: FLAME_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

/* ------------------------------------------------------------- builder */

export interface StaticScene {
  group: THREE.Group;
  update: (time: number) => void;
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
    emissive: new THREE.Color(0x1c1409),
    emissiveIntensity: 0.55,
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
  // Emissive tint fakes the warm firelight pooling on the slab overhead,
  // which otherwise reads as a black void (its normals face down, away
  // from every light in the room).
  const ceilMat = new THREE.MeshStandardMaterial({
    map: ceilTex,
    roughness: 0.95,
    metalness: 0.0,
    color: 0xb6a184,
    emissive: new THREE.Color(0x241608),
    emissiveIntensity: 0.3,
    side: THREE.DoubleSide,
  });
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING_Y;
  group.add(ceiling);

  /* ------------------------------------------------- stone walls/pillars */
  const stoneGeo = boxesToGeometry(stoneSolids, 3.2);
  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stone,
    roughness: 0.93,
    metalness: 0.0,
    color: 0xd6c4a4,
    emissive: new THREE.Color(0x1e1206),
    emissiveIntensity: 0.8,
  });
  const stoneMesh = new THREE.Mesh(stoneGeo, stoneMat);
  group.add(stoneMesh);

  /* ------------------------------------------------------- brick cover */
  const brickGeo = boxesToGeometry(brickSolids, 1.2);
  const brickMat = new THREE.MeshStandardMaterial({
    map: textures.brick,
    roughness: 0.88,
    metalness: 0.0,
    color: 0xe2bda2,
    emissive: new THREE.Color(0x28120a),
    emissiveIntensity: 1.1,
  });
  const brickMesh = new THREE.Mesh(brickGeo, brickMat);
  group.add(brickMesh);

  /* --------------------------------------------- torch iron + brazier */
  const ironGeos: THREE.BufferGeometry[] = [];
  const brazierGeos: THREE.BufferGeometry[] = [];
  for (const t of TORCHES) {
    // wall plate
    const plate = boxGeo(0.34, 0.34, 0.06, 1);
    plate.translate(0, 0, 0.03);
    // arm
    const arm = boxGeo(0.09, 0.09, 0.34, 1);
    arm.translate(0, -0.12, 0.2);
    // diagonal brace
    const brace = boxGeo(0.05, 0.42, 0.05, 1);
    brace.rotateX(-0.72);
    brace.translate(0, -0.28, 0.16);
    // bowl (tapered cylinder)
    const bowl = new THREE.CylinderGeometry(0.19, 0.1, 0.2, 10, 1, true);
    bowl.translate(0, 0.02, 0.4);
    const lip = new THREE.TorusGeometry(0.19, 0.026, 4, 12);
    lip.rotateX(Math.PI / 2);
    lip.translate(0, 0.12, 0.4);
    // mount transform
    const m = new THREE.Matrix4().makeRotationY(t.yaw);
    m.setPosition(t.x, t.y, t.z);
    for (const g of [plate, arm, brace]) {
      g.applyMatrix4(m);
      ironGeos.push(g);
    }
    for (const g of [bowl, lip]) {
      g.applyMatrix4(m);
      brazierGeos.push(g);
    }
  }
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x2a241e,
    roughness: 0.62,
    metalness: 0.72,
    emissive: new THREE.Color(0x140a02),
  });
  const ironMesh = new THREE.Mesh(mergeGeometries(ironGeos), ironMat);
  group.add(ironMesh);

  const brazierMat = new THREE.MeshStandardMaterial({
    color: 0x6a5c48,
    roughness: 0.9,
    metalness: 0.05,
    map: textures.stone,
    emissive: new THREE.Color(0x3a1c05),
    emissiveIntensity: 0.9,
  });
  const brazierMesh = new THREE.Mesh(mergeGeometries(brazierGeos), brazierMat);
  group.add(brazierMesh);

  /* ------------------------------------------------------ flame sprites */
  const flameMounts = TORCHES.map((t) => {
    const m = new THREE.Matrix4().makeRotationY(t.yaw);
    const v = new THREE.Vector3(0, 0.16, 0.4).applyMatrix4(m);
    return { x: t.x + v.x, y: t.y + v.y, z: t.z + v.z, scale: t.scale };
  });
  const flames = instancedBillboards(flameMounts, 0.52, 0.8, textures.flame, 0xffb15e, 0.95);
  group.add(flames);
  const halos = instancedBillboards(flameMounts, 1.95, 2.2, textures.glow, 0xff8a30, 0.34);
  halos.renderOrder = 2;
  group.add(halos);

  /* ------------------------------------------------------ pooled lights */
  const lightDefs: { x: number; y: number; z: number; intensity: number }[] = [
    { x: 0, y: 2.55, z: -2.6, intensity: 30 },
    { x: 0, y: 2.55, z: 2.6, intensity: 30 },
    { x: -7.6, y: 2.5, z: 0, intensity: 22 },
    { x: 7.6, y: 2.5, z: 0, intensity: 22 },
    { x: -14.2, y: 2.45, z: 0, intensity: 18 },
    { x: 14.2, y: 2.45, z: 0, intensity: 18 },
    { x: 0, y: 2.5, z: -13.2, intensity: 22 },
    { x: 0, y: 2.5, z: 13.2, intensity: 22 },
  ];
  const lights: THREE.PointLight[] = [];
  const lightPhase: number[] = [];
  const lightBase: number[] = [];
  lightDefs.forEach((d, i) => {
    const l = new THREE.PointLight(0xffa851, d.intensity, 23, 2);
    l.position.set(d.x, d.y, d.z);
    l.castShadow = false;
    group.add(l);
    lights.push(l);
    lightBase.push(d.intensity);
    lightPhase.push(i * 2.3 + Math.random());
  });

  // Warm subterranean bounce. The old fill was 0x3a2c1d — almost black once
  // converted to linear space — which dropped every surface outside a torch
  // pool into mud. This is the room's real base exposure.
  const ambient = new THREE.AmbientLight(0x8a7358, 0.85);
  group.add(ambient);
  // sky = ceiling bounce, ground = floor bounce. Both warm so the low slab
  // ceiling and the floor never read as black voids.
  const hemi = new THREE.HemisphereLight(0x9c8664, 0x4e3f2e, 1.05);
  group.add(hemi);
  // crisp cool-neutral rim/fill so CT and T gear details read sharply against warm stone
  const fill = new THREE.DirectionalLight(0xb8cde8, 0.65);
  fill.position.set(0.4, 1, 0.25);
  group.add(fill);
  // upward bounce off the earthen floor onto the ceiling slab
  const bounce = new THREE.DirectionalLight(0xffb877, 0.3);
  bounce.position.set(0, -1, 0.15);
  group.add(bounce);

  /* ------------------------------------------------------- floor pickups */
  // Low-poly tactical rifle silhouette lying flat on the floor (single instanced draw call)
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
  const flameMat = flames.material as THREE.ShaderMaterial;
  const haloMat = halos.material as THREE.ShaderMaterial;

  const update = (time: number): void => {
    flameMat.uniforms.uTime.value = time;
    haloMat.uniforms.uTime.value = time;
    for (let i = 0; i < lights.length; i++) {
      const p = lightPhase[i];
      const flicker =
        0.84 +
        0.11 * Math.sin(time * 8.7 + p) +
        0.05 * Math.sin(time * 19.3 + p * 1.9) +
        0.03 * Math.sin(time * 2.6 + p * 0.6);
      lights[i].intensity = lightBase[i] * flicker;
    }
    // slow pickup rotation shimmer
    pickups.rotation.y = 0;
  };

  const dispose = (): void => {
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    group.clear();
  };

  return { group, update, dispose, drawCalls: 11 };
}
