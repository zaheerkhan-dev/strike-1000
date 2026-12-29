/**
 * Draws the scenery models: a few dozen chunks, each many models joined into one.
 *
 * Chunks are built on another thread and appear when they are ready, the ones a
 * match cannot start without first. Stages of the map share every chunk that is
 * the same in both. Each frame, a chunk is drawn in full, or in its simpler far
 * version, or not at all when the graphics card says walls are hiding it.
 */
import * as THREE from '../three';
import { inRegion } from '../map/active-map';
import type { MapDef } from '../map/map-def';
import type { AABB } from '../types';
import { FLAT } from './estate-blocks';
import { dress, wreckCar, type Item } from './estate-props';
import { getFile } from './files';
import { KIT_FILES, type KitGroup } from './kit-files';
import { kitJobs, type ChunkData } from './kit-jobs';
import { offThread } from './off-thread';
import type { PerfProfile } from './perf-config';
import { plainPositions, thinner } from './simpler';

type Group = Item['group'];

/** How far a surface may move in the thinnest version, in metres. */
const THIN_ERROR = 0.03;

/** Metres across one chunk. Smaller ones hide and simplify sooner, but cost more draws. */
const CELL: Record<Group, number> = { party: 17, ruin: 17, own: 28, country: 34, fine: 22 };
/** Beyond this many metres the simpler version is drawn; tiny things vanish. */
const NEAR: Record<PerfProfile['id'], number> = { ultra: 46, high: 32, balanced: 18, turbo: 9 };
const FINE: Record<PerfProfile['id'], number> = { ultra: 55, high: 38, balanced: 0, turbo: 0 };
/** A chunk is hidden once this many looks in a row found nothing of it. */
const BLIND = 2;
/** Frames between looks at a chunk that can be seen. A hidden one is looked at every frame. */
const LOOK_EVERY = 7;
/** Boxes are looked for a little early, so nothing pops in at a corner. */
const MARGIN = 0.9;

let kit: ReturnType<typeof offThread<ReturnType<typeof kitJobs>>> | null = null;
const opened = new Map<KitGroup, Promise<void>>();

/** Download and unpack a group of models, once. The lobby calls this ahead of time. */
export function openKit(group: KitGroup): Promise<void> {
  const { jobs } = (kit ??= offThread(kitJobs));
  let job = opened.get(group);
  if (!job) {
    job = Promise.all(KIT_FILES[group].map(async (file) => {
      const packed = await getFile(`${import.meta.env.BASE_URL}models/estate/${file}`, true);
      await jobs.open(file, packed);
    })).then(() => undefined);
    job.catch(() => opened.delete(group));
    opened.set(group, job);
  }
  return job;
}

/** Everything is on the graphics card: give back the memory of the unpacked models. */
function closeKit(): void {
  kit?.stop();
  kit = null;
  opened.clear();
}

async function join(group: Group, items: Item[]): Promise<ChunkData> {
  if (group !== 'own') await openKit(group);
  const loose = [];
  for (const { make } of items) {
    if (!make) continue;
    loose.push(make());
    // These are made on this thread; let a frame through between them.
    await new Promise((go) => setTimeout(go, 0));
  }
  const { jobs } = (kit ??= offThread(kitJobs));
  return jobs.chunk(group === 'own' ? [] : KIT_FILES[group], items.flatMap((i) => i.placed ?? []), loose);
}

/** The arrays are let go as soon as the graphics card has them. */
function geometryOf(d: ChunkData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const own = (array: THREE.TypedArray, size: number, unit = false): THREE.BufferAttribute => {
    const a = new THREE.BufferAttribute(array, size, unit);
    a.onUpload(() => {
      (a as { array: unknown }).array = null;
    });
    return a;
  };
  g.setAttribute('position', own(d.position, 3));
  g.setAttribute('normal', own(d.normal, 4, true));
  g.setAttribute('color', own(d.color, 3, true));
  g.setAttribute('aSurf', own(d.surf, 1));
  g.setAttribute('aEdge', own(new Uint8Array(d.surf.length * 4).fill(FLAT), 4));
  g.setIndex(own(d.index, 1));
  const [x0, y0, z0, x1, y1, z1] = d.box;
  g.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  g.setDrawRange(0, d.near);
  return g;
}

