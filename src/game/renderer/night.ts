/**
 * The night version's own touches: strings of bulbs over the garden, and a thin
 * cold edge on every soldier so nobody is ever lost in the dark.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';

/** z and height above the garden of each string; `posts` stands it on poles. */
const STRINGS = [
  { z: -4.2, h: 3.5, half: 11, posts: false },
  { z: 2.5, h: 3.2, half: 10, posts: true },
  { z: 15.5, h: 3.2, half: 10, posts: true },
];
const BULBS = 30;

export function stringLights(): THREE.Group {
  const g = new THREE.Group();
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.7, 0.75), fog: false }), STRINGS.length * BULBS);
  const wire: number[] = [];
  const m = new THREE.Matrix4();
  let n = 0;
  for (const s of STRINGS) {
    let last: [number, number] | null = null;
    for (let i = 0; i < BULBS; i++) {
      const u = i / (BULBS - 1);
      const x = -s.half + u * s.half * 2;
      const y = LIFT + s.h - 0.45 * 4 * u * (1 - u);
      bulbs.setMatrixAt(n++, m.makeTranslation(x, y - 0.07, s.z));
      if (last) wire.push(last[0], last[1], s.z, x, y, s.z);
      last = [x, y];
    }
    if (s.posts) {
      for (const x of [-s.half, s.half]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, s.h, 8), new THREE.MeshStandardMaterial({ color: 0x1b1714, roughness: 0.7 }));
        post.position.set(x, LIFT + s.h / 2, s.z);
        g.add(post);
      }
    }
  }
  bulbs.count = n;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wire), 3));
  g.add(bulbs, new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x14100c })));
  return g;
}

const rim = { value: 0 };
/** Moonlight at night. */
const rimColor = { value: new THREE.Color(0.2, 0.34, 0.6) };

/**
 * The red that says enemy on a small screen. A plain colour, because an edge light
 * means new shaders for every outfit, and a cheap phone stands still for ten
 * seconds and more to make those. Safe to call again and again.
 */
export function tintEnemy(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const material = (o as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[];
    for (const mat of Array.isArray(material) ? material : [material]) {
      if (!mat.isMeshStandardMaterial || mat.userData.tint || mat.emissiveMap) continue;
      mat.userData.tint = true;
      mat.emissive.setRGB(0.2, 0.02, 0.01);
      mat.emissiveIntensity = 1;
    }
  });
}

/**
 * Give every material under a soldier its edge light. Safe to call again and
 * again, but the first time makes new shaders: do it before the match is shown.
 */
export function edgeLight(root: THREE.Object3D, on: boolean): void {
  rim.value = on ? 1 : 0;
  if (!on) return;
  // Only the body glows: a shared rifle would light up in friendly hands too.
  let skinned = false;
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = true; });
  root.traverse((o) => {
    if (skinned && !(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const material = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
    for (const mat of Array.isArray(material) ? material : material ? [material] : []) {
      if (!mat.isMeshStandardMaterial || mat.userData.rim) continue;
      mat.userData.rim = true;
      const before = mat.onBeforeCompile;
      const key = mat.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey ? String(before) : mat.customProgramCacheKey();
      mat.onBeforeCompile = (shader, renderer) => {
        before.call(mat, shader, renderer);
        shader.uniforms.uRim = rim;
        shader.uniforms.uRimColor = rimColor;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uRim;\nuniform vec3 uRimColor;')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uRimColor * uRim * pow(1. - abs(dot(normal, normalize(vViewPosition))), 2.5);');
      };
      mat.customProgramCacheKey = () => `${key}|rim`;
      mat.needsUpdate = true;
    }
  });
}
