/**
 * Draws everything that is standing still in a few goes.
 *
 * Whoever builds the map makes each cup, chair and door a thing of its own, which
 * is easy to write and slow to draw: a thousand things are a thousand orders to
 * the graphics card, every frame. This watches them all. What has not moved for a
 * while is copied into one big mesh per patch of map, and its own mesh rests. The
 * moment it moves, hides or changes colour it is drawn by itself again.
 *
 * Nobody has to know about this. New things join by themselves.
 */
import * as THREE from '../three';

/** Metres across one patch. */
const PATCH = 16;
/** Bigger models gain nothing here. */
const MOST_CORNERS = 9000;
/** Frames to look at everything once. What hangs from something else is seen at once. */
const ROUND = 8;
/** Frames between looks for things that are new. */
const RENEW = 180;
/** Rounds without a move before it counts as standing still, more for whoever moved before. */
const STILL = 5;

interface Parent {
  o: THREE.Object3D;
  at: Float32Array;
  shown: boolean;
  /** Goes up with every change, so that children need only compare a number. */
  version: number;
  kids: Item[];
}
interface Item {
  mesh: THREE.Mesh;
  parent: Parent;
  was: Float32Array;
  color: number;
  version: number;
  still: number;
  moves: number;
  patch: Patch | null;
  /** Its stretch of the patch's index. */
  from: number;
  count: number;
  radius: number;
}
interface Patch {
  key: string;
  casts: boolean;
  takes: boolean;
  items: Set<Item>;
  waiting: Set<Item>;
  mesh: THREE.Mesh | null;
  /** Index counts up to which things are at least so big, biggest first. */
  sizes: { radius: number; end: number }[];
  centre: THREE.Vector3;
  reach: number;
}

/** Things this file draws just now. Others that hide or show meshes leave them alone. */
export const resting = new WeakSet<THREE.Object3D>();

const rest = (): void => undefined;

function material(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, shadowSide: THREE.BackSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFinish;\nvarying vec2 vFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFinish;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;');
  };
  m.customProgramCacheKey = () => 'still-things';
  return m;
}

export class StillThings {
  readonly group = new THREE.Group();
  private items: Item[] = [];
  private known = new Map<THREE.Object3D, Item>();
  private parents = new Map<THREE.Object3D, Parent>();
  private patches = new Map<string, Patch>();
  private finish = material();
  private tick = 0;
  private work: Generator<void, void> | null = null;
  private centre = new THREE.Vector3();
  private v = new THREE.Vector3();
  private n = new THREE.Vector3();
  private turn = new THREE.Matrix3();

  constructor(private readonly root: THREE.Object3D, public pixels: number) {
    this.group.name = 'still-things';
    this.group.matrixAutoUpdate = false;
  }

  /* ------------------------------------------------------ who can join */

