/**
 * Interactive 3D WebGL Weapon Showcase Turntable for the Armory screen.
 *
 * Renders authored `LOD0` PBR models (AK-47 & M4A1) via `loadWeaponViewModel()`
 * with live 7-skin Zone recoloring, Red-Dot Optic toggle, and M4A1 Suppressor
 * preview — and cleanly falls back to live-skinned 3D procedural geometry for
 * MP5 / Deagle / AWP until authored GLBs ship.
 *
 * Strictly disposes ONLY its local WebGLRenderer, studio PMREM, and showcase rig
 * on unmount, keeping shared weapon asset caches hot for instant match entry.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from '../../game/three';
import type { SkinId, WeaponId } from '../../game/types';
import { getBotWeapon } from '../../game/renderer/bot-weapons';
import { buildArenaEnvMap } from '../../game/renderer/env-map';
import { SKINS } from '../../game/renderer/skins';
import {
  hasAuthoredWeapon,
  loadWeaponViewModel,
  type WeaponViewModelRig,
} from '../../game/renderer/weapon-models';

const SHOWCASE_BOUNDS = new THREE.Box3(
  new THREE.Vector3(-0.08, -0.14, -0.44),
  new THREE.Vector3(0.08, 0.14, 0.44),
);

export function WeaponStage3D({
  weaponId,
  skinId,
  opticVisible,
  silenced,
  paused = false,
}: {
  weaponId: WeaponId;
  skinId: SkinId;
  opticVisible: boolean;
  silenced: boolean;
  paused?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [webglError, setWebglError] = useState(false);

  const propsRef = useRef({ skinId, opticVisible, silenced });
  propsRef.current = { skinId, opticVisible, silenced };

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const resumeLoopRef = useRef<(() => void) | null>(null);

  const stageRef = useRef<{
    holder: THREE.Group;
    authoredRig: WeaponViewModelRig | null;
    procMesh: THREE.Mesh | null;
    procMat: THREE.MeshStandardMaterial | null;
    yaw: number;
    pitch: number;
    dist: number;
    targetYaw: number;
    targetPitch: number;
    targetDist: number;
    dragging: boolean;
    lastDragAt: number;
    userOrbited: boolean;
    idleClock: number;
    loadSeq: number;
  } | null>(null);

  // Mount single WebGLRenderer + studio turntable scene
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      setLoading(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const envMap = buildArenaEnvMap(renderer, 'studio');
    scene.environment = envMap;
    scene.environmentIntensity = 1.05;

    const camera = new THREE.PerspectiveCamera(36, 1, 0.04, 25);

    const hemi = new THREE.HemisphereLight(0xdce9fa, 0x261f18, 0.95);
    const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
    key.position.set(2.4, 3.2, 2.8);
    const rim = new THREE.DirectionalLight(0xffa74a, 1.5);
    rim.position.set(-2.6, 1.8, -2.4);
    const cool = new THREE.DirectionalLight(0x88b8f0, 0.95);
    cool.position.set(-1.5, 2.5, 2.2);
    scene.add(hemi, key, rim, cool);

    // Sleek dark obsidian showcase plinth beneath the weapon (low env reflectance so it never washes out)
    const discGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.022, 56);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x090c12,
      roughness: 0.94,
      metalness: 0.05,
      envMapIntensity: 0.18,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = -0.255;
    scene.add(disc);

    const ringGeo = new THREE.RingGeometry(0.45, 0.464, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf5a623,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.242;
    scene.add(ring);

    const holder = new THREE.Group();
    scene.add(holder);

    const HERO_YAW = 0.34;
    const HERO_PITCH = 0.08;
    const HERO_DIST = 1.08;

    const st = {
      holder,
      authoredRig: null as WeaponViewModelRig | null,
      procMesh: null as THREE.Mesh | null,
      procMat: null as THREE.MeshStandardMaterial | null,
      yaw: HERO_YAW,
      pitch: HERO_PITCH,
      dist: HERO_DIST,
      targetYaw: HERO_YAW,
      targetPitch: HERO_PITCH,
      targetDist: HERO_DIST,
      dragging: false,
      lastDragAt: 0,
      userOrbited: false,
      idleClock: 0,
      loadSeq: 0,
    };
    stageRef.current = st;

    const resize = (): void => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // Multi-touch pointer orbit + 2-finger pinch-to-zoom + mouse wheel zoom
    const dom = renderer.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let lastPinchDist = 0;

    const pinchDistance = (): number => {
      const pts = Array.from(pointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const onDown = (e: PointerEvent): void => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      st.dragging = true;
      st.userOrbited = true;
      st.lastDragAt = performance.now();
      if (pointers.size === 2) lastPinchDist = pinchDistance();
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const onMove = (e: PointerEvent): void => {
      const prevPt = pointers.get(e.pointerId);
      if (!prevPt) return;
      const dx = e.clientX - prevPt.x;
      const dy = e.clientY - prevPt.y;
      prevPt.x = e.clientX;
      prevPt.y = e.clientY;
      st.lastDragAt = performance.now();

      if (pointers.size >= 2) {
        const d = pinchDistance();
        if (lastPinchDist > 0 && d > 0) {
          st.targetDist = Math.max(0.56, Math.min(1.42, st.targetDist - (d - lastPinchDist) * 0.0035));
        }
        lastPinchDist = d;
        return;
      }

      st.targetYaw -= dx * 0.0085;
      st.targetPitch = Math.max(-0.55, Math.min(0.65, st.targetPitch + dy * 0.0065));
    };
    const onUp = (e: PointerEvent): void => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size < 2) lastPinchDist = 0;
      st.dragging = pointers.size > 0;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      st.targetDist = Math.max(0.56, Math.min(1.42, st.targetDist + e.deltaY * 0.00075));
    };

    let contextLost = false;
    const onContextLost = (e: Event): void => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = (): void => {
      contextLost = false;
      ensureRunning();
    };

    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('pointercancel', onUp);
    dom.addEventListener('lostpointercapture', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('webglcontextlost', onContextLost);
    dom.addEventListener('webglcontextrestored', onContextRestored);

    let raf = 0;
    let prev = performance.now();
    let disposed = false;

    const tick = (now: number): void => {
      raf = 0;
      if (disposed || contextLost || pausedRef.current || document.hidden) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - prev) / 1000));
      prev = now;

      // CS2 / COD Gunsmith gentle heroic 3/4 showcase sway when idle (never awkwardly flips nose-on!)
      if (!st.dragging && !st.userOrbited) {
        st.idleClock += dt;
        st.targetYaw = HERO_YAW + Math.sin(st.idleClock * 0.45) * 0.24;
      } else if (!st.dragging && now - st.lastDragAt > 4500) {
        st.targetYaw += dt * 0.14;
      }

      const ease = 1 - Math.exp(-10 * dt);
      st.yaw += (st.targetYaw - st.yaw) * ease;
      st.pitch += (st.targetPitch - st.pitch) * ease;
      st.dist += (st.targetDist - st.dist) * ease;

      // Subtle floating levitation on showcase gun
      holder.position.y = Math.sin(now * 0.0016) * 0.01;

      const cp = Math.cos(st.pitch);
      camera.position.set(
        Math.sin(st.yaw) * cp * st.dist,
        Math.sin(st.pitch) * st.dist + 0.03,
        Math.cos(st.yaw) * cp * st.dist,
      );
      camera.lookAt(0, 0.0, 0);
      renderer.render(scene, camera);
    };

    const ensureRunning = (): void => {
      if (disposed || contextLost || pausedRef.current || document.hidden || raf !== 0) return;
      prev = performance.now();
      raf = requestAnimationFrame(tick);
    };

    resumeLoopRef.current = ensureRunning;
    const onVisibility = (): void => {
      if (!document.hidden) ensureRunning();
    };
    document.addEventListener('visibilitychange', onVisibility);
    ensureRunning();

    return () => {
      disposed = true;
      resumeLoopRef.current = null;
      if (raf !== 0) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('pointercancel', onUp);
      dom.removeEventListener('lostpointercapture', onUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('webglcontextlost', onContextLost);
      dom.removeEventListener('webglcontextrestored', onContextRestored);
      st.authoredRig?.dispose();
      st.procMat?.dispose();
      discGeo.dispose();
      discMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      envMap.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      dom.remove();
      stageRef.current = null;
    };
  }, []);

  // Wake rAF cleanly whenever modal unpauses
  useEffect(() => {
    if (!paused) resumeLoopRef.current?.();
  }, [paused]);

  // Load selected weapon model whenever weaponId changes
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;

    let active = true;
    const seq = ++st.loadSeq;
    setLoading(true);

    // Snap camera cleanly back to heroic 3/4 side profile whenever user selects a new weapon
    st.userOrbited = false;
    st.idleClock = 0;
    st.yaw = 0.34;
    st.targetYaw = 0.34;
    st.targetPitch = 0.08;
    st.targetDist = 1.08;

    // Clear previous showcase mesh cleanly
    st.holder.clear();
    st.authoredRig?.dispose();
    st.authoredRig = null;
    st.procMat?.dispose();
    st.procMat = null;
    st.procMesh = null;

    if (hasAuthoredWeapon(weaponId)) {
      void loadWeaponViewModel(weaponId, SHOWCASE_BOUNDS)
        .then((rig) => {
          if (!active || !stageRef.current || stageRef.current.loadSeq !== seq) {
            rig.dispose();
            return;
          }
          // Orient weapon side profile cleanly (+X right) and frame strictly on Body + Magazine
          // so hidden suppressors never shrink or shift M4A1 framing.
          const wrap = new THREE.Group();
          rig.group.rotation.y = Math.PI / 2;
          wrap.add(rig.group);
          wrap.updateMatrixWorld(true);

          const box = new THREE.Box3().setFromObject(rig.body);
          if (rig.magazine) box.union(new THREE.Box3().setFromObject(rig.magazine));
          const center = box.getCenter(new THREE.Vector3());
          const size = box.getSize(new THREE.Vector3());
          const normScale = 0.8 / Math.max(0.2, size.x);
          rig.group.position.sub(center);
          wrap.scale.setScalar(normScale);

          const latest = propsRef.current;
          rig.applySkin(latest.skinId);
          rig.setOpticVisible(latest.opticVisible);
          if (weaponId === 2) rig.setSilenced(latest.silenced);

          st.authoredRig = rig;
          st.holder.add(wrap);
          setLoading(false);
        })
        .catch(() => {
          if (active && stageRef.current?.loadSeq === seq) setLoading(false);
        });
    } else {
      // Crisp 3D procedural preview for MP5 / Deagle / AWP until authored GLBs ship
      const spec = getBotWeapon(weaponId);
      const skin = SKINS[propsRef.current.skinId] ?? SKINS.factory;
      const mat = new THREE.MeshStandardMaterial({
        color: skin.proc.metal,
        roughness: 0.42,
        metalness: 0.65,
      });
      const mesh = new THREE.Mesh(spec.geo, mat);
      const wrap = new THREE.Group();
      mesh.rotation.y = Math.PI / 2;
      wrap.add(mesh);
      wrap.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(wrap);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const targetLen = weaponId === 4 ? 0.46 : weaponId === 3 ? 0.64 : 0.92;
      const s = targetLen / Math.max(0.15, size.x);
      mesh.position.sub(center);
      wrap.scale.setScalar(s);

      st.procMesh = mesh;
      st.procMat = mat;
      st.holder.add(wrap);
      setLoading(false);
    }

    return () => {
      active = false;
    };
  }, [weaponId]);

  // Live update skin, optic, and suppressor on already-mounted 3D gun (0 reload!)
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    if (st.authoredRig) {
      st.authoredRig.applySkin(skinId);
      st.authoredRig.setOpticVisible(opticVisible);
      if (weaponId === 2) st.authoredRig.setSilenced(silenced);
    } else if (st.procMat) {
      const skin = SKINS[skinId] ?? SKINS.factory;
      st.procMat.color.setHex(skin.proc.metal);
      st.procMat.needsUpdate = true;
    }
  }, [skinId, opticVisible, silenced, weaponId]);

  return (
    <div className="relative h-full w-full select-none">
      <div
        ref={hostRef}
        data-testid="weapon-stage-3d"
        className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
      />
      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(9,12,17,0.88)] px-4 py-3 text-center text-[12px] text-[var(--orunk-muted)]">
            3D preview unavailable — enable WebGL hardware acceleration to inspect weapons.
          </div>
        </div>
      )}
      {loading && !webglError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-[5px] border border-[var(--orunk-border)] bg-[rgba(9,12,17,0.82)] px-4 py-2 font-heading text-[12px] uppercase tracking-[0.16em] text-[var(--orunk-muted)]">
            Loading 3D Model...
          </div>
        </div>
      )}
    </div>
  );
}
