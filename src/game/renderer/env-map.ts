/**
 * Lightweight procedural PBR environment map (IBL) via Three.js PMREMGenerator.
 *
 * Without `scene.environment`, PBR metallic and low-roughness surfaces (helmet
 * shells, ballistic goggles, weapon receivers, buckles, leather boots) have
 * nothing to reflect and render flat or overly dark. This builds a compact
 * studio/arena light-box scene once at startup and bakes it into a PMREM
 * cubemap — zero external HDRI files, ~2 ms startup cost.
 */
import * as THREE from '../three';

export function buildArenaEnvMap(
  renderer: THREE.WebGLRenderer,
  mode: 'arena' | 'studio' = 'arena',
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(mode === 'studio' ? 0x26221e : 0x211912);

  const panelGeo = new THREE.PlaneGeometry(1, 1);
  const addLightPanel = (
    color: number,
    intensity: number,
    pos: [number, number, number],
    look: [number, number, number],
    scale: [number, number],
  ): void => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(panelGeo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(scale[0], scale[1], 1);
    mesh.lookAt(look[0], look[1], look[2]);
    envScene.add(mesh);
  };

  if (mode === 'studio') {
    // Clean neutral 3-point softbox studio reflections
    addLightPanel(0xfff1dc, 3.2, [4, 5, 5], [0, 0, 0], [6, 5]);
    addLightPanel(0xc8dcf8, 2.0, [-5, 3, 3], [0, 0, 0], [6, 5]);
    addLightPanel(0xffd8a8, 2.2, [0, 4, -6], [0, 0, 0], [7, 4]);
    addLightPanel(0x6b5d4e, 1.0, [0, -4, 0], [0, 0, 0], [10, 10]);
  } else {
    // Warm torchlight arena panels + cool zenith fill so metal & goggles pop
    addLightPanel(0xffb868, 3.6, [5, 3.5, 4], [0, 0, 0], [5, 3]);
    addLightPanel(0xffa44a, 3.2, [-5, 3.5, -4], [0, 0, 0], [5, 3]);
    addLightPanel(0xbcd2ee, 2.1, [0, 6, 1], [0, 0, 0], [8, 8]);
    addLightPanel(0x887258, 1.1, [0, -4, 0], [0, 0, 0], [10, 10]);
  }

  const rt = pmrem.fromScene(envScene, 0.04);

  envScene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material) (m.material as THREE.Material).dispose();
  });
  panelGeo.dispose();
  pmrem.dispose();

  // Wrap texture.dispose so callers freeing the envMap also release the PMREM WebGLRenderTarget FBO.
  const tex = rt.texture;
  const origDispose = tex.dispose.bind(tex);
  let rtDisposed = false;
  tex.dispose = () => {
    if (rtDisposed) {
      origDispose();
      return;
    }
    rtDisposed = true;
    rt.dispose();
  };

  return tex;
}
