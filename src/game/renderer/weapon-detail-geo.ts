/**
 * Welds the small parts in `weapon-details.ts` onto a gun's own mesh, so they
 * cost no extra draw call and follow its skins, reload and pickups.
 */
import * as THREE from '../three';
import { WEAPON_DETAILS, type DetailPart } from '../weapons/weapon-details';
import type { WeaponId } from '../types';

function partGeometry(p: DetailPart): THREE.BufferGeometry {
  if (p.k === 'box') {
    const g = new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
    g.rotateX((p.tilt * Math.PI) / 180);
    g.translate(p.at[0], p.at[1], p.at[2]);
    return g;
  }
  if (p.k === 'rod') {
    const a = new THREE.Vector3(p.a[0], p.a[1], p.a[2]);
    const dir = new THREE.Vector3(p.b[0], p.b[1], p.b[2]).sub(a);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(p.r, p.r, len, 10);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    a.addScaledVector(dir, len / 2);
    g.translate(a.x, a.y, a.z);
    return g;
  }
  const g = new THREE.TorusGeometry(p.R, p.r, 6, 18);
  if (p.axis === 'x') g.rotateY(Math.PI / 2);
  if (p.axis === 'y') g.rotateX(Math.PI / 2);
  g.translate(p.at[0], p.at[1], p.at[2]);
  return g;
}

/**
 * `base` plus `extras`, as one indexed geometry. Every extra vertex samples one
 * spot of the gun's texture. `base` and the extras are disposed.
 */
function weld(
  base: THREE.BufferGeometry,
  extras: { geo: THREE.BufferGeometry; uv: number[] }[],
): THREE.BufferGeometry {
  if (!extras.length) return base;
  const all: { geo: THREE.BufferGeometry; uv: number[] | null }[] = [{ geo: base, uv: null }, ...extras];
  let vTotal = 0;
  let iTotal = 0;
  for (const { geo } of all) {
    vTotal += geo.attributes.position.count;
    iTotal += geo.index ? geo.index.count : geo.attributes.position.count;
  }
  const pos = new Float32Array(vTotal * 3);
  const nor = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const idx = new Uint32Array(iTotal);
  let vo = 0;
  let io = 0;
  for (const c of all) {
    const p = c.geo.attributes.position as THREE.BufferAttribute;
    const n = c.geo.attributes.normal as THREE.BufferAttribute;
    const t = c.geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      pos.set([p.getX(i), p.getY(i), p.getZ(i)], (vo + i) * 3);
      nor.set([n.getX(i), n.getY(i), n.getZ(i)], (vo + i) * 3);
      uv.set(c.uv ?? [t.getX(i), t.getY(i)], (vo + i) * 2);
    }
    const index = c.geo.index;
    const count = index ? index.count : p.count;
    for (let i = 0; i < count; i++) idx[io + i] = (index ? index.getX(i) : i) + vo;
    io += count;
    vo += p.count;
    c.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export function addWeaponDetails(
  id: WeaponId,
  body: THREE.BufferGeometry,
  mag: THREE.BufferGeometry | null,
  magPivot: THREE.Vector3,
): { bodyGeo: THREE.BufferGeometry; magGeo: THREE.BufferGeometry | null } {
  const detail = WEAPON_DETAILS[id];
  if (!detail) return { bodyGeo: body, magGeo: mag };
  const extras = (part: DetailPart['part']) =>
    detail.parts.filter((p) => p.part === part).map((p) => ({ geo: partGeometry(p), uv: detail.tones[p.tone] }));
  const bodyGeo = weld(body, extras('body'));
  if (!mag) return { bodyGeo, magGeo: null };
  const onMag = extras('mag');
  /* The magazine mesh sits at its own pivot. */
  for (const e of onMag) e.geo.translate(-magPivot.x, -magPivot.y, -magPivot.z);
  return { bodyGeo, magGeo: weld(mag, onMag) };
}
