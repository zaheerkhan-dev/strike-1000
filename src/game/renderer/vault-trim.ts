/**
 * The vault map's finer parts: capstones on the low brick cover, grit along the
 * foot of every wall, and rougher rubble. All of it is flush or ankle-high, so
 * the boxes that stop you are still what you see.
 */
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import type { AABB } from '../types';
import { bindTexture, type TextureSet } from './textures';

/** Repeatable random, so the grit lies the same way every match. */
function seeded(seed: number): () => number {
  let n = seed;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
}

/** A row of overhanging stones along the top of each low brick wall. */
function capstones(brickSolids: AABB[], textures: TextureSet, rnd: () => number): THREE.InstancedMesh {
  const spots: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  for (const b of brickSolids) {
    if (b.maxY >= CEILING_Y - 0.25) continue;
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const alongX = w >= d;
    const long = alongX ? w : d;
    const n = Math.max(1, Math.round(long / 0.55));
    const each = long / n;
    for (let i = 0; i < n; i++) {
      const at = (alongX ? b.minX : b.minZ) + each * (i + 0.5);
      const h = 0.075 + rnd() * 0.012;
      const pos = new THREE.Vector3(
        alongX ? at : (b.minX + b.maxX) / 2,
        b.maxY - h / 2 + 0.004 + rnd() * 0.004,
        alongX ? (b.minZ + b.maxZ) / 2 : at,
      );
      const size = new THREE.Vector3(alongX ? each - 0.012 : w + 0.05, h, alongX ? d + 0.05 : each - 0.012);
      spots.push(new THREE.Matrix4().compose(pos, q, size));
    }
  }
  const mat = new THREE.MeshStandardMaterial({
    map: textures.floor,
    normalMap: textures.floorNormal,
    color: 0xe6d6b8,
    roughness: 0.88,
    emissive: new THREE.Color(0x171008),
  });
  bindTexture(textures, 'floor', mat, 'map');
  bindTexture(textures, 'floorNormal', mat, 'normalMap');
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, Math.max(1, spots.length));
  mesh.count = spots.length;
  spots.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.name = 'capstones';
  return mesh;
}

/** Stone crumbs gathered where walls meet the floor. */
function grit(solids: AABB[], rnd: () => number): THREE.InstancedMesh {
  const count = 520;
  const mesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x8d7a60, roughness: 0.95, flatShading: true }),
    count,
  );
  const inside = (x: number, z: number): boolean =>
    solids.some((s) => s.minY < 0.1 && x > s.minX && x < s.maxX && z > s.minZ && z < s.maxZ);
  const at = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const size = new THREE.Vector3();
  const low = solids.filter((s) => s.minY < 0.1);
  let n = 0;
  for (let i = 0; i < count * 3 && n < count && low.length; i++) {
    const b = low[Math.floor(rnd() * low.length)];
    const face = Math.floor(rnd() * 4);
    const t = rnd();
    const out = 0.015 + rnd() * rnd() * 0.3;
    const x = face === 0 ? b.minX - out : face === 1 ? b.maxX + out : b.minX + t * (b.maxX - b.minX);
    const z = face === 2 ? b.minZ - out : face === 3 ? b.maxZ + out : b.minZ + t * (b.maxZ - b.minZ);
    if (inside(x, z)) continue;
    const r = 0.012 + rnd() * rnd() * 0.035;
    e.set(rnd() * 6, rnd() * 6, rnd() * 6);
    mesh.setMatrixAt(n++, at.compose(pos.set(x, r * 0.35, z), q.setFromEuler(e), size.set(r, r * 0.55, r * 0.8)));
  }
  mesh.count = n;
  mesh.name = 'wall-grit';
  return mesh;
}

export function buildVaultTrim(brickSolids: AABB[], solids: AABB[], textures: TextureSet): THREE.Group {
  const rnd = seeded(271);
  const group = new THREE.Group();
  group.name = 'vault-trim';
  group.add(capstones(brickSolids, textures, rnd), grit(solids, rnd));
  return group;
}

/**
 * Break up a rubble chunk's smooth faces. The push depends only on where a
 * vertex is, so faces that share a corner stay joined.
 */
export function roughen(geo: THREE.BufferGeometry): void {
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const h = Math.sin(x * 311.7 + y * 74.7 + z * 183.3) * 43758.5453;
    const k = 1 + (h - Math.floor(h) - 0.5) * 0.3;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  p.needsUpdate = true;
  geo.computeBoundingSphere();
}
