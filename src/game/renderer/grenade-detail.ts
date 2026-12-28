/**
 * Small extras on the grenade bodies: colour bands, the M67 safety clip, the
 * M84 secondary pin and a readable M18 stencil. Added to the loaded template, so
 * every clone shares them and the model files stay as they are.
 */
import * as THREE from '../three';
import type { GrenadeKind } from '../types';

function paint(color: number, metalness = 0.15, roughness = 0.55): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity: 1.05 });
}

/** A flat ring round the body's axis at height `y`. */
function hoop(radius: number, tube: number, y: number, mat: THREE.Material, arc = Math.PI * 2): THREE.Mesh {
  const geo = new THREE.TorusGeometry(radius, tube, 6, 40, arc);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, y, 0);
  return new THREE.Mesh(geo, mat);
}

/** Light lettering wrapped twice round the can, so one copy always faces you. */
function stencil(text: string, radius: number, y: number, height: number): THREE.Mesh | null {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = 'bold 38px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#c9ccbc';
  ctx.fillText(text, 256, 34);
  ctx.fillText(text, 768, 34);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const geo = new THREE.CylinderGeometry(radius, radius, height, 48, 1, true);
  geo.translate(0, y, 0);
  const mat = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6, metalness: 0.1 });
  return new THREE.Mesh(geo, mat);
}

function he(): THREE.Object3D[] {
  const yellow = paint(0xd2a71c);
  /* The band follows the curve of the ball. */
  const band = new THREE.Mesh(
    new THREE.LatheGeometry(
      [new THREE.Vector2(0.0273, 0.0180), new THREE.Vector2(0.0259, 0.0204), new THREE.Vector2(0.0241, 0.0228)],
      48,
    ),
    yellow,
  );
  const wire = paint(0x6d7078, 0.8, 0.35);
  /* Safety clip sprung round the fuze neck, with its two tails. */
  const clip = hoop(0.0144, 0.0008, 0.0455, wire, Math.PI * 1.7);
  clip.rotation.y = Math.PI * 0.35;
  const tails = [-1, 1].map((s) => {
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.0008, 0.0008, 0.011, 6), wire);
    tail.position.set(-0.003, 0.0505, s * 0.0138);
    tail.rotation.z = 0.5;
    return tail;
  });
  return [band, clip, ...tails];
}

function flash(): THREE.Object3D[] {
  const blue = paint(0x5aa9d6);
  const wire = paint(0x8a8d94, 0.85, 0.32);
  /* Secondary pin: the triangular pull on the far side of the fuze. */
  const tri = new THREE.Mesh(new THREE.TorusGeometry(0.0085, 0.0010, 6, 3), wire);
  tri.position.set(-0.002, 0.0630, 0.0185);
  tri.rotation.set(-0.35, 0, Math.PI);
  const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.008, 6), wire);
  stub.position.set(-0.002, 0.0690, 0.0142);
  stub.rotation.x = Math.PI / 2;
  return [hoop(0.0176, 0.0013, 0.0520, blue), hoop(0.0176, 0.0013, -0.0525, blue), tri, stub];
}

function smoke(): THREE.Object3D[] {
  const white = paint(0xd4d8d2);
  const out: THREE.Object3D[] = [hoop(0.0262, 0.0012, 0.0601, white)];
  const text = stencil('WHITE', 0.0319, -0.026, 0.0125);
  if (text) out.push(text);
  return out;
}

export function addGrenadeDetails(kind: GrenadeKind, scene: THREE.Object3D): void {
  let body: THREE.Object3D | null = null;
  scene.traverse((o) => {
    if (o.name.toLowerCase().includes('bodyfuze')) body = o;
  });
  if (!body) return;
  const extras = kind === 'he' ? he() : kind === 'flash' ? flash() : smoke();
  /* Plain names: the rig finds its moving parts by name. */
  extras.forEach((mesh, i) => {
    mesh.name = `trim_${i}`;
    (body as THREE.Object3D).add(mesh);
  });
}