  private fits(o: THREE.Object3D): o is THREE.Mesh {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) return false;
    if (o.children.length > 0 || !o.matrixAutoUpdate || !o.frustumCulled || o.renderOrder !== 0) return false;
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(m) || m.type !== 'MeshStandardMaterial' || m.transparent || m.wireframe || m.flatShading || m.alphaTest > 0 || !m.depthWrite || !m.fog) return false;
    if (m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.emissiveMap || m.alphaMap || m.aoMap || m.bumpMap) return false;
    if (m.emissive.r + m.emissive.g + m.emissive.b > 0 || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return false;
    if (o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
    const g = mesh.geometry;
    const p = g.attributes.position;
    return !!p && !!g.attributes.normal && p.count > 0 && p.count <= MOST_CORNERS && Object.keys(g.morphAttributes).length === 0 && g.drawRange.start === 0 && g.drawRange.count === Infinity;
  }

  private parentOf(o: THREE.Object3D): Parent {
    let p = this.parents.get(o);
    if (!p) {
      p = { o, at: new Float32Array(16), shown: false, version: 0, kids: [] };
      this.parents.set(o, p);
      this.lookAtParent(p);
    }
    return p;
  }

  private lookAtParent(p: Parent): void {
    let shown = true;
    let o: THREE.Object3D | null = p.o;
    for (; o && shown; o = o.parent) {
      shown = o.visible;
      if (o === this.root) break;
    }
    // Taken off the map, or hidden.
    if (o !== this.root) shown = false;
    const e = p.o.matrixWorld.elements;
    let same = shown === p.shown;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(p.at[i] - e[i]) <= 1e-5) continue;
      same = false;
      p.at[i] = e[i];
    }
    p.shown = shown;
    if (!same) p.version++;
  }

  private collect(): void {
    const seen = new Set<THREE.Object3D>();
    this.root.traverse((o) => {
      if (this.known.has(o)) {
        seen.add(o);
        return;
      }
      if (!o.parent || !this.fits(o)) return;
      seen.add(o);
      const item: Item = { mesh: o, parent: this.parentOf(o.parent), was: new Float32Array(10), color: -1, version: -1, still: 0, moves: 0, patch: null, from: 0, count: 0, radius: 0 };
      this.known.set(o, item);
      this.items.push(item);
      item.parent.kids.push(item);
    });
    if (seen.size === this.items.length) return;
    this.items = this.items.filter((item) => {
      if (seen.has(item.mesh)) return true;
      this.wake(item);
      this.known.delete(item.mesh);
      item.parent.kids.splice(item.parent.kids.indexOf(item), 1);
      return false;
    });
    for (const [o, p] of this.parents) if (p.kids.length === 0) this.parents.delete(o);
  }

  /* --------------------------------------------------------- watching */

  /** Did anything about it change since the last look? */
  private changed(item: Item): boolean {
    const { mesh, was, parent } = item;
    let same = item.version === parent.version;
    item.version = parent.version;
    const { position: p, quaternion: q, scale: s } = mesh;
    const now = [p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z];
    for (let i = 0; i < 10; i++) {
      if (Math.abs(was[i] - now[i]) <= 1e-5) continue;
      same = false;
      was[i] = now[i];
    }
    const c = (mesh.material as THREE.MeshStandardMaterial).color;
    const color = c ? c.r + c.g * 7 + c.b * 49 : 0;
    if (Math.abs(color - item.color) > 1e-6) {
      same = false;
      item.color = color;
    }
    return !same;
  }

  private look(item: Item): void {
    const shown = item.mesh.visible && item.parent.shown && item.mesh.parent === item.parent.o;
    if (this.changed(item) || !shown) {
      item.still = 0;
      if (item.patch) {
        if (shown) item.moves++;
        this.wake(item);
      }
      return;
    }
    item.still++;
    // Whoever keeps moving off again is left alone for longer each time.
    if (!item.patch && item.still >= STILL * 6 ** Math.min(4, item.moves)) this.settle(item);
  }

  private settle(item: Item): void {
    if (!this.fits(item.mesh)) {
      item.still = -1e6;
      return;
    }
    const { mesh } = item;
    const g = mesh.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    this.centre.copy(g.boundingSphere!.center).applyMatrix4(mesh.matrixWorld);
    item.radius = g.boundingSphere!.radius * mesh.matrixWorld.getMaxScaleOnAxis();
    const key = `${Math.floor(this.centre.x / PATCH)},${Math.floor(this.centre.z / PATCH)},${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}`;
    let patch = this.patches.get(key);
    if (!patch) {
      patch = { key, casts: mesh.castShadow, takes: mesh.receiveShadow, items: new Set(), waiting: new Set(), mesh: null, sizes: [], centre: new THREE.Vector3(), reach: 0 };
      this.patches.set(key, patch);
    }
    item.patch = patch;
    patch.waiting.add(item);
  }

  /** Back to being drawn by itself. */
  private wake(item: Item): void {
    const { patch, mesh } = item;
    item.patch = null;
    if (!patch) return;
    patch.waiting.delete(item);
    if (!patch.items.delete(item)) return;
    resting.delete(mesh);
    mesh.layers.enable(0);
    // The one on the object itself, which covered the usual one.
    delete (mesh as Partial<THREE.Mesh>).updateMatrixWorld;
    mesh.matrixWorldNeedsUpdate = true;
    const index = patch.mesh?.geometry.index;
    if (!index || item.count === 0) return;
    (index.array as Uint32Array).fill(0, item.from, item.from + item.count);
    index.addUpdateRange(item.from, item.count);
    index.needsUpdate = true;
  }

  /* ---------------------------------------------------------- joining */

  /** Joins a patch anew, a few things at a time. Until it is done, all goes on as before. */
  private *join(patch: Patch): Generator<void, void> {
    const items = [...patch.items, ...patch.waiting].sort((a, b) => b.radius - a.radius);
    let corners = 0;
    let steps = 0;
    for (const { mesh } of items) {
      const g = mesh.geometry;
      corners += g.attributes.position.count;
      steps += g.index?.count ?? g.attributes.position.count;
    }
    const position = new Float32Array(corners * 3);
    const normal = new Int8Array(corners * 4);
    const color = new Uint16Array(corners * 4);
    const finish = new Uint8Array(corners * 4);
    const index = corners > 65535 ? new Uint32Array(steps) : new Uint16Array(steps);
    const places: [number, number][] = [];
    const { v, n, turn } = this;
    let at = 0;
    let to = 0;
    for (const { mesh } of items) {
      const g = mesh.geometry;
      const m = mesh.material as THREE.MeshStandardMaterial;
      const p = g.attributes.position;
      const nn = g.attributes.normal;
      const cc = m.vertexColors ? g.attributes.color : undefined;
      turn.getNormalMatrix(mesh.matrixWorld);
      for (let i = 0; i < p.count; i++) {
        const k = at + i;
        v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
        position[k * 3] = v.x;
        position[k * 3 + 1] = v.y;
        position[k * 3 + 2] = v.z;
        n.fromBufferAttribute(nn, i).applyMatrix3(turn).normalize();
        normal[k * 4] = n.x * 127;
        normal[k * 4 + 1] = n.y * 127;
        normal[k * 4 + 2] = n.z * 127;
        color[k * 4] = Math.min(1, m.color.r * (cc ? cc.getX(i) : 1)) * 65535;
        color[k * 4 + 1] = Math.min(1, m.color.g * (cc ? cc.getY(i) : 1)) * 65535;
        color[k * 4 + 2] = Math.min(1, m.color.b * (cc ? cc.getZ(i) : 1)) * 65535;
        color[k * 4 + 3] = 65535;
        finish[k * 4] = m.roughness * 255;
        finish[k * 4 + 1] = m.metalness * 255;
      }
      const from = to;
      const mirrored = mesh.matrixWorld.determinant() < 0;
      const count = g.index?.count ?? p.count;
      for (let i = 0; i < count; i++) {
        // A mirrored thing is inside out unless its triangles run the other way.
        const j = mirrored ? i - (i % 3) + (2 - (i % 3)) : i;
        index[to++] = at + (g.index ? g.index.getX(j) : j);
      }
      places.push([from, count]);
      at += p.count;
      yield;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
    geo.setAttribute('color', new THREE.BufferAttribute(color, 4, true));
    geo.setAttribute('aFinish', new THREE.BufferAttribute(finish, 4, true));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();
    this.drop(patch);
    const mesh = new THREE.Mesh(geo, this.finish);
    mesh.castShadow = patch.casts;
    mesh.receiveShadow = patch.takes;
    mesh.matrixAutoUpdate = false;
    patch.mesh = mesh;
    patch.centre.copy(geo.boundingSphere!.center);
    patch.reach = geo.boundingSphere!.radius;
    patch.sizes = [];
    this.group.add(mesh);
    items.forEach((item, i) => {
      [item.from, item.count] = places[i];
      patch.sizes.push({ radius: item.radius, end: item.from + item.count });
      // Moved while this was being put together.
      if (item.patch !== patch) {
        (geo.index!.array as Uint32Array).fill(0, item.from, item.from + item.count);
        return;
      }
      patch.waiting.delete(item);
      patch.items.add(item);
      resting.add(item.mesh);
      item.mesh.layers.disable(0);
      item.mesh.updateMatrixWorld = rest;
    });
  }

  private drop(patch: Patch): void {
    if (!patch.mesh) return;
    this.group.remove(patch.mesh);
    patch.mesh.geometry.dispose();
    patch.mesh = null;
  }

  /** The patch with the most to gain. */
  private next(): Patch | null {
    let best: Patch | null = null;
    for (const p of this.patches.values()) if (p.waiting.size > (best?.waiting.size ?? 0)) best = p;
    return best;
  }

  /* ------------------------------------------------------------- frame */

  /** While the match loads: everything that is there counts as standing still, and is joined now. */
  async settleAll(breathe: () => Promise<void>): Promise<void> {
    this.root.updateWorldMatrix(true, true);
    this.collect();
    for (const p of this.parents.values()) this.lookAtParent(p);
    for (const item of this.items) {
      this.changed(item);
      if (item.mesh.visible && item.parent.shown) this.settle(item);
    }
    let from = performance.now();
    for (const patch of this.patches.values()) {
      for (const _ of this.join(patch)) {
        if (performance.now() - from < 12) continue;
        await breathe();
        from = performance.now();
      }
    }
  }

  /** `height` is that of the picture, in points; `fov` its height in degrees. */
  update(eye: THREE.Vector3, fov: number, height: number, budgetMs = 1): void {
    if (this.tick++ % RENEW === 0) this.collect();
    for (const p of this.parents.values()) {
      const { version } = p;
      this.lookAtParent(p);
      if (p.version === version) continue;
      for (const item of p.kids) this.look(item);
    }
    for (let i = this.tick % ROUND; i < this.items.length; i += ROUND) this.look(this.items[i]);

    if (!this.work && this.tick % 20 === 0) {
      const patch = this.next();
      if (patch) this.work = this.join(patch);
    }
    if (this.work) {
      const until = performance.now() + budgetMs;
      while (this.work && performance.now() < until) if (this.work.next().done) this.work = null;
    }

    // Within a patch the biggest come first, so leaving out what is too small to see is one number.
    const scale = height / 2 / Math.tan((fov * Math.PI) / 360);
    for (const p of this.patches.values()) {
      if (!p.mesh) continue;
      p.mesh.visible = p.items.size > 0;
      const away = Math.max(0.5, p.centre.distanceTo(eye) - p.reach);
      const least = (this.pixels * away) / (2 * scale);
      let lo = 0;
      let hi = p.sizes.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (p.sizes[mid].radius >= least) lo = mid + 1;
        else hi = mid;
      }
      const end = lo > 0 ? p.sizes[lo - 1].end : 0;
      p.mesh.geometry.setDrawRange(0, end);
      if (end === 0) p.mesh.visible = false;
    }
  }

  dispose(): void {
    this.work = null;
    for (const item of this.items) this.wake(item);
    for (const p of this.patches.values()) this.drop(p);
    this.finish.dispose();
    this.group.removeFromParent();
  }
}
