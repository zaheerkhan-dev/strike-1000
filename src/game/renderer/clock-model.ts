import * as THREE from '../three';

/** A brass clock face: floats over the Stopwatch, and sits on the pistol in the player's hands. */
export function clockModel(scale: number): [THREE.Group, THREE.Object3D] {
  const g = new THREE.Group();
  const brass = new THREE.MeshStandardMaterial({ color: 0xc99a3f, metalness: 0.85, roughness: 0.32 });
  const face = new THREE.MeshBasicMaterial({ color: 0xbffff0, fog: false });
  const dark = new THREE.MeshBasicMaterial({ color: 0x14211f, fog: false });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.028, 10, 32), brass);
  const dial = new THREE.Mesh(new THREE.CircleGeometry(0.165, 32), face);
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 32).rotateX(Math.PI / 2), brass);
  back.position.z = -0.028;
  g.add(rim, dial, back);
  for (let i = 0; i < 12; i++) {
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.012, i % 3 ? 0.022 : 0.042), dark);
    const a = (i / 12) * Math.PI * 2;
    tick.position.set(Math.sin(a) * 0.138, Math.cos(a) * 0.138, 0.004);
    tick.rotation.z = -a;
    g.add(tick);
  }
  const hand = new THREE.Group();
  const arm = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.13), dark);
  arm.position.set(0, 0.055, 0.006);
  hand.add(arm);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 12), brass);
  crown.position.y = 0.22;
  g.add(hand, crown);
  // Minute marks, an inner gold ring, a small seconds dial and the winding parts.
  for (let i = 0; i < 60; i++) {
    if (i % 5 === 0) continue;
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.004, 0.01), dark);
    const a = (i / 60) * Math.PI * 2;
    mark.position.set(Math.sin(a) * 0.15, Math.cos(a) * 0.15, 0.004);
    mark.rotation.z = -a;
    g.add(mark);
  }
  const inner = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.003, 6, 40), brass);
  inner.position.z = 0.003;
  const small = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0035, 6, 24), dark);
  small.position.set(0, -0.062, 0.004);
  const needle = new THREE.Mesh(new THREE.PlaneGeometry(0.006, 0.03), dark);
  needle.position.set(0.008, -0.052, 0.005);
  needle.rotation.z = -0.7;
  const pin = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), brass);
  pin.position.z = 0.008;
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.008, 8, 20), brass);
  loop.position.y = 0.272;
  g.add(inner, small, needle, pin, loop);
  for (const s of [-1, 1]) {
    const push = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 10), brass);
    push.position.set(Math.sin(s * 0.62) * 0.21, Math.cos(s * 0.62) * 0.21, 0);
    push.rotation.z = -s * 0.62;
    g.add(push);
  }
  g.scale.setScalar(scale);
  return [g, hand];
}
