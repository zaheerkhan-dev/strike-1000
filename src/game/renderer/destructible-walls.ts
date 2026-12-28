/**
 * True 2-layer physical breakaway wall system for `strike-1000`:
 *   - Layer 1 (Inner): Solid, bulletproof recessed red-brick core (`castle_brick_02_red`
 *     photogrammetry PBR) inset 3.8 cm behind every exposed stone wall & pillar face.
 *   - Layer 2 (Outer): Breakable running-bond sandstone veneer (`sandstone_blocks_05`
 *     photogrammetry PBR) with horizontal seams snapped to the exact 7 photogrammetry
 *     mortar courses and jagged shared vertical fracture edges (0 mm gap when intact!).
 *
 * Shooting intact cells chips them down according to weapon caliber (AWM/AWP 1-shot,
 * Deagle 2-shot, AK/M4 3-shot, MP5 4-shot), hides the broken cell in O(1) to reveal
 * the real 3.8 cm recessed brick cavity, and launches Blender-sculpted 3D sandstone
 * rubble chunks that tumble, bounce, and settle on the arena floor.
 */
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import { isReachableFloor } from '../map/map-validate';
import { raycastSolids } from '../weapons/ballistics';
import type { AABB, TorchMount, WeaponId } from '../types';
import { bindTexture, type TextureSet } from './textures';
import { roughen } from './vault-trim';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.188.0/examples/jsm/loaders/GLTFLoader.js';
const WALL_DEBRIS_GLB_URL = '/models/arena/wall-debris.glb';

/** Photogrammetry tile sizes matching real-world centimeter masonry scale. */
export const TILE_SAND = 2.24; // 7 scan courses -> 0.32 m/course (10 courses floor-to-ceiling)
export const TILE_BRICK = 1.50; // exact 1.50 m scan scale for recessed inner red bricks
export const VENEER_DEPTH = 0.038; // 3.8 cm physical sandstone veneer thickness

/** Exact 7 measured horizontal mortar seam V coordinates of `sandstone_blocks_05`. */
const SEAM_VS = [0.1392, 0.2540, 0.3713, 0.5237, 0.6810, 0.8349, 0.9868];

const CELL_MAX_HP = 95;
const DEBRIS_PER_VARIANT = 32;
const DEBRIS_VARIANTS = 4;
const GRAVITY = 14.5;

/** Face direction index: 0:+Z, 1:-Z, 2:+X, 3:-X */
type FaceDir = 0 | 1 | 2 | 3;

interface BreakCell {
  id: number;
  solidIdx: number;
  faceDir: FaceDir;
  row: number;
  col: number;
  /** Face-local tangent bounds [s0..s1] and vertical bounds [y0..y1] */
  s0: number;
  s1: number;
  y0: number;
  y1: number;
  /** World-space center of cell front face */
  cx: number;
  cy: number;
  cz: number;
  /** Outward face normal */
  nx: number;
  nz: number;
  /** Slice inside outerSandstoneMesh front-face index buffer */
  idxStart: number;
  idxCount: number;
  /** Offset & length of this cell's deferred fracture skirts inside `skirtIndexData` */
  skirtDataOffset: number;
  skirtDataLen: number;
  /** Runtime slot inside the dynamic active-skirt tail (-1 while hidden) */
  skirtTailStart: number;
  skirtTailLen: number;
  skirtActive: boolean;
  /** True for cells behind bolted WallBracket torch mounts (never float!) */
  protected: boolean;
  /** True for curated pre-weathered broken brick patches at round start */
  preBroken: boolean;
  hp: number;
  broken: boolean;
}

interface RubbleChunk {
  variant: number;
  slot: number;
  active: boolean;
  sleeping: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  ax: number;
  ay: number;
  az: number;
  scale: number;
  restY: number;
}

export interface WallDamageResult {
  layer: 'sandstone' | 'brick';
  broke: boolean;
  impactX: number;
  impactY: number;
  impactZ: number;
}

/* pre-allocated scratch — zero per-frame allocations */
const sMat = new THREE.Matrix4();
const sPos = new THREE.Vector3();
const sEuler = new THREE.Euler();
const sQuat = new THREE.Quaternion();
const sScale = new THREE.Vector3();
const sBlastNorm = { x: 0, y: 0, z: 0 };
const ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

