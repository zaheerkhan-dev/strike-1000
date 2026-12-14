/**
 * Instanced 3D interlocking sandstone corner quoins for all exposed convex
 * vertical corners of `STONE_SOLIDS` (pillars & corridor step returns).
 *
 * Replaces razor-straight flat box silhouettes with real battered 3D chiseled
 * stone corners in a single `InstancedMesh` draw call (~1,120 tris per corner).
 * Decoded from embedded base64 glTF binary — zero network 404s.
 */
import * as THREE from '../three';
import type { AABB } from '../types';
import { WAYPOINTS } from '../map/map-1000';
import { QUOIN_GLB_BASE64 } from '../assets/quoin-glb-data';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js';

interface CornerPlacement {
  x: number;
  z: number;
  rotY: number;
}

function decodeBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function isInsideAnySolid(x: number, z: number, solids: AABB[]): boolean {
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (x > b.minX + 0.01 && x < b.maxX - 0.01 && z > b.minZ + 0.01 && z < b.maxZ - 0.01) {
      return true;
    }
  }
  return false;
}

/**
 * Analytically finds every exposed convex 90-degree vertical corner inside the
 * playable arena.
 *
 * Blender's `WallCornerQuoin` wraps solid X <= 0, Z >= 0 (after glTF Y-up
 * conversion), so `rotY = 0` matches an exposed (+X, -Z) NE corner:
 *   (+1, -1) ->  0
 *   (+1, +1) -> -PI/2
 *   (-1, +1) ->  PI
 *   (-1, -1) -> +PI/2
 */
export function findExposedConvexCorners(stoneSolids: AABB[]): CornerPlacement[] {
  const corners: CornerPlacement[] = [];
  const probe = 0.14;

  const defs: { pickX: (b: AABB) => number; pickZ: (b: AABB) => number; dx: number; dz: number; rotY: number }[] = [
    { pickX: (b) => b.maxX, pickZ: (b) => b.minZ, dx: 1, dz: -1, rotY: 0 },
    { pickX: (b) => b.maxX, pickZ: (b) => b.maxZ, dx: 1, dz: 1, rotY: -Math.PI / 2 },
    { pickX: (b) => b.minX, pickZ: (b) => b.maxZ, dx: -1, dz: 1, rotY: Math.PI },
    { pickX: (b) => b.minX, pickZ: (b) => b.minZ, dx: -1, dz: -1, rotY: Math.PI / 2 },
  ];

  for (let i = 0; i < stoneSolids.length; i++) {
    const b = stoneSolids[i];
    for (let k = 0; k < defs.length; k++) {
      const d = defs[k];
      const cx = d.pickX(b);
      const cz = d.pickZ(b);
      // Skip outer world-perimeter corners outside the arena interior
      if (Math.abs(cx) >= 17.5 || Math.abs(cz) >= 17.6) continue;
      // All 3 exterior air probes around the corner must be clear of stone solids
      if (isInsideAnySolid(cx + d.dx * probe, cz, stoneSolids)) continue;
      if (isInsideAnySolid(cx, cz + d.dz * probe, stoneSolids)) continue;
      if (isInsideAnySolid(cx + d.dx * probe, cz + d.dz * probe, stoneSolids)) continue;
      // Keep only interior arena corners reachable by players (skips outside-shell void corners!)
      const airX = cx + d.dx * 0.45;
      const airZ = cz + d.dz * 0.45;
      let nearPlayable = false;
      for (let w = 0; w < WAYPOINTS.length; w++) {
        if (Math.hypot(WAYPOINTS[w].x - airX, WAYPOINTS[w].z - airZ) <= 5.2) {
          nearPlayable = true;
          break;
        }
      }
      if (!nearPlayable) continue;
      // Avoid duplicates if two boxes meet near the same corner
      let dup = false;
      for (let j = 0; j < corners.length; j++) {
        if (Math.hypot(corners[j].x - cx, corners[j].z - cz) < 0.08) {
          dup = true;
          break;
        }
      }
      if (!dup) corners.push({ x: cx, z: cz, rotY: d.rotY });
    }
  }
  return corners;
}

export class QuoinSystem {
  readonly group = new THREE.Group();
  readonly cornerCount: number;

  private mesh: THREE.InstancedMesh | null = null;
  private disposed = false;

  constructor(stoneSolids: AABB[]) {
    this.group.name = 'corner-quoins';
    const placements = findExposedConvexCorners(stoneSolids);
    this.cornerCount = placements.length;
    if (placements.length > 0) {
      void this.loadQuoinGlb(placements);
    }
  }

  private async loadQuoinGlb(placements: CornerPlacement[]): Promise<void> {
    try {
      const { GLTFLoader } = await import(GLTF_LOADER_URL);
      if (this.disposed) return;

      const loader = new GLTFLoader();
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(
          decodeBase64(QUOIN_GLB_BASE64),
          '',
          (g: unknown) => resolve(g as { scene: THREE.Group }),
          reject,
        );
      });
      if (this.disposed) return;

      let srcMesh: THREE.Mesh | null = null;
      gltf.scene.traverse((obj) => {
        if (!srcMesh && (obj as THREE.Mesh).isMesh) srcMesh = obj as THREE.Mesh;
      });
      if (!srcMesh) return;

      const found = srcMesh as THREE.Mesh;
      const geo = found.geometry.clone();
      const rawMat = found.material as THREE.MeshStandardMaterial;

      // Match stone wall material tone & subtle warm bounce floor so corners merge seamlessly
      const mat = rawMat.clone();
      mat.metalness = 0.0;
      mat.roughness = 0.94;
      mat.color.setHex(0xe6dcd0);
      mat.emissive.setHex(0x0b0703);
      mat.emissiveIntensity = 0.18;
      if (mat.normalScale) mat.normalScale.set(1.34, 1.34);
      if (mat.map) mat.map.anisotropy = 8;
      if (mat.normalMap) mat.normalMap.anisotropy = 8;
      rawMat.dispose();

      const inst = new THREE.InstancedMesh(geo, mat, placements.length);
      inst.frustumCulled = false;

      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const pos = new THREE.Vector3();
      const scl = new THREE.Vector3(1, 1, 1);
      const yAxis = new THREE.Vector3(0, 1, 0);

      for (let i = 0; i < placements.length; i++) {
        const c = placements[i];
        pos.set(c.x, 0, c.z);
        q.setFromAxisAngle(yAxis, c.rotY);
        m.compose(pos, q, scl);
        inst.setMatrixAt(i, m);
      }
      inst.instanceMatrix.needsUpdate = true;

      this.mesh = inst;
      this.group.add(inst);
    } catch {
      // Non-fatal: flat normal-mapped walls remain intact if GLTFLoader fails offline
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.mesh) {
      this.mesh.geometry.dispose();
      const mat = this.mesh.material as THREE.MeshStandardMaterial;
      mat.map?.dispose();
      mat.normalMap?.dispose();
      mat.roughnessMap?.dispose();
      mat.aoMap?.dispose();
      mat.dispose();
      this.mesh = null;
    }
    this.group.clear();
  }
}
