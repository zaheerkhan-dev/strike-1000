/**
 * Ambient types for the pinned three.js ESM build so the whole engine keeps
 * full IntelliSense against the canonical `three` type surface.
 */
declare module 'https://esm.sh/three@0.171.0' {
  export * from 'three';
}

/**
 * The addon path used by `renderer/weapon-models.ts`, `brazier-system.ts`,
 * and `grenade-models.ts`. esm.sh rewrites the loader's
 * internal bare `three` import to the same pinned build, so the instance it
 * parses with is the one `game/three.ts` re-exports — no duplicate three copy.
 */
declare module 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js' {
  export * from 'three/examples/jsm/loaders/GLTFLoader.js';
}
