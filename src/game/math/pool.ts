/**
 * Pre-allocated scratch objects. Nothing in the 60 Hz tick may call `new`.
 * Vectors are plain {x,y,z} so the physics module stays three-free.
 */
import * as THREE from '../three';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });

export function setV3(o: V3, x: number, y: number, z: number): V3 {
  o.x = x;
  o.y = y;
  o.z = z;
  return o;
}

export function copyV3(o: V3, a: V3): V3 {
  o.x = a.x;
  o.y = a.y;
  o.z = a.z;
  return o;
}

/* ------------------------------------------------------- scratch vectors */
export const tmpA = v3();
export const tmpB = v3();
export const tmpC = v3();
export const tmpDir = v3();
export const tmpWish = v3();
export const tmpNormal = v3();

/* ------------------------------------------------ three scratch objects */
export const sVec1 = new THREE.Vector3();
export const sVec2 = new THREE.Vector3();
export const sVec3 = new THREE.Vector3();
export const sVec4 = new THREE.Vector3();
export const sQuat = new THREE.Quaternion();
export const sMat = new THREE.Matrix4();
export const sEuler = new THREE.Euler(0, 0, 0, 'YXZ');
export const sColor = new THREE.Color();

/* --------------------------------------------- fixed-capacity ring buffer */
export class RingBuffer<T> {
  private items: T[];
  private cursor = 0;
  constructor(readonly capacity: number, factory: (i: number) => T) {
    this.items = new Array(capacity);
    for (let i = 0; i < capacity; i++) this.items[i] = factory(i);
  }
  next(): T {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    return it;
  }
  forEach(fn: (item: T) => void): void {
    for (let i = 0; i < this.capacity; i++) fn(this.items[i]);
  }
  clear(): void {
    this.cursor = 0;
  }
}

/** Fixed-size numeric queue with no shifting/allocating. */
export class NumberQueue {
  private data: Float32Array;
  private head = 0;
  private count = 0;
  constructor(readonly capacity: number) {
    this.data = new Float32Array(capacity);
  }
  push(v: number): void {
    this.data[(this.head + this.count) % this.capacity] = v;
    if (this.count < this.capacity) this.count++;
    else this.head = (this.head + 1) % this.capacity;
  }
  at(i: number): number {
    return this.data[(this.head + i) % this.capacity];
  }
  get length(): number {
    return this.count;
  }
  clear(): void {
    this.head = 0;
    this.count = 0;
  }
}

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const damp = (a: number, b: number, rate: number, dt: number): number =>
  a + (b - a) * (1 - Math.exp(-rate * dt));

/** deterministic-ish pseudo random, cheap, no allocation */
let seed = 0x2f6e2b1;
export function rand(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  seed |= 0;
  return ((seed >>> 0) % 100000) / 100000;
}
export function randRange(a: number, b: number): number {
  return a + rand() * (b - a);
}
export function randSign(): number {
  return rand() < 0.5 ? -1 : 1;
}
export function reseed(s: number): void {
  seed = s | 0 || 1;
}

/** Box–Muller normal sample (single value, no allocation). */
export function gaussian(): number {
  let u = rand();
  if (u < 1e-6) u = 1e-6;
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
