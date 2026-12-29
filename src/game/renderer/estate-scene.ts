/**
 * The outdoor map as you see it: the estate, its garden, pool, sea and sky.
 *
 * Each stage of the map is one mesh of plain walls and floors, one for each pane
 * of glass, and the models `scenery.ts` puts on top. Look comes from
 * `surfaces.ts`; soft light from `light-volume.ts`. One big light throws the hard shadows,
 * redrawn only when something changes.
 *
 * That one light is the sun until the bomb goes off, and then the fireball. It
 * is a spotlight either way (the sun is just very far off), because swapping
 * light types mid-match would make every material recompile.
 */
import { WEAPON_ORDER } from '../weapons/weapon-specs';
import * as THREE from '../three';
import { ACTIVE_MAP, getMapDef, MAP_META, PICKUPS, SOLIDS } from '../map/active-map';
import { isSunk, setSunk, type MapDef } from '../map/map-def';
import { LIFT, WATER_WALLS } from '../map/map-long-second';
import { BLAST, buildBombVisuals } from './bomb-visuals';
import { blocksGeometry, blocksSteps, boxAlbedo, groundKind, splitGround } from './estate-blocks';
import { buildSky, FIRE_COLOR, MOON_COLOR, skyRadiance, SUN_COLOR, SUN_DIR } from './estate-sky';
import { stringLights } from './night';
import { buildGrass } from './grass';
import { lightJobs } from './light-jobs';
import { makeVolume, type LightVolume } from './light-volume';
import { offThread } from './off-thread';
import type { PerfProfile } from './perf-config';
import { PickupSystem } from './pickup-system';
import { MOVING } from './reactive-visuals';
import type { StaticScene } from './scene-builder';
import { Scenery } from './scenery';
import { buildSurfaces } from './surfaces';
import type { TextureSet } from './textures';
import type { AABB } from '../types';
import { buildWater } from './water';

export const SKY_COLOR = 0xbfd9ec;
export const SKY_FOG = 0xd9c6ae;

/** The sun is a spotlight this far off: near enough to parallel. */
const SUN_AWAY = 320;

/** Sun and fire strength at a surface that faces them. */
const SUN_LIGHT = 3.7;
const MOON_LIGHT = 0.85;
const FIRE_LIGHT = 74;
const POOL = new THREE.Vector4(-8, 8, 4, 14);

