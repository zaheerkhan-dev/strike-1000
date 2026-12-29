/**
 * Works out where things are, for what is shown only.
 *
 * Three.js does it for everything in the scene, hidden or not: the bones of
 * soldiers behind your back, the ruin that is not there yet. Nothing hidden is
 * drawn, and it is brought up to date in the very frame it shows again.
 */
import * as THREE from '../three';

const usual = THREE.Object3D.prototype.updateMatrixWorld;

function walk(o: THREE.Object3D, force: boolean): void {
  if (!o.visible) {
    o.matrixWorldNeedsUpdate = true;
    return;
  }
  // Cameras, skinned meshes and resting things know better.
  if (o.updateMatrixWorld !== usual) {
    if (force) o.matrixWorldNeedsUpdate = true;
    o.updateMatrixWorld(force);
    return;
  }
  if (o.matrixAutoUpdate) o.updateMatrix();
  let on = force;
  if (o.matrixWorldNeedsUpdate || force) {
    if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
    else o.matrixWorld.copy(o.matrix);
    o.matrixWorldNeedsUpdate = false;
    on = true;
  }
  const { children } = o;
  for (let i = 0; i < children.length; i++) walk(children[i], on);
}

export function onlyShown(scene: THREE.Scene): void {
  scene.updateMatrixWorld = (force = false) => {
    if (scene.matrixAutoUpdate) scene.updateMatrix();
    scene.matrixWorld.copy(scene.matrix);
    for (let i = 0; i < scene.children.length; i++) walk(scene.children[i], force);
  };
}
