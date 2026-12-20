/**
 * Interactive 3D WebGL Operator Pedestal for the PUBG-style `OPERATOR` Wardrobe.
 *
 * Mounts our real modular 8-part Counter-Terrorist (`ModularOperatorRig`) on a
 * single shared 19-bone skeleton and toggles all 7 outfit slots + sub-groups
 * (`Headset`, `Microphone`, `Slot_KneePads`, `Slot_Holster`, `Slot_Belt`) live.
 *
 * Strictly disposes ONLY its local WebGLRenderer, studio PMREM, and rig instance
 * on unmount, keeping cached character GLBs hot for instant match spawn!
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from '../../game/three';
import {
  DEFAULT_CT_LOADOUT,
  OUTFIT_SLOTS,
  type OutfitSlotId,
} from '../../game/renderer/character-catalog';
import {
  preloadLoadoutAssets,
  type LoadedLoadoutBundle,
} from '../../game/renderer/character-assets';
import { ModularOperatorRig } from '../../game/renderer/character-assembler';
import { buildArenaEnvMap } from '../../game/renderer/env-map';

interface ShowcaseBoneRest {
  readonly bone: THREE.Bone;
  readonly bindWorldQ: THREE.Quaternion;
}

interface IdlePoseBones {
  root: THREE.Object3D;
  spine: ShowcaseBoneRest | null;
  chest: ShowcaseBoneRest | null;
  head: ShowcaseBoneRest | null;
  armL: ShowcaseBoneRest | null;
  foreL: ShowcaseBoneRest | null;
  armR: ShowcaseBoneRest | null;
  foreR: ShowcaseBoneRest | null;
}

const eTmp = new THREE.Euler(0, 0, 0, 'YXZ');
const qDelta = new THREE.Quaternion();
const qParentCur = new THREE.Quaternion();
const qOutW = new THREE.Quaternion();

function captureIdlePoseBones(rig: ModularOperatorRig): IdlePoseBones {
  rig.root.updateMatrixWorld(true);
  const byName = new Map<string, THREE.Bone>();
  for (const b of rig.skeleton.bones) byName.set(b.name, b);

  const pick = (names: readonly string[]): ShowcaseBoneRest | null => {
    for (const n of names) {
      const bone = byName.get(n);
      if (bone) {
        const bindWorldQ = new THREE.Quaternion();
        bone.getWorldQuaternion(bindWorldQ);
        return { bone, bindWorldQ };
      }
    }
    return null;
  };

  return {
    root: rig.root,
    spine: pick(['Spine', 'mixamorigSpine']),
    chest: pick(['Spine1', 'Chest', 'Spine2', 'mixamorigSpine1', 'mixamorigSpine2']),
    head: pick(['Head', 'mixamorigHead']),
    armL: pick(['LeftArm', 'mixamorigLeftArm', 'UpperArm_L']),
    foreL: pick(['LeftForeArm', 'mixamorigLeftForeArm', 'ForeArm_L']),
    armR: pick(['RightArm', 'mixamorigRightArm', 'UpperArm_R']),
    foreR: pick(['RightForeArm', 'mixamorigRightForeArm', 'ForeArm_R']),
  };
}

/**
 * Apply a world-space delta rotation on top of a bone's bind pose using its REAL
 * live parent world quaternion (automatically handles intermediate Neck / Clavicle bones!).
 */
function applyWorldDelta(
  rest: ShowcaseBoneRest,
  rx: number,
  ry: number,
  rz: number,
): void {
  const parent = rest.bone.parent;
  if (!parent) return;
  parent.updateWorldMatrix(true, false);
  parent.getWorldQuaternion(qParentCur);
  eTmp.set(rx, ry, rz, 'YXZ');
  qDelta.setFromEuler(eTmp);
  qOutW.copy(qDelta).multiply(rest.bindWorldQ);
  rest.bone.quaternion.copy(qParentCur).invert().multiply(qOutW);
  rest.bone.updateMatrixWorld(true);
}