export function buildEstateScene(
  scene: THREE.Scene,
  textures: TextureSet,
  renderer: THREE.WebGLRenderer,
  profile: PerfProfile,
  night = false,
): StaticScene {
  const group = new THREE.Group();
  group.name = 'arena';
  const b = MAP_META.bounds;
  const sums = offThread(lightJobs);
  // The pictures get a thread of their own, or they would queue behind the light.
  const pictures = offThread(lightJobs);
  const surfaces = buildSurfaces(pictures.jobs, profile, renderer.capabilities.getMaxAnisotropy(), POOL, BLAST);
  void surfaces.done.then(pictures.stop);
  const { uniforms } = surfaces;
  const water = buildWater(surfaces);
  const grass = buildGrass(profile, surfaces, groundKind);
  const sky = buildSky(renderer, surfaces.noise, uniforms.uTime, night);
  group.add(grass.group, sky.mesh);
  uniforms.uNight.value = night ? 1 : 0;
  const bulbs = night ? stringLights() : null;
  if (bulbs) group.add(bulbs);

  /* ------------------------------------------------------------ blocks */
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xcfe6ea, transparent: true, opacity: 0.16, roughness: 0.04, depthWrite: false, side: THREE.DoubleSide });
  const curtain = new THREE.MeshPhysicalMaterial({ color: 0x3fb4c0, transparent: true, opacity: 0.5, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide });
  const panes = new Map<THREE.Group, { pane: AABB; mesh: THREE.Mesh }[]>();
  const scenery = new Scenery(renderer, surfaces.material, profile, () => {
    key.shadow.needsUpdate = true;
  });
  group.add(scenery.group);
  /** Plain boxes, stage by stage, where models belong but have not come yet: what stops you can always be seen. */
  const standIns: (THREE.Mesh | undefined)[] = [];
  const buildStage = function* (n: number, def: MapDef): Generator<undefined, THREE.Group> {
    const g = new THREE.Group();
    const models = scenery.plan(n, def);
    yield;
    const drawn = def.solids.filter((s) => !s.unseen && !models.has(s) && !MOVING.test(s.name ?? ''));
    const opaque = drawn.filter((s) => s.mat !== 'glass').flatMap((s) => (s.name === 'ground' ? splitGround(s) : [s]));
    const blocks = new THREE.Mesh(yield* blocksSteps(opaque, def.solids), surfaces.material);
    blocks.castShadow = true;
    blocks.receiveShadow = true;
    g.add(blocks);
    yield;
    const bare = [...models].filter((s) => !s.unseen);
    if (bare.length > 0) {
      const boxes = new THREE.Mesh(yield* blocksSteps(bare, def.solids), surfaces.material);
      boxes.castShadow = boxes.receiveShadow = true;
      standIns[n] = boxes;
      g.add(boxes);
      yield;
    }
    const glass = drawn.filter((s) => s.mat === 'glass');
    const list: { pane: AABB; mesh: THREE.Mesh }[] = [];
    for (const pane of glass) {
      // Drawn where it belongs even if it is already broken and pushed away.
      const gone = isSunk(pane);
      if (gone) setSunk(pane, false);
      const mesh = new THREE.Mesh(blocksGeometry([pane], def.solids, true), glassMat);
      if (gone) setSunk(pane, true);
      mesh.renderOrder = 4;
      g.add(mesh);
      list.push({ pane, mesh });
    }
    panes.set(g, list);
    if (def.wet.some((w) => w.deep)) {
      // The tunnels stand full to the ceiling: you see the edge of the water from the dry side.
      for (const [x0, x1, z0, z1] of WATER_WALLS) {
        const wide = Math.max(x1 - x0, z1 - z0);
        const sheet = new THREE.Mesh(new THREE.PlaneGeometry(wide, 2.3), curtain);
        sheet.position.set((x0 + x1) / 2, 1.15, (z0 + z1) / 2);
        if (x0 === x1) sheet.rotation.y = Math.PI / 2;
        sheet.renderOrder = 3;
        g.add(sheet);
      }
    }
    for (const w of def.wet) {
      // A full tunnel has its water line at the ceiling, where nobody can see it.
      if (w.deep && w.maxX - w.minX < 6) continue;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w.maxX - w.minX, w.maxZ - w.minZ).rotateX(-Math.PI / 2), water.pool);
      mesh.position.set((w.minX + w.maxX) / 2, w.maxY, (w.minZ + w.maxZ) / 2);
      mesh.renderOrder = 3;
      g.add(mesh);
    }
    g.visible = false;
    group.add(g);
    return g;
  };
  const stages: THREE.Group[] = [];
  let building: { n: number; steps: Generator<undefined, THREE.Group> } | null = null;
  /** Do one slice of a stage; true once it stands. */
  const stepStage = (n: number): boolean => {
    if (stages[n]) return true;
    if (building?.n !== n) building = { n, steps: buildStage(n, getMapDef(ACTIVE_MAP.id, n)) };
    const r = building.steps.next();
    if (!r.done) return false;
    stages[n] = r.value;
    building = null;
    return true;
  };
  const showStage = (n: number): void => {
    while (!stepStage(n));
    if (shown) shown.visible = false;
    shown = stages[n];
    shown.visible = true;
    shownStage = n;
    scenery.show(n);
  };
  let shown: THREE.Group | null = null;
  let shownStage = 0;
  showStage(ACTIVE_MAP.stage);

  /* -------------------------------------------------- base floor and sea */
  const baseBox = { minX: b.minX, maxX: b.maxX, minY: -0.2, maxY: 0, minZ: b.minZ, maxZ: b.maxZ, kind: 'stone' as const, name: 'beach' };
  const base = new THREE.Mesh(blocksGeometry([baseBox], [baseBox]), surfaces.material);
  base.receiveShadow = true;
  group.add(base);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), water.sea);
  sea.position.y = -0.12;
  group.add(sea);

  /* ------------------------------------------------------------- light */
  const mid = (b.minZ + b.maxZ) / 2;
  const key = new THREE.SpotLight();
  group.add(key, key.target);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = profile.lite ? THREE.BasicShadowMap : THREE.PCFShadowMap;
  key.castShadow = true;
  key.shadow.mapSize.setScalar(profile.id === 'turbo' ? 1024 : profile.id === 'balanced' ? 2048 : 4096);
  key.shadow.autoUpdate = false;
  // Hidden scenery still throws shadows, so it is shown to the sun whenever those are drawn again.
  let shadowsDue = false;
  Object.defineProperty(key.shadow, 'needsUpdate', {
    get: () => shadowsDue,
    set: (due: boolean) => {
      shadowsDue = due;
      if (due) scenery.forShadows();
    },
  });

  /** Soft light for the party and for the ruin, worked out away from the game. */
  const volumes: (LightVolume | undefined)[] = [];
  let disposed = false;
  let mood = 0;
  const useVolume = (): void => {
    // Until the right one is done, the other is better than none.
    const now = volumes[mood] ?? volumes[1 - mood];
    if (now) surfaces.setVolume(now);
    for (const v of volumes) if (v) v.probes.visible = v === now;
  };
  const askVolume = async (i: number, cell: number): Promise<void> => {
    const burning = i === 1;
    const v = await makeVolume(
      sums.jobs,
      getMapDef(ACTIVE_MAP.id, i).solids,
      boxAlbedo,
      {
        sky: (x, y, z, out) => skyRadiance(burning, x, y, z, out, night),
        from: burning ? new THREE.Vector3(BLAST.x, LIFT + 15.5, BLAST.z) : SUN_DIR,
        near: burning,
        color: (burning ? FIRE_COLOR : night ? MOON_COLOR : SUN_COLOR).clone().multiplyScalar(burning ? FIRE_LIGHT : night ? MOON_LIGHT : SUN_LIGHT).toArray() as [number, number, number],
      },
      { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ, maxY: 13.6 },
      cell,
    );
    if (disposed) {
      v.dispose();
      return;
    }
    const old = volumes[i];
    volumes[i] = v;
    group.add(v.probes);
    useVolume();
    if (!old) return;
    group.remove(old.probes);
    old.dispose();
  };
  /** A rough version first: an eighth of the work, and good enough to start in. */
  const rough: (Promise<void> | undefined)[] = [];
  const askRough = (i: number): Promise<void> => (rough[i] ??= askVolume(i, 1));
  void askRough(ACTIVE_MAP.stage > 0 ? 1 : 0).catch(() => undefined);

  /** Point the one big light, daylight or firelight, and redraw its shadows. */
  const setMood = (burning: boolean): void => {
    const cam = key.shadow.camera;
    if (burning) {
      key.position.set(BLAST.x, LIFT + 15.5, BLAST.z);
      key.target.position.set(BLAST.x, 0, BLAST.z);
      key.angle = 1.36;
      key.penumbra = 0.12;
      key.decay = 1;
      key.intensity = FIRE_LIGHT;
      key.color.copy(FIRE_COLOR);
      cam.near = 2;
      cam.far = 130;
      key.shadow.bias = -0.0012;
      key.shadow.normalBias = 0.05;
    } else {
      key.position.copy(SUN_DIR).multiplyScalar(SUN_AWAY);
      key.position.z += mid;
      key.target.position.set(0, 0, mid);
      key.angle = 0.255;
      key.penumbra = 0;
      key.decay = 0;
      key.intensity = night ? MOON_LIGHT : SUN_LIGHT;
      key.color.copy(night ? MOON_COLOR : SUN_COLOR);
      cam.near = SUN_AWAY - 130;
      cam.far = SUN_AWAY + 130;
      key.shadow.bias = -0.0003;
      key.shadow.normalBias = 0.04;
    }
    cam.updateProjectionMatrix();
    key.shadow.needsUpdate = true;
    const i = burning ? 1 : 0;
    mood = i;
    useVolume();
    uniforms.uBurn.value = i;
    uniforms.uWater.value = ACTIVE_MAP.wet.length > 0 ? ACTIVE_MAP.wet[0].maxY : 0;
    uniforms.uSkyLevel.value = burning ? 0.5 : 1.5;
    // Dark, never black: the light that reaches everywhere.
    if (night) uniforms.uFill.value.set(...(burning ? ([0.1, 0.07, 0.07] as const) : ([0.085, 0.105, 0.16] as const)));
    if (bulbs) bulbs.visible = !burning;
    sky.uniforms.uBurn.value = i;
    water.setMood(burning);
    grass.setMap(ACTIVE_MAP);
    grass.uniforms.uLaid.value = i;
    const haze = scene.fog as THREE.FogExp2;
    const air = night ? (burning ? 0x2e1512 : 0x0a1020) : burning ? 0x6a2f22 : SKY_FOG;
    haze.color.setHex(air);
    haze.density = burning ? 0.0062 : 0.0036;
    (scene.background as THREE.Color).setHex(night || burning ? air : SKY_COLOR);
    scene.environment = sky.environment(burning);
    scene.environmentIntensity = night ? 0.45 : burning ? 0.5 : 0.6;
  };
  setMood(ACTIVE_MAP.stage > 0);

  const bomb = ACTIVE_MAP.lastStage > 0 ? buildBombVisuals(profile, getMapDef(ACTIVE_MAP.id, 0).solids, getMapDef(ACTIVE_MAP.id, 1).solids, getMapDef(ACTIVE_MAP.id, 2).solids, SUN_DIR) : null;
  if (bomb) group.add(bomb.group);

  /** Bring in a stage's models. Its plain boxes go once they are up; if they cannot be had, the boxes stay. */
  const loadModels = async (n: number): Promise<void> => {
    try {
      await scenery.load(n);
      const boxes = standIns[n];
      if (boxes) {
        standIns[n] = undefined;
        boxes.removeFromParent();
        boxes.geometry.dispose();
      }
    } catch (err) {
      console.warn('[scenery] Drawing plain boxes instead of models:', err);
    }
    key.shadow.needsUpdate = true;
  };
  void loadModels(shownStage);

  /** The last of it, once every stage stands: the bomb's car, finer light, and firelight. */
  let rest: Promise<void> | null = null;
  const finishLater = async (): Promise<void> => {
    try {
      const car = await scenery.car();
      if (disposed) car.dispose();
      else bomb?.setCar(car, surfaces.material);
      void scenery.finish();
      const fine = profile.id === 'ultra' || profile.id === 'high';
      await askRough(1);
      if (fine) {
        await askVolume(0, 0.5);
        await askVolume(1, 0.5);
      }
      sums.stop();
    } catch (err) {
      console.warn('[scenery]', err);
    }
  };

  const burst = new THREE.PointLight(0xff9438, 0, 18, 1.7);
  group.add(burst);
  let burstAge = 1;
  let burstDur = 0;
  let burstPeak = 0;

  /* ----------------------------------------------------------- pickups */
  const pickups = new PickupSystem(PICKUPS, SOLIDS, textures.glow);
  group.add(pickups.group);
  pickups.thin = profile.id === 'turbo';
  for (const id of WEAPON_ORDER) pickups.hydrateAuthored(id);

  /** The setting in force. What was built for the first one stays as it was built. */
  let now = profile;
  let prevTime = 0;
  let planeShadowDrawn = false;
  let wind = 0.35;
  let flow = 1;
  let flare = 0;
  let sweep = 0;
  return {
    group,
    ready: async () => {
      const n = shownStage;
      await Promise.all([loadModels(n), surfaces.ready, askRough(n > 0 ? 1 : 0)]);
    },
    begin: () => {
      surfaces.begin();
      scenery.play();
    },
    night: night
      ? (fireworks: boolean, time: number, dt: number) => {
          // Fireworks light the whole garden, changing colour with each burst.
          flare += ((fireworks ? 1 : 0) - flare) * Math.min(1, dt * 5);
          const hue = [[1, 0.35, 0.3], [0.35, 0.75, 1], [1, 0.82, 0.35], [0.55, 1, 0.5]][Math.floor(time * 1.6) % 4];
          const k = flare * (0.75 + 0.25 * Math.sin(time * 14));
          uniforms.uFlare.value.set(hue[0] * k, hue[1] * k, hue[2] * k);
        }
      : undefined,
    staged: bomb
      ? {
          prepare: () => {
            for (let n = 0; n <= ACTIVE_MAP.lastStage; n++) {
              if (stages[n]) continue;
              if (stepStage(n)) void loadModels(n);
              return true;
            }
            if (!rest) rest = finishLater();
            return false;
          },
          setStage: (stage) => {
            const burning = stage > 0;
            showStage(stage);
            void loadModels(stage);
            setMood(burning);
            if (!burning) bomb.reset();
            pickups.relocate(PICKUPS, SOLIDS);
          },
          update: (ev, dt) => {
            bomb.update(ev, dt, ACTIVE_MAP.stage);
            if (bomb.shadowMoving !== planeShadowDrawn || bomb.shadowMoving) key.shadow.needsUpdate = true;
            planeShadowDrawn = bomb.shadowMoving;
            // A light breeze, rising through the siren. The frozen second has no
            // wind at all, except for the lurch of each time slip.
            const siren = ev.phase === 'siren' ? 1 - ev.countdown / 20 : 0;
            const still = ev.phase === 'frozen' && ev.slipT < 0;
            wind = ev.phase === 'party' || ev.phase === 'siren' ? 0.35 + siren * 0.75 : still ? 0 : 1.2;
            flow = still ? 0 : ev.phase === 'party' || ev.phase === 'siren' ? 1 + siren : 1.6;
            if (ACTIVE_MAP.stage > 0) key.intensity = FIRE_LIGHT * bomb.fire;
            // Under the siren the sun drops by a third and a red beam sweeps round.
            else key.intensity = (night ? MOON_LIGHT : SUN_LIGHT) * (1 - 0.34 * Math.min(1, siren * 5));
            sweep = ev.phase === 'siren' && ACTIVE_MAP.stage === 0 ? (sweep + dt * 2.4) % (Math.PI * 2) : 0;
            uniforms.uSweep.value.set(sweep - Math.PI, sweep > 0 ? Math.min(1, siren * 5) : 0);
            uniforms.uEmber.value = 1 + ev.progress * 1.4;
          },
        }
      : undefined,
    walls: {},
    update: (time, dt, frustum, camX, camZ, fwdX, fwdZ, camY) => {
      const step = dt ?? Math.max(0, Math.min(0.05, time - prevTime));
      prevTime = time;
      pickups.update(step);
      if (now.phone) pickups.lookFrom(camX ?? 0, camY ?? 0, camZ ?? 0, now.lite ? 14 : 24);
      if (shown) for (const { pane, mesh } of panes.get(shown) ?? []) mesh.visible = !isSunk(pane);
      scenery.update(camX ?? 0, camY ?? 0, camZ ?? 0, frustum, shadowsDue);
      uniforms.uTime.value += step * flow;
      const w = uniforms.uWind;
      w.value += (wind - w.value) * Math.min(1, step * 6);
      grass.update(camX ?? 0, camZ ?? 0, fwdX ?? 0, fwdZ ?? -1);
      burstAge += step;
      burst.intensity = burstAge < burstDur ? burstPeak * Math.pow(1 - burstAge / burstDur, 2.1) : 0;
    },
    setProfile: (p) => {
      now = p;
      scenery.profile = p;
    },
    triggerBlastLight: (x, y, z, colorHex, peak, duration, distance) => {
      if (peak < burst.intensity * 0.85) return;
      burst.color.setHex(colorHex);
      burst.distance = distance;
      burst.position.set(x, y, z);
      burst.intensity = burstPeak = peak;
      burstDur = Math.max(0.05, duration);
      burstAge = 0;
    },
    getActiveLightCount: () => 1,
    getVisibleBrazierCount: () => 0,
    sampleNearestBrazierLight: (px, _py, pz, out) => {
      // After the bomb, the fireball lights the gun in your hands.
      out.x = BLAST.x;
      out.y = LIFT + 15;
      out.z = BLAST.z;
      out.intensity = ACTIVE_MAP.stage > 0 ? 0.62 / (1 + Math.hypot(px - BLAST.x, pz - BLAST.z) * 0.02) : 0;
    },
    raycastBrazier: () => null,
    destroyBrazier: () => false,
    kickBrazier: () => false,
    raycastPickup: (ox, oy, oz, dx, dy, dz, maxT) => pickups.raycastHit(ox, oy, oz, dx, dy, dz, maxT),
    kickPickup: (index, dx, dy, dz, damage, hx, hy, hz) => pickups.kickAt(index, dx, dy, dz, damage, hx, hy, hz),
    blastPickups: (cx, cy, cz, radius) => pickups.blastNear(cx, cy, cz, radius),
    pickupX: (i) => pickups.x(i),
    pickupY: (i) => pickups.y(i),
    pickupZ: (i) => pickups.z(i),
    // Blocks do not break yet: every hit is a chip off the surface.
    damageWall: (_i, hx, hy, hz) => ({ layer: 'sandstone', broke: false, impactX: hx, impactY: hy, impactZ: hz }),
    blastWalls: () => 0,
    blastBraziers: () => 0,
    getWallStats: () => ({ totalCells: 0, brokenCells: 0, activeDebris: 0 }),
    reset: () => {
      pickups.reset();
      burstAge = burstDur;
    },
    dispose: () => {
      disposed = true;
      pickups.dispose();
      bomb?.dispose();
      for (const v of volumes) v?.dispose();
      sums.stop();
      pictures.stop();
      scenery.dispose();
      surfaces.dispose();
      water.dispose();
      grass.dispose();
      sky.dispose();
      key.dispose();
      glassMat.dispose();
      curtain.dispose();
      burst.dispose();
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      group.clear();
    },
    drawCalls: 6,
  };
}