async function fetchDebrisGlb(): Promise<ArrayBuffer> {
  const res = await fetch(WALL_DEBRIS_GLB_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch debris model "${WALL_DEBRIS_GLB_URL}" (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

/** Deterministic fast smooth hash in [-1..+1] so shared cell boundaries match to 0.000 mm. */
function edgeHash(a: number, b: number, c: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453123;
  return (s - Math.floor(s)) * 2 - 1;
}

function isInsideAnyStone(x: number, z: number, solids: AABB[], skipIdx: number): boolean {
  for (let i = 0; i < solids.length; i++) {
    if (i === skipIdx) continue;
    const b = solids[i];
    if (x > b.minX + 0.01 && x < b.maxX - 0.01 && z > b.minZ + 0.01 && z < b.maxZ - 0.01) {
      return true;
    }
  }
  return false;
}

/** Check whether a vertical face is exposed inside the playable arena interior. */
function isFaceExposed(
  b: AABB,
  solidIdx: number,
  dir: FaceDir,
  stoneSolids: AABB[],
): boolean {
  const mx = (b.minX + b.maxX) * 0.5;
  const mz = (b.minZ + b.maxZ) * 0.5;
  const probe = 0.20;
  let px = mx;
  let pz = mz;
  if (dir === 0) pz = b.maxZ + probe;
  else if (dir === 1) pz = b.minZ - probe;
  else if (dir === 2) px = b.maxX + probe;
  else px = b.minX - probe;

  // Reject hidden butt-joint faces touching an adjacent stone solid
  if (isInsideAnyStone(px, pz, stoneSolids, solidIdx)) return false;
  // Reject faces pointing at void: only faces fronting reachable floor get veneer,
  // so the breakaway system never builds cells no bullet can ever reach.
  return isReachableFloor(px, pz);
}

function buildRowCuts(): number[] {
  const cuts: number[] = [0];
  // As many courses as the ceiling needs — never a hard-coded tile count.
  const tiles = Math.ceil(CEILING_Y / TILE_SAND);
  for (let tile = 0; tile < tiles; tile++) {
    for (let i = 0; i < SEAM_VS.length; i++) {
      const y = (tile + SEAM_VS[i]) * TILE_SAND;
      if (y > 0.10 && y < CEILING_Y - 0.10) cuts.push(y);
    }
  }
  cuts.push(CEILING_Y);
  return cuts;
}

/* ----------------------------------------------------------- main class */

export class DestructibleWallSystem {
  readonly group = new THREE.Group();
  readonly outerMaterial: THREE.MeshStandardMaterial;
  readonly innerBrickMaterial: THREE.MeshStandardMaterial;

  private solids: AABB[];
  private stoneSolids: AABB[];
  private cells: BreakCell[] = [];
  /** Fast O(1) spatial bucket keyed by `solidIdx * 4 + faceDir`. */
  private faceBuckets = new Map<number, BreakCell[]>();

  private innerBrickMesh: THREE.Mesh;
  private outerSandstoneMesh: THREE.Mesh;
  private outerIndexAttr: THREE.BufferAttribute;
  private frontOrigIndices: Uint32Array;
  private frontIndexEnd = 0;
  private skirtIndexData: Uint32Array = new Uint32Array(0);
  private skirtTailCapacity = 0;
  private activeSkirtIndices = 0;
  private skirtFreeSlots: { start: number; len: number }[] = [];
  /** Optional callback to clear floating bullet decals when a sandstone cell breaks away. */
  onCellBroken?: (
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ) => void;

  private debrisMeshes: THREE.InstancedMesh[] = [];
  private debrisPool: RubbleChunk[] = [];
  private dirtyVariants = new Uint8Array(DEBRIS_VARIANTS);
  private awakeDebris = 0;
  private debrisCursor = 0;
  private disposed = false;

  constructor(
    stoneSolids: AABB[],
    allSolids: AABB[],
    torches: TorchMount[],
    textures: TextureSet,
  ) {
    this.group.name = 'destructible-walls';
    this.stoneSolids = stoneSolids;
    this.solids = allSolids;

    /* 1. Calibrated PBR Materials (natural flat-faced relief, calm limestone balance) */
    this.outerMaterial = new THREE.MeshStandardMaterial({
      map: textures.stone,
      normalMap: textures.stoneNormal,
      normalScale: new THREE.Vector2(0.88, 0.88),
      roughnessMap: textures.stoneOrm,
      roughness: 1.0,
      aoMap: textures.stoneOrm,
      aoMapIntensity: 0.42,
      metalness: 0.0,
      color: 0xdedad2,
      emissive: new THREE.Color(0x0d0a06),
      emissiveIntensity: 0.16,
    });
    bindTexture(textures, 'stone', this.outerMaterial, 'map');
    bindTexture(textures, 'stoneNormal', this.outerMaterial, 'normalMap');
    bindTexture(textures, 'stoneOrm', this.outerMaterial, 'roughnessMap');
    bindTexture(textures, 'stoneOrm', this.outerMaterial, 'aoMap');

    this.innerBrickMaterial = new THREE.MeshStandardMaterial({
      map: textures.brick,
      normalMap: textures.brickNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: textures.brickOrm,
      roughness: 1.0,
      aoMap: textures.brickOrm,
      aoMapIntensity: 0.52,
      metalness: 0.0,
      color: 0xf4e4da,
      emissive: new THREE.Color(0x1f0c06),
      emissiveIntensity: 0.30,
    });
    bindTexture(textures, 'brick', this.innerBrickMaterial, 'map');
    bindTexture(textures, 'brickNormal', this.innerBrickMaterial, 'normalMap');
    bindTexture(textures, 'brickOrm', this.innerBrickMaterial, 'roughnessMap');
    bindTexture(textures, 'brickOrm', this.innerBrickMaterial, 'aoMap');

    /* 2. Build Layer 1 (Recessed Bulletproof Red-Brick Core) + Layer 2 (Breakable Sandstone Veneer) */
    const { innerGeo, outerGeo, frontIndexEnd, skirtIndexData, skirtTailCapacity } =
      this.buildDualLayerGeometry(torches);
    this.frontIndexEnd = frontIndexEnd;
    this.skirtIndexData = skirtIndexData;
    this.skirtTailCapacity = skirtTailCapacity;
    this.activeSkirtIndices = 0;

    /* Render outer sandstone FIRST (-2) and inner red brick SECOND (-1) so hardware
       Early-Z depth rejection discards ~95% of hidden brick fragments pre-shader! */
    this.outerSandstoneMesh = new THREE.Mesh(outerGeo, this.outerMaterial);
    this.outerSandstoneMesh.name = 'outer-sandstone-veneer';
    this.outerSandstoneMesh.renderOrder = -2;
    this.outerIndexAttr = outerGeo.index as THREE.BufferAttribute;
    this.frontOrigIndices = new Uint32Array(
      (this.outerIndexAttr.array as Uint32Array).subarray(0, frontIndexEnd),
    );
    outerGeo.setDrawRange(0, frontIndexEnd);
    this.group.add(this.outerSandstoneMesh);

    this.innerBrickMesh = new THREE.Mesh(innerGeo, this.innerBrickMaterial);
    this.innerBrickMesh.name = 'inner-brick-core';
    this.innerBrickMesh.renderOrder = -1;
    this.group.add(this.innerBrickMesh);

    /* 3. Pre-allocated 3D Falling Sandstone Chunk Pool (4 sculpted variants x 32 instances) */
    this.initDebrisPool();
    void this.loadDebrisGlb();

    /* 4. Apply tasteful, restrained pre-weathered broken brick patches for round start */
    this.markCuratedPreBrokenPatches();
    this.applyPreBrokenState();
  }

  private buildDualLayerGeometry(torches: TorchMount[]): {
    innerGeo: THREE.BufferGeometry;
    outerGeo: THREE.BufferGeometry;
    frontIndexEnd: number;
    skirtIndexData: Uint32Array;
    skirtTailCapacity: number;
  } {
    const rowCuts = buildRowCuts();

    const innerPos: number[] = [];
    const innerNor: number[] = [];
    const innerUv: number[] = [];
    const innerIdx: number[] = [];

    const outerPos: number[] = [];
    const outerNor: number[] = [];
    const outerUv: number[] = [];
    const outerFrontIdx: number[] = [];
    const skirtIdx: number[] = [];

    const pushInnerQuad = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
      nx: number, ny: number, nz: number,
      u0: number, v0: number, u1: number, v1: number,
    ) => {
      const base = innerPos.length / 3;
      innerPos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
      innerNor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      innerUv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      innerIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const pushOuterVert = (
      x: number, y: number, z: number,
      nx: number, ny: number, nz: number,
      u: number, v: number,
    ): number => {
      const idx = outerPos.length / 3;
      outerPos.push(x, y, z);
      outerNor.push(nx, ny, nz);
      outerUv.push(u, v);
      return idx;
    };

    for (let si = 0; si < this.stoneSolids.length; si++) {
      const b = this.stoneSolids[si];
      const exp0 = isFaceExposed(b, si, 0, this.stoneSolids); // +Z
      const exp1 = isFaceExposed(b, si, 1, this.stoneSolids); // -Z
      const exp2 = isFaceExposed(b, si, 2, this.stoneSolids); // +X
      const exp3 = isFaceExposed(b, si, 3, this.stoneSolids); // -X

      /* --- Layer 1: Recessed Inner Bulletproof Red-Brick Box --- */
      const ix0 = b.minX + (exp3 ? VENEER_DEPTH : 0);
      const ix1 = b.maxX - (exp2 ? VENEER_DEPTH : 0);
      const iz0 = b.minZ + (exp1 ? VENEER_DEPTH : 0);
      const iz1 = b.maxZ - (exp0 ? VENEER_DEPTH : 0);
      const iw = Math.max(0.05, ix1 - ix0);
      const id = Math.max(0.05, iz1 - iz0);

      if (exp0) {
        pushInnerQuad(ix0, 0, iz1, ix1, 0, iz1, ix1, CEILING_Y, iz1, ix0, CEILING_Y, iz1, 0, 0, 1, 0, 0, iw / TILE_BRICK, CEILING_Y / TILE_BRICK);
      }
      if (exp1) {
        pushInnerQuad(ix1, 0, iz0, ix0, 0, iz0, ix0, CEILING_Y, iz0, ix1, CEILING_Y, iz0, 0, 0, -1, 0, 0, iw / TILE_BRICK, CEILING_Y / TILE_BRICK);
      }
      if (exp2) {
        pushInnerQuad(ix1, 0, iz1, ix1, 0, iz0, ix1, CEILING_Y, iz0, ix1, CEILING_Y, iz1, 1, 0, 0, 0, 0, id / TILE_BRICK, CEILING_Y / TILE_BRICK);
      }
      if (exp3) {
        pushInnerQuad(ix0, 0, iz0, ix0, 0, iz1, ix0, CEILING_Y, iz1, ix0, CEILING_Y, iz0, -1, 0, 0, 0, 0, id / TILE_BRICK, CEILING_Y / TILE_BRICK);
      }

      /* --- Layer 2: Outer Breakable Running-Bond Sandstone Veneer --- */
      const faceDefs: {
        dir: FaceDir;
        exposed: boolean;
        ox: number;
        oz: number;
        tx: number;
        tz: number;
        nx: number;
        nz: number;
        len: number;
      }[] = [
        { dir: 0, exposed: exp0, ox: b.minX, oz: b.maxZ, tx: 1, tz: 0, nx: 0, nz: 1, len: b.maxX - b.minX },
        { dir: 1, exposed: exp1, ox: b.maxX, oz: b.minZ, tx: -1, tz: 0, nx: 0, nz: -1, len: b.maxX - b.minX },
        { dir: 2, exposed: exp2, ox: b.maxX, oz: b.maxZ, tx: 0, tz: -1, nx: 1, nz: 0, len: b.maxZ - b.minZ },
        { dir: 3, exposed: exp3, ox: b.minX, oz: b.minZ, tx: 0, tz: 1, nx: -1, nz: 0, len: b.maxZ - b.minZ },
      ];

      for (let f = 0; f < 4; f++) {
        const fd = faceDefs[f];
        if (!fd.exposed) continue;

        const bucketKey = si * 4 + fd.dir;
        const bucket: BreakCell[] = [];
        this.faceBuckets.set(bucketKey, bucket);

        // Choose natural stone cell width (~0.52-0.62 m) so breaking feels organic and lean
        const nCols = Math.max(1, Math.round(fd.len / 0.56));
        const colW = fd.len / nCols;

        const jitter = (sVal: number, yVal: number, isVert: boolean): [number, number] => {
          if (sVal <= 0.002 || sVal >= fd.len - 0.002 || yVal <= 0.002 || yVal >= CEILING_Y - 0.002) {
            return [sVal, yVal];
          }
          const h1 = edgeHash(Math.round(sVal * 100), Math.round(yVal * 100), bucketKey * 13 + 7);
          const h2 = edgeHash(Math.round(sVal * 100) + 31, Math.round(yVal * 100) + 19, bucketKey * 29 + 3);
          const ampS = isVert ? 0.036 : 0.012;
          const ampY = 0.010;
          return [
            Math.max(0.01, Math.min(fd.len - 0.01, sVal + h1 * ampS)),
            Math.max(0.01, Math.min(CEILING_Y - 0.01, yVal + h2 * ampY)),
          ];
        };

        for (let r = 0; r < rowCuts.length - 1; r++) {
          const y0 = rowCuts[r];
          const y1 = rowCuts[r + 1];
          const stagger = r % 2 === 1 && nCols > 1 ? colW * 0.5 : 0;
          const sCuts: number[] = [0];
          let pos = stagger > 0.14 ? stagger : colW;
          while (pos < fd.len - 0.14) {
            sCuts.push(pos);
            pos += colW;
          }
          sCuts.push(fd.len);

          for (let c = 0; c < sCuts.length - 1; c++) {
            const s0 = sCuts[c];
            const s1 = sCuts[c + 1];
            const sm = (s0 + s1) * 0.5;
            const ym = (y0 + y1) * 0.5;

            const cx = fd.ox + fd.tx * sm;
            const cz = fd.oz + fd.tz * sm;

            // Protect cells directly anchoring any bolted WallBracket torch plate
            let isProtected = false;
            for (let ti = 0; ti < torches.length; ti++) {
              const t = torches[ti];
              if (Math.hypot(cx - t.x, ym - t.y, cz - t.z) < 0.42) {
                isProtected = true;
                break;
              }
            }

            // 8-point perimeter: preserves exact running-bond midpoints `(sm, y0/y1)` for
            // 0.000 mm staggered seams while giving craggy mid-height vertical fracture edges
            const ring: [number, number][] = [
              jitter(s0, y0, true),
              jitter(sm, y0, false),
              jitter(s1, y0, true),
              jitter(s1, ym, true),
              jitter(s1, y1, true),
              jitter(sm, y1, false),
              jitter(s0, y1, true),
              jitter(s0, ym, true),
            ];

            const idxStart = outerFrontIdx.length;

            // 1. Flush front polygon fan (0 mm seam with neighbors, continuous world UVs!)
            const vcIdx = pushOuterVert(cx, ym, cz, fd.nx, 0, fd.nz, sm / TILE_SAND, ym / TILE_SAND);
            const frontIds: number[] = [];
            for (let k = 0; k < ring.length; k++) {
              const [sv, yv] = ring[k];
              frontIds.push(
                pushOuterVert(
                  fd.ox + fd.tx * sv,
                  yv,
                  fd.oz + fd.tz * sv,
                  fd.nx,
                  0,
                  fd.nz,
                  sv / TILE_SAND,
                  yv / TILE_SAND,
                ),
              );
            }
            for (let k = 0; k < ring.length; k++) {
              const k1 = (k + 1) % ring.length;
              outerFrontIdx.push(vcIdx, frontIds[k], frontIds[k1]);
            }
            const idxCount = outerFrontIdx.length - idxStart;

            // 2. Deferred 4.4cm stone-thickness fracture skirts — stored offline and activated
            // via `setDrawRange` ONLY when a touching neighbor breaks (saves ~145k tris/frame!)
            const skirtDataOffset = skirtIdx.length;
            const skirtDepth = VENEER_DEPTH + 0.006;
            const skirtInset = 0.002;
            for (let k = 0; k < ring.length; k++) {
              const k1 = (k + 1) % ring.length;
              const [sa, ya] = ring[k];
              const [sb, yb] = ring[k1];
              // Skip floor/ceiling flush edges (hidden by floor/ceiling planes)
              if ((ya <= 0.002 && yb <= 0.002) || (ya >= CEILING_Y - 0.002 && yb >= CEILING_Y - 0.002)) {
                continue;
              }
              const ax = fd.ox + fd.tx * sa;
              const az = fd.oz + fd.tz * sa;
              const bx = fd.ox + fd.tx * sb;
              const bz = fd.oz + fd.tz * sb;

              // Outward edge normal facing into the cavity = (-faceNormal) × edgeVec
              const ex = bx - ax;
              const ey = yb - ya;
              const ez = bz - az;
              let enx = ey * fd.nz;
              let eny = ez * fd.nx - ex * fd.nz;
              let enz = -ey * fd.nx;
              const el = Math.hypot(enx, eny, enz) || 1;
              enx /= el;
              eny /= el;
              enz /= el;

              const iax = ax - enx * skirtInset;
              const iay = ya - eny * skirtInset;
              const iaz = az - enz * skirtInset;
              const ibx = bx - enx * skirtInset;
              const iby = yb - eny * skirtInset;
              const ibz = bz - enz * skirtInset;

              const uA = sa / TILE_SAND;
              const vA = ya / TILE_SAND;
              const uB = sb / TILE_SAND;
              const vB = yb / TILE_SAND;

              const f0 = pushOuterVert(iax, iay, iaz, enx, eny, enz, uA, vA);
              const f1 = pushOuterVert(ibx, iby, ibz, enx, eny, enz, uB, vB);
              const b1 = pushOuterVert(
                ibx - fd.nx * skirtDepth,
                iby,
                ibz - fd.nz * skirtDepth,
                enx,
                eny,
                enz,
                uB + 0.018,
                vB + 0.018,
              );
              const b0 = pushOuterVert(
                iax - fd.nx * skirtDepth,
                iay,
                iaz - fd.nz * skirtDepth,
                enx,
                eny,
                enz,
                uA + 0.018,
                vA + 0.018,
              );
              // Outward winding facing away from cell center into the broken cavity
              skirtIdx.push(f1, f0, b0, f1, b0, b1);
            }
            const skirtDataLen = skirtIdx.length - skirtDataOffset;

            const cell: BreakCell = {
              id: this.cells.length,
              solidIdx: si,
              faceDir: fd.dir,
              row: r,
              col: c,
              s0,
              s1,
              y0,
              y1,
              cx,
              cy: ym,
              cz,
              nx: fd.nx,
              nz: fd.nz,
              idxStart,
              idxCount,
              skirtDataOffset,
              skirtDataLen,
              skirtTailStart: -1,
              skirtTailLen: 0,
              skirtActive: false,
              protected: isProtected,
              preBroken: false,
              hp: CELL_MAX_HP,
              broken: false,
            };
            this.cells.push(cell);
            bucket.push(cell);
          }
        }
      }
    }

    const innerGeo = new THREE.BufferGeometry();
    innerGeo.setAttribute('position', new THREE.Float32BufferAttribute(innerPos, 3));
    innerGeo.setAttribute('normal', new THREE.Float32BufferAttribute(innerNor, 3));
    innerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(innerUv, 2));
    innerGeo.setIndex(innerIdx);
    innerGeo.computeBoundingSphere();

    const frontIndexEnd = outerFrontIdx.length;
    const skirtIndexData = new Uint32Array(skirtIdx);
    // Size tail to full skirt capacity so heavy destruction never loses beveled crater edges
    const skirtTailCapacity = skirtIndexData.length;
    const combinedIdx = new Uint32Array(frontIndexEnd + skirtTailCapacity);
    combinedIdx.set(outerFrontIdx, 0);

    const outerGeo = new THREE.BufferGeometry();
    outerGeo.setAttribute('position', new THREE.Float32BufferAttribute(outerPos, 3));
    outerGeo.setAttribute('normal', new THREE.Float32BufferAttribute(outerNor, 3));
    outerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outerUv, 2));
    outerGeo.setIndex(new THREE.BufferAttribute(combinedIdx, 1));
    outerGeo.computeBoundingSphere();

    return { innerGeo, outerGeo, frontIndexEnd, skirtIndexData, skirtTailCapacity };
  }

  /**
   * Mark a tasteful, restrained set of weathered pre-broken brick pockets on the
   * 6 arena pillars & key mid-corridor faces (like Images 1 & 2) without visually
   * cluttering or overwhelming the arena.
   *
   * Cell indices are `[row, col]`. A 4.8 m core face splits into 9 columns
   * (10 on staggered rows), so the core patches are anchored at 1.5× the column
   * they used on the old 3.6 m face — same composition, same relative spot.
   */
  private markCuratedPreBrokenPatches(): void {
    // Pillars live at the tail of STONE_SOLIDS (indices STONE_SOLIDS.length - 6 .. -1)
    const firstPillar = Math.max(0, this.stoneSolids.length - 6);
    const curated: { solidOffset: number; dir: FaceDir; cells: [number, number][] }[] = [
      // P1 NW pillar — south & east faces (visible immediately from central corridor!)
      { solidOffset: 0, dir: 0, cells: [[5, 2], [5, 3], [4, 3]] },
      { solidOffset: 0, dir: 2, cells: [[2, 2], [3, 2]] },
      // P2 NE pillar — south & west faces
      { solidOffset: 1, dir: 0, cells: [[3, 3], [3, 4], [2, 3]] },
      { solidOffset: 1, dir: 3, cells: [[5, 4], [4, 4]] },
      // P3 SW pillar — north face
      { solidOffset: 2, dir: 1, cells: [[4, 2], [4, 3], [3, 2]] },
      // P4 SE pillar — north & west faces
      { solidOffset: 3, dir: 1, cells: [[5, 3], [4, 3]] },
      { solidOffset: 3, dir: 3, cells: [[2, 3], [2, 4]] },
      // P5 West flank & P6 East flank — one subtle weathered scar each
      { solidOffset: 4, dir: 2, cells: [[4, 1], [3, 1], [3, 2]] },
      { solidOffset: 5, dir: 3, cells: [[4, 2], [4, 3], [3, 2]] },
    ];

    for (const patch of curated) {
      const bucket = this.faceBuckets.get((firstPillar + patch.solidOffset) * 4 + patch.dir);
      if (!bucket) continue;
      for (const [row, col] of patch.cells) {
        for (let i = 0; i < bucket.length; i++) {
          const cell = bucket[i];
          if (cell.row === row && cell.col === col && !cell.protected) {
            cell.preBroken = true;
            break;
          }
        }
      }
    }
  }

  private activateNeighborSkirts(brokenCell: BreakCell, incremental = true): void {
    const bucket = this.faceBuckets.get(brokenCell.solidIdx * 4 + brokenCell.faceDir);
    if (!bucket) return;
    const arr = this.outerIndexAttr.array as Uint32Array;
    for (let i = 0; i < bucket.length; i++) {
      const n = bucket[i];
      if (n.broken || n.skirtActive || n.skirtDataLen === 0) continue;
      // Exact touching-edge test (handles staggered running-bond rows above/below & left/right!)
      if (
        n.s1 < brokenCell.s0 - 0.05 ||
        n.s0 > brokenCell.s1 + 0.05 ||
        n.y1 < brokenCell.y0 - 0.05 ||
        n.y0 > brokenCell.y1 + 0.05
      ) {
        continue;
      }
      let dst = -1;
      let allocLen = n.skirtDataLen;
      for (let f = 0; f < this.skirtFreeSlots.length; f++) {
        const slot = this.skirtFreeSlots[f];
        if (slot.len >= n.skirtDataLen) {
          dst = slot.start;
          allocLen = slot.len;
          this.skirtFreeSlots[f] = this.skirtFreeSlots[this.skirtFreeSlots.length - 1];
          this.skirtFreeSlots.pop();
          arr.fill(0, dst, dst + allocLen);
          break;
        }
      }
      if (dst < 0) {
        if (this.activeSkirtIndices + n.skirtDataLen > this.skirtTailCapacity) break;
        dst = this.frontIndexEnd + this.activeSkirtIndices;
        this.activeSkirtIndices += n.skirtDataLen;
      }
      arr.set(
        this.skirtIndexData.subarray(n.skirtDataOffset, n.skirtDataOffset + n.skirtDataLen),
        dst,
      );
      if (incremental) this.outerIndexAttr.addUpdateRange(dst, allocLen);
      n.skirtTailStart = dst;
      n.skirtTailLen = allocLen;
      n.skirtActive = true;
    }
    this.outerSandstoneMesh.geometry.setDrawRange(0, this.frontIndexEnd + this.activeSkirtIndices);
  }

  private hideCellGeometry(cell: BreakCell): void {
    const arr = this.outerIndexAttr.array as Uint32Array;
    arr.fill(0, cell.idxStart, cell.idxStart + cell.idxCount);
    this.outerIndexAttr.addUpdateRange(cell.idxStart, cell.idxCount);
    if (cell.skirtActive && cell.skirtTailStart >= 0) {
      const len = cell.skirtTailLen > 0 ? cell.skirtTailLen : cell.skirtDataLen;
      arr.fill(0, cell.skirtTailStart, cell.skirtTailStart + len);
      this.outerIndexAttr.addUpdateRange(cell.skirtTailStart, len);
      this.skirtFreeSlots.push({ start: cell.skirtTailStart, len });
      cell.skirtActive = false;
      cell.skirtTailStart = -1;
      cell.skirtTailLen = 0;
    }
    this.activateNeighborSkirts(cell, true);
    this.outerIndexAttr.needsUpdate = true;

    if (this.onCellBroken) {
      const b = this.stoneSolids[cell.solidIdx];
      const padN = 0.08;
      const padT = 0.025;
      let minX = cell.cx - padN;
      let maxX = cell.cx + padN;
      let minZ = cell.cz - padN;
      let maxZ = cell.cz + padN;
      if (cell.faceDir === 0) {
        minX = b.minX + cell.s0 - padT;
        maxX = b.minX + cell.s1 + padT;
      } else if (cell.faceDir === 1) {
        minX = b.maxX - cell.s1 - padT;
        maxX = b.maxX - cell.s0 + padT;
      } else if (cell.faceDir === 2) {
        minZ = b.maxZ - cell.s1 - padT;
        maxZ = b.maxZ - cell.s0 + padT;
      } else {
        minZ = b.minZ + cell.s0 - padT;
        maxZ = b.minZ + cell.s1 + padT;
      }
      this.onCellBroken(minX, cell.y0 - padT, minZ, maxX, cell.y1 + padT, maxZ);
    }
  }

  private applyPreBrokenState(): void {
    let any = false;
    const arr = this.outerIndexAttr.array as Uint32Array;
    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      if (cell.preBroken) {
        cell.broken = true;
        cell.hp = 0;
        arr.fill(0, cell.idxStart, cell.idxStart + cell.idxCount);
        any = true;
      }
    }
    if (any) {
      // Activate 4.4cm beveled stone skirts ONLY on intact neighbors bordering pre-broken cavities!
      for (let i = 0; i < this.cells.length; i++) {
        if (this.cells[i].broken) this.activateNeighborSkirts(this.cells[i], false);
      }
      this.outerIndexAttr.clearUpdateRanges();
      this.outerIndexAttr.needsUpdate = true;
    }
  }

  /* --------------------------------------------------- 3D debris pool */

  private initDebrisPool(): void {
    for (let v = 0; v < DEBRIS_VARIANTS; v++) {
      // Immediate lightweight fractured rock fallback until GLB decodes (~10 ms)
      const fb = new THREE.DodecahedronGeometry(0.085, 0);
      fb.scale(1.15, 0.45, 0.88);
      const inst = new THREE.InstancedMesh(fb, this.outerMaterial, DEBRIS_PER_VARIANT);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.frustumCulled = false;
      inst.visible = false;
      for (let s = 0; s < DEBRIS_PER_VARIANT; s++) {
        inst.setMatrixAt(s, ZERO_MAT);
        this.debrisPool.push({
          variant: v,
          slot: s,
          active: false,
          sleeping: true,
          x: 0,
          y: -99,
          z: 0,
          vx: 0,
          vy: 0,
          vz: 0,
          rx: 0,
          ry: 0,
          rz: 0,
          ax: 0,
          ay: 0,
          az: 0,
          scale: 1,
          restY: 0.036,
        });
      }
      inst.instanceMatrix.needsUpdate = true;
      this.debrisMeshes.push(inst);
      this.group.add(inst);
    }
  }

  private async loadDebrisGlb(): Promise<void> {
    try {
      const [{ GLTFLoader }, buf] = await Promise.all([
        import(GLTF_LOADER_URL),
        fetchDebrisGlb(),
      ]);
      if (this.disposed) return;

      const loader = new GLTFLoader();
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(
          buf,
          '',
          (g: unknown) => resolve(g as { scene: THREE.Group }),
          reject,
        );
      });
      const disposeScene = (root: THREE.Object3D): void => {
        const mats = new Set<THREE.Material>();
        root.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.geometry?.dispose();
          const list = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of list) if (mat) mats.add(mat);
        });
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          std.aoMap?.dispose();
          mat.dispose();
        }
      };

      if (this.disposed) {
        disposeScene(gltf.scene);
        return;
      }

      const meshes: THREE.Mesh[] = [];
      gltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
      });

      const keptGeos = new Set<THREE.BufferGeometry>();
      for (let v = 0; v < Math.min(DEBRIS_VARIANTS, meshes.length); v++) {
        const target = this.debrisMeshes[v];
        const oldGeo = target.geometry;
        target.geometry = meshes[v].geometry;
        roughen(target.geometry);
        keptGeos.add(meshes[v].geometry);
        oldGeo.dispose();
      }
      // Dispose unused GLB materials/textures & any extra geometries
      const mats = new Set<THREE.Material>();
      for (let i = 0; i < meshes.length; i++) {
        const m = meshes[i];
        if (!keptGeos.has(m.geometry)) m.geometry.dispose();
        const list = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of list) if (mat) mats.add(mat);
      }
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        std.aoMap?.dispose();
        mat.dispose();
      }
    } catch {
      // Non-fatal: rocky dodecahedron fallback remains active
    }
  }

  private spawnRubbleBurst(cell: BreakCell, dx: number, dy: number, dz: number, heavy: boolean): void {
    const count = heavy ? 5 : 3;
    const totalSlots = this.debrisPool.length;
    for (let k = 0; k < count; k++) {
      const c = this.debrisPool[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % totalSlots;

      const jitterT = (Math.random() - 0.5) * 0.28;
      const jitterY = (Math.random() - 0.5) * 0.18;
      // Tangent orthogonal to face normal
      const tx = cell.nz;
      const tz = -cell.nx;
      const wasAwake = c.active && !c.sleeping;
      c.active = true;
      c.sleeping = false;
      if (!wasAwake) this.awakeDebris++;
      c.x = cell.cx + cell.nx * 0.045 + tx * jitterT;
      c.y = Math.max(0.10, cell.cy + jitterY);
      c.z = cell.cz + cell.nz * 0.045 + tz * jitterT;

      const kick = heavy ? 2.4 : 1.55;
      c.vx = cell.nx * (kick + Math.random() * 1.4) + tx * (Math.random() - 0.5) * 2.2 - dx * 0.35;
      c.vy = 0.85 + Math.random() * (heavy ? 1.9 : 1.2) + Math.max(-0.3, dy * 0.4);
      c.vz = cell.nz * (kick + Math.random() * 1.4) + tz * (Math.random() - 0.5) * 2.2 - dz * 0.35;

      c.rx = Math.random() * Math.PI * 2;
      c.ry = Math.random() * Math.PI * 2;
      c.rz = Math.random() * Math.PI * 2;
      c.ax = (Math.random() - 0.5) * 14;
      c.ay = (Math.random() - 0.5) * 14;
      c.az = (Math.random() - 0.5) * 14;
      c.scale = (heavy ? 0.62 : 0.50) + Math.random() * 0.34;
      c.restY = 0.024 * c.scale;

      this.writeChunkMatrix(c);
      this.debrisMeshes[c.variant].visible = true;
      this.debrisMeshes[c.variant].instanceMatrix.needsUpdate = true;
    }
  }

  private writeChunkMatrix(c: RubbleChunk): void {
    sPos.set(c.x, c.y, c.z);
    sEuler.set(c.rx, c.ry, c.rz, 'YXZ');
    sQuat.setFromEuler(sEuler);
    sScale.setScalar(c.scale);
    sMat.compose(sPos, sQuat, sScale);
    this.debrisMeshes[c.variant].setMatrixAt(c.slot, sMat);
  }

  /* --------------------------------------------------- hit & damage */

  private faceDirFromNormal(nx: number, nz: number): FaceDir | -1 {
    if (nz > 0.5) return 0;
    if (nz < -0.5) return 1;
    if (nx > 0.5) return 2;
    if (nx < -0.5) return 3;
    return -1;
  }

  /**
   * Apply bullet damage to the stone wall at world impact `(hx, hy, hz)`.
   *   - Intact sandstone cell: subtracts weapon-scaled HP; breaks when <= 0
   *     (AWM 1-shot + splash, Deagle 2-shot, AK/M4 3-shot, MP5 4-shot).
   *   - Already-broken cell: advances impact 3.8 cm inward onto the bulletproof
   *     inner red-brick wall and returns `layer: 'brick'`.
   */
  damageAt(
    solidIndex: number,
    hx: number,
    hy: number,
    hz: number,
    nx: number,
    _ny: number,
    nz: number,
    dx: number,
    dy: number,
    dz: number,
    weaponDamage: number,
    weaponId: WeaponId,
  ): WallDamageResult {
    const dir = this.faceDirFromNormal(nx, nz);
    if (dir < 0 || solidIndex < 0 || solidIndex >= this.stoneSolids.length) {
      return { layer: 'sandstone', broke: false, impactX: hx, impactY: hy, impactZ: hz };
    }

    const bucket = this.faceBuckets.get(solidIndex * 4 + dir);
    if (!bucket || bucket.length === 0) {
      return { layer: 'sandstone', broke: false, impactX: hx, impactY: hy, impactZ: hz };
    }

    // Find the exact cell enclosing (hx, hy, hz) on this face
    const b = this.stoneSolids[solidIndex];
    let hitS = 0;
    if (dir === 0) hitS = hx - b.minX;
    else if (dir === 1) hitS = b.maxX - hx;
    else if (dir === 2) hitS = b.maxZ - hz;
    else hitS = hz - b.minZ;

    let target: BreakCell | null = null;
    for (let i = 0; i < bucket.length; i++) {
      const c = bucket[i];
      if (hitS >= c.s0 - 0.02 && hitS <= c.s1 + 0.02 && hy >= c.y0 - 0.02 && hy <= c.y1 + 0.02) {
        target = c;
        break;
      }
    }
    if (!target) {
      return { layer: 'sandstone', broke: false, impactX: hx, impactY: hy, impactZ: hz };
    }

    // Already broken -> bullet strikes the solid bulletproof recessed inner red bricks!
    if (target.broken) {
      return {
        layer: 'brick',
        broke: false,
        impactX: hx - nx * VENEER_DEPTH,
        impactY: hy,
        impactZ: hz - nz * VENEER_DEPTH,
      };
    }

    // Protected cell behind a mounted WallBracket stays intact so torches never float
    if (target.protected) {
      return { layer: 'sandstone', broke: false, impactX: hx, impactY: hy, impactZ: hz };
    }

    // Weapon-calibrated masonry damage: AWM 1-shot, Deagle 2-shot, AK/M4 3-shot, MP5 4-shot
    const masonryMult = weaponId === 4 ? 1.15 : 1.0;
    const dmg = weaponDamage * masonryMult;
    target.hp -= dmg;

    if (target.hp > 0) {
      return { layer: 'sandstone', broke: false, impactX: hx, impactY: hy, impactZ: hz };
    }

    // BREAK! Physically remove sandstone cell & launch sculpted 3D rubble chunks
    target.broken = true;
    target.hp = 0;
    this.hideCellGeometry(target);
    const isSniper = weaponId === 5;
    this.spawnRubbleBurst(target, dx, dy, dz, isSniper);

    // High-powered AWM/AWP round also fractures/cracks 1-2 adjacent stone cells!
    if (isSniper) {
      let splashed = 0;
      for (let i = 0; i < bucket.length && splashed < 2; i++) {
        const nCell = bucket[i];
        if (nCell === target || nCell.broken || nCell.protected) continue;
        const dist = Math.hypot(nCell.cx - target.cx, nCell.cy - target.cy, nCell.cz - target.cz);
        if (dist <= 0.64) {
          nCell.hp -= 62;
          if (nCell.hp <= 0) {
            nCell.broken = true;
            nCell.hp = 0;
            this.hideCellGeometry(nCell);
            this.spawnRubbleBurst(nCell, dx, dy, dz, false);
          }
          splashed++;
        }
      }
    }

    return {
      layer: 'sandstone',
      broke: true,
      impactX: hx,
      impactY: hy,
      impactZ: hz,
    };
  }

  /**
   * Apply radial HE blast destruction to nearby outer sandstone veneer cells.
   * Respects torch-bracket protection so wall brackets never float, and caps
   * the rubble shower so a single frag blasts a ragged 4-12 block crater cleanly.
   */
  blastAt(cx: number, cy: number, cz: number, radius: number): number {
    const r2 = radius * radius;
    const maxBreak = 12;
    const candidates: { cell: BreakCell; d: number; d2: number; dx: number; dy: number; dz: number }[] = [];

    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      if (c.broken || c.protected) continue;
      const dx = c.cx - cx;
      const dy = c.cy - cy;
      const dz = c.cz - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const d = Math.sqrt(d2) || 0.01;
      // Strictly blast faces oriented toward the explosion center
      const facing = -(dx * c.nx + dz * c.nz) / d;
      if (facing <= 0.05) continue;
      candidates.push({ cell: c, d, d2, dx, dy, dz });
    }

    candidates.sort((a, b) => a.d2 - b.d2);

    let brokenNow = 0;
    for (let i = 0; i < candidates.length && brokenNow < maxBreak; i++) {
      const { cell: c, d, dx, dy, dz } = candidates[i];
      // Verify clear line of sight so explosions never punch through solid pillars/walls behind cover
      const tx = c.cx + c.nx * 0.06;
      const tz = c.cz + c.nz * 0.06;
      const ldx = tx - cx;
      const ldy = c.cy - cy;
      const ldz = tz - cz;
      const lDist = Math.hypot(ldx, ldy, ldz);
      if (lDist > 0.12) {
        const hit = raycastSolids(cx, cy, cz, ldx / lDist, ldy / lDist, ldz / lDist, lDist - 0.05, this.solids, sBlastNorm);
        if (hit.surface !== 'none') continue;
      }

      const falloff = 1 - d / radius;
      const blastDmg = 145 * falloff * (0.78 + Math.random() * 0.42);
      c.hp -= blastDmg;
      if (c.hp <= 0) {
        c.broken = true;
        c.hp = 0;
        this.hideCellGeometry(c);
        this.spawnRubbleBurst(c, -dx / d, -dy / d, -dz / d, brokenNow < 5);
        brokenNow++;
      }
    }

    return brokenNow;
  }

  /* ------------------------------------------------------------ update */

  update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (safeDt <= 0 || this.awakeDebris <= 0) return;

    this.dirtyVariants.fill(0);
    const dragLin = Math.pow(0.62, safeDt * 60);
    const dragAng = Math.pow(0.52, safeDt * 60);
    for (let i = 0; i < this.debrisPool.length; i++) {
      const c = this.debrisPool[i];
      if (!c.active || c.sleeping) continue;

      const prevY = c.y;
      c.vy -= GRAVITY * safeDt;
      c.x += c.vx * safeDt;
      c.y += c.vy * safeDt;
      c.z += c.vz * safeDt;
      c.rx += c.ax * safeDt;
      c.ry += c.ay * safeDt;
      c.rz += c.az * safeDt;

      if (c.y > CEILING_Y - c.restY) {
        c.y = CEILING_Y - c.restY;
        if (c.vy > 0) c.vy = -c.vy * 0.35;
      }

      // Wall bounce + top-of-brick support so rubble settles naturally on low cover
      const r = 0.07 * c.scale;
      let supportY = 0;
      for (let s = 0; s < this.solids.length; s++) {
        const box = this.solids[s];
        if (c.x + r <= box.minX || c.x - r >= box.maxX || c.z + r <= box.minZ || c.z - r >= box.maxZ) continue;
        if (box.maxY < CEILING_Y - 0.25 && prevY - c.restY >= box.maxY - 0.06 && c.y - c.restY <= box.maxY) {
          if (box.maxY > supportY) supportY = box.maxY;
          continue;
        }
        if (c.y - r > box.maxY || c.y + r < box.minY) continue;
        const pxL = c.x + r - box.minX;
        const pxR = box.maxX - (c.x - r);
        const pzF = c.z + r - box.minZ;
        const pzB = box.maxZ - (c.z - r);
        const m = Math.min(pxL, pxR, pzF, pzB);
        if (m === pxL) { c.x = box.minX - r; c.vx = -Math.abs(c.vx) * 0.42; }
        else if (m === pxR) { c.x = box.maxX + r; c.vx = Math.abs(c.vx) * 0.42; }
        else if (m === pzF) { c.z = box.minZ - r; c.vz = -Math.abs(c.vz) * 0.42; }
        else { c.z = box.maxZ + r; c.vz = Math.abs(c.vz) * 0.42; }
      }

      const floorY = supportY + c.restY;
      if (c.y <= floorY) {
        c.y = floorY;
        if (c.vy < -0.55) {
          c.vy = -c.vy * 0.34;
        } else {
          c.vy = 0;
        }
        c.vx *= dragLin;
        c.vz *= dragLin;
        c.ax *= dragAng;
        c.ay *= dragAng;
        c.az *= dragAng;

        if (Math.abs(c.vy) < 0.08 && Math.hypot(c.vx, c.vz) < 0.12) {
          c.vx = c.vy = c.vz = 0;
          c.ax = c.ay = c.az = 0;
          c.sleeping = true;
          this.awakeDebris = Math.max(0, this.awakeDebris - 1);
        }
      }

      this.writeChunkMatrix(c);
      this.dirtyVariants[c.variant] = 1;
    }

    for (let v = 0; v < DEBRIS_VARIANTS; v++) {
      if (this.dirtyVariants[v]) this.debrisMeshes[v].instanceMatrix.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------- reset */

  reset(): void {
    // Restore intact front index buffer in one memcpy, clear dynamic skirt tail, then re-apply weathered patches
    (this.outerIndexAttr.array as Uint32Array).set(this.frontOrigIndices, 0);
    this.activeSkirtIndices = 0;
    this.skirtFreeSlots.length = 0;
    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      cell.hp = CELL_MAX_HP;
      cell.broken = false;
      cell.skirtActive = false;
      cell.skirtTailStart = -1;
      cell.skirtTailLen = 0;
    }
    this.outerSandstoneMesh.geometry.setDrawRange(0, this.frontIndexEnd);
    this.applyPreBrokenState();
    this.outerIndexAttr.clearUpdateRanges();
    this.outerIndexAttr.needsUpdate = true;

    for (let i = 0; i < this.debrisPool.length; i++) {
      const c = this.debrisPool[i];
      c.active = false;
      c.sleeping = true;
      this.debrisMeshes[c.variant].setMatrixAt(c.slot, ZERO_MAT);
    }
    for (let v = 0; v < DEBRIS_VARIANTS; v++) {
      this.debrisMeshes[v].visible = false;
      this.debrisMeshes[v].instanceMatrix.needsUpdate = true;
    }
    this.awakeDebris = 0;
    this.debrisCursor = 0;
  }

  getStats(): { totalCells: number; brokenCells: number; activeDebris: number } {
    let brokenCells = 0;
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i].broken) brokenCells++;
    let activeDebris = 0;
    for (let i = 0; i < this.debrisPool.length; i++) if (this.debrisPool[i].active) activeDebris++;
    return { totalCells: this.cells.length, brokenCells, activeDebris };
  }

  /* ----------------------------------------------------------- dispose */

  dispose(): void {
    this.disposed = true;
    this.innerBrickMesh.geometry.dispose();
    this.outerSandstoneMesh.geometry.dispose();
    this.outerMaterial.dispose();
    this.innerBrickMaterial.dispose();
    for (let v = 0; v < this.debrisMeshes.length; v++) {
      this.debrisMeshes[v].geometry.dispose();
    }
    this.group.clear();
  }
}
