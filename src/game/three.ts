/**
 * Single three.js entry point.
 *
 * The preview runtime resolves bare specifiers through an import map built from
 * the pre-installed dependency list, which does not include `three`. Pinning an
 * explicit ESM build here keeps the module graph resolvable at runtime while the
 * public API stays identical to the npm package used by production builds.
 */
// eslint-disable-next-line
export * from 'https://esm.sh/three@0.171.0';