/** Drive a relaxed AAA PUBG/CS2 lobby standing idle + natural breathing on the showcase rig. */
function updateOperatorIdlePose(pose: IdlePoseBones, tSec: number): void {
  const breath = Math.sin(tSec * 1.45);
  const sway = Math.sin(tSec * 0.52);

  if (pose.spine) {
    applyWorldDelta(pose.spine, breath * 0.012, 0.03, 0);
  }
  if (pose.chest) {
    applyWorldDelta(pose.chest, breath * 0.016, 0.05, 0);
  }
  if (pose.head) {
    applyWorldDelta(pose.head, -0.015 + breath * 0.008, -0.05 + sway * 0.045, sway * 0.012);
  }

  // Character faces -Z: LeftArm is on -X (rotate +Z to lower beside torso),
  // RightArm is on +X (rotate -Z to lower beside torso); +X curls elbows gently forward (-Z).
  if (pose.armL) {
    applyWorldDelta(pose.armL, 0.04 + breath * 0.01, -0.05, 0.36 + breath * 0.012);
    if (pose.foreL) {
      applyWorldDelta(pose.foreL, 0.22, -0.06, 0.38);
    }
  }
  if (pose.armR) {
    applyWorldDelta(pose.armR, 0.04 + breath * 0.01, 0.05, -0.36 - breath * 0.012);
    if (pose.foreR) {
      applyWorldDelta(pose.foreR, 0.22, 0.06, -0.38);
    }
  }
}