interface Chunk {
  group: Group;
  items: Item[];
  job?: Promise<void>;
  mesh?: THREE.Mesh;
  /** Index counts of the full version and the far one. */
  near: number;
  far: number;
  /** A slightly bigger box, and the invisible mesh that stands for it when looking. */
  box: THREE.Box3;
  peek?: THREE.Mesh;
  query?: WebGLQuery;
  /** A look is on its way through the graphics card. */
  asked: boolean;
  /** Looks in a row that found nothing. */
  blind: number;
  distant: boolean;
  full?: THREE.BufferGeometry;
  /** The far version with most of its triangles gone, for slow devices. */
  tiny?: THREE.BufferGeometry;
  /** Which part of the index the camera draws. */
  from: number;
  count: number;
  slot: number;
}

export class Scenery {
  readonly group = new THREE.Group();
  private chunks = new Map<string, Chunk>();
  private stages = new Map<number, Chunk[]>();
  private now: Chunk[] = [];
  private arrived: [Chunk, ChunkData, () => void][] = [];
  /** Sent to the graphics card this frame while its stage is not on show. */
  private sending: Chunk | null = null;
  /** New chunks are still without their shadows. */
  private dark = false;
  private playing = false;
  private gone = false;
  private tick = 0;
  private last = new THREE.Vector3(1e6, 0, 0);
  private readonly gl: WebGL2RenderingContext;
  private readonly cube = new THREE.BoxGeometry(1, 1, 1);
  private readonly unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, fog: false });

  constructor(
    renderer: THREE.WebGLRenderer,
    private readonly material: THREE.Material,
    public profile: PerfProfile,
    /** Something that throws a shadow has appeared. */
    private readonly redraw: () => void,
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
  }

  /** Work out what stands on a stage. Returns the boxes that models take the place of. */
  plan(stage: number, def: MapDef): Set<AABB> {
    const { replaced, items } = dress(def, this.profile);
    const cells = new Map<string, Item[]>();
    for (const item of items) {
      // Rooms are kept apart from the garden, floor by floor, so that walls can hide them.
      const inside = def.danger.some((r) => inRegion(r, item.x, item.y, item.z));
      const floor = !inside ? 'out' : item.y < 1.4 ? 'cellar' : item.y < 5.9 ? 'ground' : 'upstairs';
      const size = CELL[item.group];
      const cell = `${item.group}/${floor}/${Math.floor(item.x / size)}/${Math.floor(item.z / size)}`;
      const list = cells.get(cell);
      if (list) list.push(item);
      else cells.set(cell, [item]);
    }
    const chunks: Chunk[] = [];
    for (const [cell, list] of cells) {
      const key = `${cell}|${list.map((i) => i.key).join('|')}`;
      let c = this.chunks.get(key);
      if (!c) {
        c = { group: list[0].group, items: list, near: 0, far: 0, box: new THREE.Box3(), asked: false, blind: 0, distant: false, from: 0, count: 0, slot: this.chunks.size % LOOK_EVERY };
        this.chunks.set(key, c);
      }
      chunks.push(c);
    }
    this.stages.set(stage, chunks);
    return replaced;
  }

  /**
   * Bring in everything a planned stage needs. Resolves when all that matters is
   * there; litter and the land beyond the walls follow by themselves.
   */
  async load(stage: number): Promise<void> {
    const chunks = this.stages.get(stage) ?? [];
    const later = (c: Chunk): boolean => c.group === 'country' || c.group === 'fine';
    await Promise.all(chunks.filter((c) => !later(c)).map((c) => this.bring(c)));
    void Promise.all(chunks.filter(later).map((c) => this.bring(c))).catch((err) => console.warn('[scenery]', err));
  }

  /** The falling car, for the bomb to throw about. */
  async car(): Promise<THREE.BufferGeometry> {
    return geometryOf(await join('party', [wreckCar()]));
  }

  private bring(c: Chunk): Promise<void> {
    c.job ??= join(c.group, c.items).then((data) => {
      if (this.gone) return;
      c.items = [];
      if (data.surf.length === 0) return;
      // While playing, it counts as brought once it has been put up.
      if (this.playing) return new Promise<void>((shown) => this.arrived.push([c, data, shown]));
      this.adopt(c, data);
      return;
    });
    c.job.catch(() => {
      c.job = undefined;
    });
    return c.job;
  }

  private adopt(c: Chunk, data: ChunkData): THREE.Mesh {
    const geometry = geometryOf(data);
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.castShadow = c.group !== 'fine';
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = this.now.includes(c);
    // The sun sees every chunk, hidden from you or not. Rough shadows can come from the simple version.
    const lean = this.profile.id === 'turbo' || this.profile.id === 'balanced';
    mesh.onBeforeShadow = () => (lean ? geometry.setDrawRange(c.near, c.far) : geometry.setDrawRange(0, c.near));
    mesh.onAfterShadow = () => geometry.setDrawRange(c.from, c.count);
    c.near = data.near;
    c.far = data.far;
    c.count = data.near;
    c.box.copy(geometry.boundingBox!).expandByScalar(MARGIN);
    c.mesh = mesh;
    c.full = geometry;
    this.thinOut(c);

    const peek = new THREE.Mesh(this.cube, this.unseen);
    c.box.getCenter(peek.position);
    c.box.getSize(peek.scale);
    peek.updateMatrix();
    peek.matrixAutoUpdate = false;
    // After everything solid, so that walls are there to hide it.
    peek.renderOrder = 1;
    peek.visible = false;
    const { gl } = this;
    let open = false;
    peek.onBeforeRender = () => {
      c.query ??= gl.createQuery() ?? undefined;
      if (!c.query || c.asked) return;
      gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, c.query);
      open = true;
    };
    peek.onAfterRender = () => {
      if (!open) return;
      gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      open = false;
      c.asked = true;
    };
    c.peek = peek;
    this.group.add(mesh, peek);
    return mesh;
  }

  show(stage: number): void {
    this.now = this.stages.get(stage) ?? [];
    for (const c of this.chunks.values()) {
      c.blind = 0;
      if (c.mesh) c.mesh.visible = this.now.includes(c);
      if (c.peek) c.peek.visible = false;
    }
    this.last.setX(1e6);
  }

  /** From here on, new chunks appear one a frame. */
  play(): void {
    this.playing = true;
  }

  private thinning: Promise<void> = Promise.resolve();

  /** One after the other, so that it stays in the background. */
  private thinOut(c: Chunk): void {
    const { full } = c;
    if (c.group === 'fine' || !full?.index || c.far < 3000) return;
    // Taken now: the graphics card is about to get them, and this side lets go of its own.
    const corners = plainPositions(full);
    const far = Uint32Array.from(full.index.array.subarray(c.near, c.near + c.far));
    const size = full.boundingBox!.getSize(new THREE.Vector3());
    const error = THIN_ERROR / Math.max(size.x, size.y, size.z);
    this.thinning = this.thinning.then(async () => {
      if (this.gone) return;
      const index = await thinner(corners, far, 0.3, error, false);
      if (!index || this.gone) return;
      const tiny = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(full.attributes)) tiny.setAttribute(name, a);
      tiny.setIndex(new THREE.BufferAttribute(full.attributes.position.count > 65535 ? index : new Uint16Array(index), 1));
      tiny.boundingBox = full.boundingBox;
      tiny.boundingSphere = full.boundingSphere;
      c.tiny = tiny;
    }).catch(() => undefined);
  }

  /** The sun is about to draw its shadows: it wants to see everything. */
  forShadows(): void {
    for (const c of this.now) if (c.mesh) c.mesh.visible = true;
  }

  /** Every chunk of every planned stage is in: the unpacked models are no longer needed. */
  async finish(): Promise<void> {
    await Promise.allSettled([...this.chunks.values()].map((c) => this.bring(c)));
    if (!this.gone) closeKit();
  }

  /** `shadows`: they are redrawn this frame. */
  update(x: number, y: number, z: number, frustum?: THREE.Frustum, shadows = true): void {
    this.tick++;
    if (this.sending?.mesh) {
      this.sending.mesh.visible = this.now.includes(this.sending);
      this.sending.mesh.frustumCulled = true;
      this.sending.mesh.castShadow = this.sending.group !== 'fine';
      this.sending = null;
    }
    const next = this.arrived.shift();
    if (next) {
      const [c, data, shown] = next;
      const mesh = this.adopt(c, data);
      // Drawn once wherever it is, so that it does not arrive on the card in the middle of a turn.
      mesh.visible = true;
      mesh.frustumCulled = false;
      if (this.now.includes(c)) this.dark = true;
      else {
        mesh.geometry.setDrawRange(0, 0);
        mesh.castShadow = false;
      }
      this.sending = c;
      shown();
    }
    if (this.dark && this.arrived.length === 0) {
      this.dark = false;
      this.redraw();
    }

    const eye = this.last.set(x - this.last.x, y - this.last.y, z - this.last.z);
    // A cut to somewhere else: what was hidden there says nothing about here.
    const cut = eye.lengthSq() > 9;
    eye.set(x, y, z);
    // A phone's screen is too small to tell the simpler models from the full ones a few steps off.
    const near = this.profile.lite ? -9 : this.profile.phone ? Math.min(4, NEAR[this.profile.id]) : NEAR[this.profile.id];
    const { gl } = this;
    for (const c of this.now) {
      if (!c.mesh || !c.peek) continue;
      if (c.asked && c.query && gl.getQueryParameter(c.query, gl.QUERY_RESULT_AVAILABLE)) {
        c.asked = false;
        c.blind = gl.getQueryParameter(c.query, gl.QUERY_RESULT) ? 0 : c.blind + 1;
      }
      const away = c.box.distanceToPoint(eye);
      if (cut || away < 0.5 || (frustum && !frustum.intersectsBox(c.box))) {
        c.blind = 0;
        c.peek.visible = false;
      } else {
        c.peek.visible = !c.asked && (c.blind > 0 || (this.tick + c.slot) % LOOK_EVERY === 0);
      }
      // The wide chunks have you standing inside them nearly everywhere.
      const wide = this.profile.phone && (c.group === 'country' || c.group === 'own');
      c.distant = (wide && c.far > 0) || away > near + (c.distant ? -1.5 : 1.5);
      const hidden = c.blind >= BLIND || (c.group === 'fine' && away > FINE[this.profile.id]);
      c.from = c.distant ? c.near : 0;
      c.count = hidden ? 0 : c.distant ? c.far : c.near;
      c.full!.setDrawRange(c.from, c.count);
      c.mesh.geometry = c.tiny && c.distant && !shadows && this.profile.id === 'turbo' && away > (this.profile.lite ? 10 : this.profile.phone ? 16 : 24) ? c.tiny : c.full!;
      // Even an empty draw has to be set up, so what is hidden is not sent at all.
      if (c !== this.sending) c.mesh.visible = shadows || !hidden;
    }
  }

  dispose(): void {
    this.gone = true;
    this.arrived = [];
    for (const c of this.chunks.values()) {
      c.full?.dispose();
      c.tiny?.dispose();
      if (c.query) this.gl.deleteQuery(c.query);
    }
    this.cube.dispose();
    this.unseen.dispose();
  }
}
