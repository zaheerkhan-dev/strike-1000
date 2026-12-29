/**
 * The plate under each floor weapon's home spot: a thin steel disc with a lit
 * rim and four arrows, coloured by gun so you can tell them apart from across a
 * room. Two instanced meshes for every pad on the map; nothing to bump into.
 */
import * as THREE from '../three';
import type { WeaponId, WeaponPickupDef } from '../types';

export const PAD_COLORS: Record<WeaponId, number> = {
  1: 0xff8a2e, // AK
  2: 0x3fc4ff, // M4
  3: 0x63ff86, // MP5
  4: 0xffd23f, // Deagle
  5: 0xc877ff, // AWP
  6: 0xff4d3d, // Shotgun
  7: 0xe9eef3, // Knife: never on a pad
};

/** Flat shapes lying on the floor, merged: positions only, normals straight up. */
function flatGeometry(shapes: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const shape of shapes) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
    if (g !== shape) g.dispose();
    shape.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

function lay(g: THREE.BufferGeometry, y: number): THREE.BufferGeometry {
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function plate(): THREE.BufferGeometry {
  const studs = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
    const a = ((i + 0.5) * Math.PI) / 4;
    const s = lay(new THREE.CircleGeometry(0.018, 8), 0.0075);
    s.translate(Math.cos(a) * 0.44, 0, Math.sin(a) * 0.44);
    return s;
  });
  return flatGeometry([lay(new THREE.CircleGeometry(0.5, 40), 0.006), ...studs]);
}

function lights(): THREE.BufferGeometry {
  const arrows = [0, 1, 2, 3].map((i) => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.075, 0);
    shape.lineTo(0, -0.075);
    shape.lineTo(0.075, 0);
    shape.lineTo(0.042, 0);
    shape.lineTo(0, -0.042);
    shape.lineTo(-0.042, 0);
    shape.closePath();
    const g = lay(new THREE.ShapeGeometry(shape), 0);
    g.translate(0, 0.009, -0.56);
    g.rotateY((i * Math.PI) / 2);
    return g;
  });
  return flatGeometry([
    lay(new THREE.RingGeometry(0.465, 0.5, 48), 0.0085),
    lay(new THREE.RingGeometry(0.36, 0.372, 48), 0.0085),
    ...arrows,
  ]);
}

export class PickupPads {
  readonly group = new THREE.Group();

  private readonly plate: THREE.InstancedMesh;
  private readonly lights: THREE.InstancedMesh;
  private readonly plateMat = new THREE.MeshStandardMaterial({ color: 0x25282e, roughness: 0.5, metalness: 0.6 });
  private readonly lightMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private time = 0;

  constructor(count: number) {
    this.group.name = 'pickup-pads';
    this.plate = new THREE.InstancedMesh(plate(), this.plateMat, count);
    this.lights = new THREE.InstancedMesh(lights(), this.lightMat, count);
    for (const mesh of [this.plate, this.lights]) {
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.plate.receiveShadow = true;
  }

  /** Put the pads on their guns' home spots. */
  place(pickups: WeaponPickupDef[]): void {
    const at = new THREE.Matrix4();
    const tint = new THREE.Color();
    pickups.forEach((p, i) => {
      at.makeTranslation(p.x, p.y ?? 0, p.z);
      this.plate.setMatrixAt(i, at);
      this.lights.setMatrixAt(i, at);
      this.lights.setColorAt(i, tint.setHex(PAD_COLORS[p.weapon]));
    });
    this.plate.instanceMatrix.needsUpdate = true;
    this.lights.instanceMatrix.needsUpdate = true;
    if (this.lights.instanceColor) this.lights.instanceColor.needsUpdate = true;
  }

  /** Slow breathing of the rims. */
  update(dt: number): void {
    this.time += dt;
    this.lightMat.opacity = 0.7 + Math.sin(this.time * 2.4) * 0.25;
  }

  dispose(): void {
    this.plate.geometry.dispose();
    this.lights.geometry.dispose();
    this.plateMat.dispose();
    this.lightMat.dispose();
    this.plate.dispose();
    this.lights.dispose();
    this.group.clear();
  }
}