export function OperatorStage3D({
  enabledSlots,
  subToggles,
  focusMode,
  paused = false,
}: {
  enabledSlots: Readonly<Record<OutfitSlotId, boolean>>;
  subToggles: Readonly<Record<string, boolean>>;
  focusMode: 'full' | 'head';
  paused?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [webglError, setWebglError] = useState(false);

  const propsRef = useRef({ enabledSlots, subToggles });
  propsRef.current = { enabledSlots, subToggles };

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const resumeLoopRef = useRef<(() => void) | null>(null);

  const stageRef = useRef<{
    rig: ModularOperatorRig | null;
    poseBones: IdlePoseBones | null;
    bundle: LoadedLoadoutBundle | null;
    targetDist: number;
    targetLookY: number;
  } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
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
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const envMap = buildArenaEnvMap(renderer, 'studio');
    scene.environment = envMap;
    scene.environmentIntensity = 0.98;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 40);

    const hemi = new THREE.HemisphereLight(0xdce8fa, 0x2a231c, 0.92);
    const key = new THREE.DirectionalLight(0xfff1dc, 2.35);
    key.position.set(2.4, 3.8, -3.2);
    const rimWarm = new THREE.DirectionalLight(0xffa94d, 1.55);
    rimWarm.position.set(-2.6, 2.6, 2.8);
    const fillCool = new THREE.DirectionalLight(0x98c2f4, 0.95);
    fillCool.position.set(-2.4, 2.2, -2.0);
    scene.add(hemi, key, rimWarm, fillCool);

    // Sleek dark obsidian showcase pedestal (low env reflectance so it never washes out)
    const pedGeo = new THREE.CylinderGeometry(0.68, 0.74, 0.065, 56);
    const pedMat = new THREE.MeshStandardMaterial({
      color: 0x090c12,
      roughness: 0.94,
      metalness: 0.05,
      envMapIntensity: 0.18,
    });
    const ped = new THREE.Mesh(pedGeo, pedMat);
    ped.position.y = -0.0325;
    scene.add(ped);

    const ringGeo = new THREE.RingGeometry(0.662, 0.682, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf5a623,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.002;
    scene.add(ring);

    const st = {
      rig: null as ModularOperatorRig | null,
      poseBones: null as IdlePoseBones | null,
      bundle: null as LoadedLoadoutBundle | null,
      targetDist: 3.22,
      targetLookY: 0.9,
    };
    stageRef.current = st;

    // Operator faces -Z -> initial orbit angle PI + 0.24 places camera facing heroic front-3/4
    const HERO_YAW = Math.PI + 0.24;
    let yaw = HERO_YAW;
    let targetYaw = HERO_YAW;
    let pitch = 0.04;
    let targetPitch = pitch;
    let dist = st.targetDist;
    let lookY = st.targetLookY;
    let dragging = false;
    let userOrbited = false;
    let lastDragAt = 0;
    let idleClock = 0;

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
      dragging = true;
      userOrbited = true;
      lastDragAt = performance.now();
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
      lastDragAt = performance.now();

      if (pointers.size >= 2) {
        const d = pinchDistance();
        if (lastPinchDist > 0 && d > 0) {
          st.targetDist = Math.max(0.95, Math.min(4.0, st.targetDist - (d - lastPinchDist) * 0.008));
        }
        lastPinchDist = d;
        return;
      }

      targetYaw -= dx * 0.0085;
      targetPitch = Math.max(-0.22, Math.min(0.42, targetPitch + dy * 0.0055));
    };
    const onUp = (e: PointerEvent): void => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size < 2) lastPinchDist = 0;
      dragging = pointers.size > 0;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      st.targetDist = Math.max(0.95, Math.min(4.0, st.targetDist + e.deltaY * 0.0014));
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

    // Load modular CT assets asynchronously (cached globally for instant match entry too!)
    void preloadLoadoutAssets(DEFAULT_CT_LOADOUT)
      .then((bundle) => {
        if (cancelled) return;
        const rig = ModularOperatorRig.fromPreloaded(bundle, DEFAULT_CT_LOADOUT);
        st.bundle = bundle;
        st.rig = rig;
        scene.add(rig.root);
        st.poseBones = captureIdlePoseBones(rig);
        // Apply LATEST toggle props (never stale mount closure)
        const latest = propsRef.current;
        for (const slot of OUTFIT_SLOTS) {
          if (!latest.enabledSlots[slot]) rig.unequipSlot(slot, false);
        }
        for (const [k, v] of Object.entries(latest.subToggles)) {
          rig.setSubGroupVisible(k, v);
        }
        rig.syncCouplings();
        updateOperatorIdlePose(st.poseBones, 0);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    let raf = 0;
    let prev = performance.now();
    const tick = (now: number): void => {
      raf = 0;
      if (cancelled || contextLost || pausedRef.current || document.hidden) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - prev) / 1000));
      prev = now;

      if (st.poseBones) {
        updateOperatorIdlePose(st.poseBones, now * 0.001);
      }

      if (!dragging && !userOrbited) {
        idleClock += dt;
        targetYaw = HERO_YAW + Math.sin(idleClock * 0.34) * 0.16;
      } else if (!dragging && now - lastDragAt > 5000) {
        targetYaw += dt * 0.12;
      }

      const ease = 1 - Math.exp(-9 * dt);
      yaw += (targetYaw - yaw) * ease;
      pitch += (targetPitch - pitch) * ease;
      dist += (st.targetDist - dist) * ease;
      lookY += (st.targetLookY - lookY) * ease;

      const cp = Math.cos(pitch);
      camera.position.set(
        Math.sin(yaw) * cp * dist,
        lookY + Math.sin(pitch) * dist + 0.08,
        Math.cos(yaw) * cp * dist,
      );
      camera.lookAt(0, lookY, 0);
      renderer.render(scene, camera);
    };

    const ensureRunning = (): void => {
      if (cancelled || contextLost || pausedRef.current || document.hidden || raf !== 0) return;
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
      cancelled = true;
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
      st.rig?.dispose();
      pedGeo.dispose();
      pedMat.dispose();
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

  // Sync camera framing preset smoothly (`full` vs `head` close-up)
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    if (focusMode === 'head') {
      st.targetDist = 1.12;
      st.targetLookY = 1.54;
    } else {
      st.targetDist = 3.22;
      st.targetLookY = 0.9;
    }
  }, [focusMode]);

  // Sync 7 PUBG outfit slots + sub-group toggles live on the 3D operator!
  useEffect(() => {
    const st = stageRef.current;
    if (!st?.rig || !st.bundle) return;

    for (const slot of OUTFIT_SLOTS) {
      const wantOn = enabledSlots[slot];
      const currentlyOn = st.rig.getEquippedItemId(slot) !== null;
      if (wantOn && !currentlyOn) {
        const itemId = DEFAULT_CT_LOADOUT.slots[slot];
        const tpl = itemId ? st.bundle.slots.get(itemId) : undefined;
        if (tpl) st.rig.attachTemplate(tpl);
      } else if (!wantOn && currentlyOn) {
        st.rig.unequipSlot(slot, false);
      }
    }
    for (const [k, v] of Object.entries(subToggles)) {
      st.rig.setSubGroupVisible(k, v);
    }
    st.rig.syncCouplings();
  }, [enabledSlots, subToggles]);

  return (
    <div className="relative h-full w-full select-none">
      <div
        ref={hostRef}
        data-testid="operator-stage-3d"
        className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
      />
      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div className="rounded-[6px] border border-[var(--orunk-border)] bg-[rgba(9,12,17,0.88)] px-4 py-3 text-center text-[12px] text-[var(--orunk-muted)]">
            3D preview unavailable — enable WebGL hardware acceleration to inspect the operator.
          </div>
        </div>
      )}
      {loading && !webglError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-[5px] border border-[var(--orunk-border)] bg-[rgba(9,12,17,0.82)] px-4 py-2 font-heading text-[12px] uppercase tracking-[0.16em] text-[var(--orunk-muted)]">
            Loading 3D Operator...
          </div>
        </div>
      )}
    </div>
  );
}
