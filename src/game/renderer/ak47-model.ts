/**
 * AK-47 viewmodel asset, decoded from an embedded glTF binary.
 *
 * The mesh ships as base64 source text in `assets/ak47-glb-data.ts` rather than
 * a `public/*.glb` file on purpose: the workspace mirror carries code but not
 * binary blobs, so a fetched GLB 404s and the procedural rifle silently wins.
 * Decoding in memory takes the network out of the load path entirely, which
 * means this works in preview, in a deploy and offline alike.
 *
 * Source asset (from its glTF JSON chunk): four primitives — Wood, DarkSteel,
 * MatteMetal, Bakelite — over a single untransformed node. Long axis is +Z with
 * the muzzle already at −Z, so it drops into three.js forward with no rotation.
 * The alignment below is still derived at runtime rather than hard-coded, so a
 * replacement asset of any orientation lands in the same place.
 */
import * as THREE from '../three';
import { AK47_GLB_BASE64 } from '../assets/ak47-glb-data';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js';

/**
 * Escape hatch only. The barrel end is measured from the geometry (see
 * `findMuzzle`), so this should not need to be touched. Flip it if the rifle
 * ever shows up carried backwards with the stock pointing downrange.
 */
const FORCE_FLIP = false;

export interface Ak47Model {
  /** Root the viewmodel drives; its origin matches the procedural AK's. */
  group: THREE.Group;
  /** Muzzle position in `group` space, for the flash. */
  tip: THREE.Vector3;
  /** Owned materials, so the viewmodel can release them on dispose. */
  materials: THREE.Material[];
  /** Materials keyed by authored primitive name, for skin recolouring. */
  slots: Map<string, THREE.MeshStandardMaterial>;
  /**
   * Each slot's authored base colour, captured before any skin is applied, so
   * switching back to the factory finish restores the asset exactly.
   */
  authored: Map<string, THREE.Color>;
}

function decodeBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Untextured glTF materials here declare metallicFactor 0.65–0.8. The viewmodel
 * scene has no environment map, so a surface that metallic has nothing to
 * reflect and renders as a flat black silhouette — the same trap the procedural
 * materials call out in `viewmodel.ts`. Keep each authored base colour, cap
 * metalness, and hold roughness in a readable band.
 */
function rematerialize(root: THREE.Object3D): {
  materials: THREE.Material[];
  slots: Map<string, THREE.MeshStandardMaterial>;
  authored: Map<string, THREE.Color>;
} {
  const made: THREE.Material[] = [];
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  const authored = new Map<string, THREE.Color>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as THREE.MeshStandardMaterial | undefined;
    if (!src) return;

    const key = src.name || src.uuid;
    let mat = cache.get(key);
    if (!mat) {
      // glTF base colours arrive already linear, so clone rather than convert.
      mat = new THREE.MeshStandardMaterial({
        color: src.color ? src.color.clone() : new THREE.Color(0x4a4642),
        roughness: Math.min(0.88, Math.max(0.34, src.roughness ?? 0.6)),
        metalness: Math.min(0.42, src.metalness ?? 0.3),
      });
      cache.set(key, mat);
      authored.set(key, mat.color.clone());
      made.push(mat);
    }

    mesh.material = mat;
    src.dispose();
  });

  return { materials: made, slots: cache, authored };
}

/**
 * Averaged position of the front-most vertices, in `root` space. The asset is a
 * single untransformed node so this is effectively geometry space, but the
 * inverse keeps it honest if that ever stops being true.
 */
function findMuzzle(root: THREE.Object3D): THREE.Vector3 {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const v = new THREE.Vector3();
  const front: THREE.Vector3[] = [];
  let frontZ = Infinity;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry?.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(toRoot);
      if (v.z < frontZ - 0.004) {
        frontZ = v.z;
        front.length = 0;
        front.push(v.clone());
      } else if (v.z <= frontZ + 0.004) {
        front.push(v.clone());
      }
    }
  });

  if (front.length === 0) {
    const box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    return new THREE.Vector3(c.x, c.y, box.min.z);
  }

  const acc = new THREE.Vector3();
  for (const p of front) acc.add(p);
  return acc.multiplyScalar(1 / front.length);
}

/**
 * Build the AK-47 viewmodel, fitted to `target` — the local-space bounds of the
 * procedural rifle it replaces. Matching that footprint keeps every tuned bob,
 * recoil and reload amplitude in `viewmodel.ts` reading at the same strength.
 */
export async function loadAk47Model(target: THREE.Box3): Promise<Ak47Model> {
  const { GLTFLoader } = await import(GLTF_LOADER_URL);
  const loader = new GLTFLoader();

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(
      decodeBase64(AK47_GLB_BASE64),
      '',
      (g) => resolve(g as unknown as { scene: THREE.Group }),
      reject,
    );
  });

  const scene = gltf.scene;
  const { materials, slots, authored } = rematerialize(scene);

  /* Barrel axis. three.js forward is −Z, so rotate any X- or Y-long export into
   * place. This asset is already Z-long, making both branches a no-op. */
  const rawBox = new THREE.Box3().setFromObject(scene);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const axisFix = new THREE.Quaternion();
  if (rawSize.y > rawSize.z * 1.05 && rawSize.y >= rawSize.x) {
    axisFix.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2); // Z-up → Y-up
  } else if (rawSize.x > rawSize.z * 1.05) {
    axisFix.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2); // X-forward → −Z
  }
  if (FORCE_FLIP) {
    const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    axisFix.premultiply(flip);
  }
  scene.quaternion.copy(axisFix);

  /* Scale to the procedural barrel length. */
  const inner = new THREE.Group();
  inner.add(scene);
  inner.updateMatrixWorld(true);

  const scaledSize = new THREE.Box3().setFromObject(inner).getSize(new THREE.Vector3());
  const targetSize = target.getSize(new THREE.Vector3());
  inner.scale.setScalar(targetSize.z / Math.max(1e-4, scaledSize.z));
  inner.updateMatrixWorld(true);

  /* Recentre on the procedural rifle's own centre so the grip sits where the
   * hand already is — no hard-coded offsets to drift out of sync. */
  const fitted = new THREE.Box3().setFromObject(inner);
  const fittedCenter = fitted.getCenter(new THREE.Vector3());
  const targetCenter = target.getCenter(new THREE.Vector3());
  inner.position.set(
    targetCenter.x - fittedCenter.x,
    targetCenter.y - fittedCenter.y,
    targetCenter.z - fittedCenter.z,
  );
  inner.updateMatrixWorld(true);

  /* Muzzle in the same space `viewmodel.ts` expects: group-local. */
  const tip = findMuzzle(scene).applyMatrix4(scene.matrixWorld);

  const group = new THREE.Group();
  group.add(inner);

  return { group, tip, materials, slots, authored };
}
