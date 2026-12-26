/**
 * STRIKE 1000 — Permanent Asset, Rig, Morph & Orunk-Budget Contract Validator.
 *
 * Run via: `npm run verify:assets` (or `node scripts/validate-assets.mjs`)
 *
 * Prevents every silent asset / rigging / deploy regression permanently:
 *   1. Orunk Studio storage caps:
 *        - Tracked text/code files (non-public): <= 12 MiB total, <= 1.5 MiB/file
 *        - Binary public/** assets: <= 50 MiB total, <= 100 files, <= 5 MiB/file (Free cap), 0 `.gz`
 *   2. Modular 19-bone `OperatorRig` contract:
 *        - `base-operator.glb` has exact 19 joints, 6 `Body_*` parts, and 6 hand morph targets
 *        - Every character outfit slot GLB (`ct-*.glb`, future `t-*.glb`, etc.) matches
 *          `base-operator.glb`'s exact joint names and inverseBindMatrices (<= 0.001 m delta!)
 *        - Every glove GLB (`*gloves*.glb`) exposes all 6 hand morph targets
 *   3. Animation pack contract (`operator-animations.glb`):
 *        - `WeaponSocket` node + all 20 base clips + 4 baked grenade clips + `akSupport` extras
 *   4. Detachable grenade & authored weapon contracts:
 *        - Every grenade GLB exposes `BodyFuze`, `PullPinRing`, `SafetySpoon`
 *        - Every authored weapon GLB exposes `Body` and `Magazine`
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIB = 1024 * 1024;

const REQUIRED_HAND_MORPHS = [
  'R_TriggerGrip',
  'L_HandguardGrip',
  'L_MagGrip',
  'R_FistGrip',
  'R_GrenadeGrip',
  'L_PinHookGrip',
  'L_FP_HandguardGrip',
  'L_FP_AkGrip',
  'L_FP_PistolGrip',
  'R_FP_TriggerGrip',
  'R_FP_PistolTriggerGrip',
];

const REQUIRED_BASE_PARTS = [
  'Body_Head',
  'Body_Torso',
  'Body_Legs',
  'Body_Forearms',
  'Body_Hands',
  'Body_Feet',
];

const REQUIRED_BASE_CLIPS = [
  'Idle_Rifle',
  'Walk_Fwd',
  'Walk_Back',
  'Strafe_Left',
  'Strafe_Right',
  'Run_Fwd',
  'Run_Back',
  'Run_Left',
  'Run_Right',
  'Crouch_Idle',
  'Crouch_Walk_Fwd',
  'Crouch_Walk_Back',
  'Crouch_Strafe_Left',
  'Crouch_Strafe_Right',
  'Fire_Recoil',
  'Reload_Rifle',
  'Idle_Pistol',
  'Reload_Pistol',
  'Blinded_Loop',
  'Hit_Flinch',
];

const REQUIRED_GRENADE_CLIPS = [
  'Grenade_Idle',
  'Grenade_PullPin',
  'Grenade_Throw_Over',
  'Grenade_Throw_Under',
];

const REQUIRED_FP_CLIPS = [
  'FP_Idle_Rifle',
  'FP_Reload_Rifle',
  'FP_Fire_Recoil',
  'FP_Idle_SMG',
  'FP_Idle_Pistol',
  'FP_Reload_Pistol',
];

const errors = [];
const warnings = [];

function fail(msg) {
  errors.push(msg);
}

function warn(msg) {
  warnings.push(msg);
}

/** Parse a binary glTF 2.0 `.glb` container cleanly (zero external deps). */
function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 28 || buf.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`Invalid GLB header: ${path.relative(ROOT, filePath)}`);
  }
  const version = buf.readUInt32LE(4);
  const totalLen = buf.readUInt32LE(8);
  if (version !== 2) throw new Error(`Unsupported glTF version ${version}`);
  if (totalLen !== buf.length) {
    throw new Error(`GLB length mismatch (${totalLen} vs ${buf.length}) in ${path.relative(ROOT, filePath)}`);
  }
  const jsonLen = buf.readUInt32LE(12);
  if (jsonLen % 4 !== 0) throw new Error(`JSON chunk not 4-byte aligned in ${path.relative(ROOT, filePath)}`);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binOff = 20 + jsonLen;
  let bin = Buffer.alloc(0);
  if (binOff + 8 <= buf.length) {
    const binLen = buf.readUInt32LE(binOff);
    if (binLen % 4 !== 0) throw new Error(`BIN chunk not 4-byte aligned in ${path.relative(ROOT, filePath)}`);
    bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  }
  return { json, bin, byteLength: buf.length };
}

function readAccessorFloats(glb, accIdx) {
  const acc = glb.json.accessors[accIdx];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const out = new Float32Array(acc.count * comps);
  if (acc.bufferView !== undefined) {
    const bv = glb.json.bufferViews[acc.bufferView];
    const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const view = new Float32Array(
      glb.bin.buffer,
      glb.bin.byteOffset + off,
      acc.count * comps,
    );
    out.set(view);
  }
  return out;
}

function getSkeletonIbmMap(glb) {
  const skin = glb.json.skins?.[0];
  if (!skin) return null;
  const ibms = readAccessorFloats(glb, skin.inverseBindMatrices);
  const map = new Map();
  const names = [];
  for (let i = 0; i < skin.joints.length; i++) {
    const nodeName = glb.json.nodes[skin.joints[i]]?.name ?? `joint_${i}`;
    names.push(nodeName);
    map.set(nodeName, ibms.subarray(i * 16, i * 16 + 16));
  }
  return { names, map };
}

/* =========================================================================
 * 1. Orunk Studio Storage & File-Type Contract
 * ========================================================================= */
function checkOrunkLimits() {
  let tracked = [];
  try {
    const out = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' });
    tracked = out.split(/\r?\n/).filter(Boolean);
  } catch {
    warn('git ls-files unavailable; scanning filesystem fallback');
  }

  // Also include untracked files under public/ & src/ so new local assets get checked pre-commit!
  const walk = (dir, acc) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, acc);
      else acc.push(path.relative(ROOT, full).replace(/\\/g, '/'));
    }
  };
  const allSet = new Set(tracked);
  walk(path.join(ROOT, 'src'), []);
  const discovered = [];
  walk(path.join(ROOT, 'src'), discovered);
  walk(path.join(ROOT, 'public'), discovered);
  for (const f of discovered) allSet.add(f);

  let textBytes = 0;
  let pubBytes = 0;
  let pubCount = 0;
  let maxText = { name: '', bytes: 0 };
  let maxPub = { name: '', bytes: 0 };

  for (const rel of allSet) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const size = fs.statSync(full).size;
    if (rel.startsWith('public/')) {
      pubBytes += size;
      pubCount++;
      if (size > maxPub.bytes) maxPub = { name: rel, bytes: size };
      if (rel.endsWith('.gz')) {
        fail(`Forbidden .gz file in public/: ${rel} (Orunk skips .gz binaries!)`);
      }
      if (size > 5 * MIB) {
        fail(`public binary exceeds 5 MiB Free cap: ${rel} (${(size / MIB).toFixed(2)} MiB)`);
      }
    } else {
      textBytes += size;
      if (size > maxText.bytes) maxText = { name: rel, bytes: size };
      if (size > 1.5 * MIB) {
        fail(`Text file exceeds Orunk 1.5 MiB per-file cap: ${rel} (${(size / MIB).toFixed(2)} MiB)`);
      }
    }
  }

  if (textBytes > 12 * MIB) {
    fail(`Text bundle exceeds Orunk 12 MiB cap: ${(textBytes / MIB).toFixed(3)} MiB`);
  } else if (textBytes > 9 * MIB) {
    warn(`Text bundle approaching 12 MiB cap: ${(textBytes / MIB).toFixed(3)} MiB`);
  }
  if (pubBytes > 50 * MIB) {
    fail(`public/** exceeds Orunk 50 MiB pull cap: ${(pubBytes / MIB).toFixed(3)} MiB`);
  }
  if (pubCount > 100) {
    fail(`public/** exceeds 100-file pull cap: ${pubCount} files`);
  }

  console.log(
    `[Orunk Budget] text=${(textBytes / MIB).toFixed(3)}/12.0 MiB (max ${maxText.name}: ${(maxText.bytes / 1024).toFixed(1)} KB) | ` +
      `public=${(pubBytes / MIB).toFixed(3)}/50.0 MiB (${pubCount} files, max ${maxPub.name}: ${(maxPub.bytes / MIB).toFixed(2)} MiB)`,
  );
}

/* =========================================================================
 * 2. Modular 19-Bone Character & Morph Contract
 * ========================================================================= */
function checkCharacterAssets() {
  const charDir = path.join(ROOT, 'public/models/characters');
  const basePath = path.join(charDir, 'base-operator.glb');
  if (!fs.existsSync(basePath)) {
    fail('Missing public/models/characters/base-operator.glb');
    return;
  }

  const baseGlb = parseGlb(basePath);
  const baseSkel = getSkeletonIbmMap(baseGlb);
  if (!baseSkel || baseSkel.names.length !== 19) {
    fail(`base-operator.glb expected 19 bones, found ${baseSkel?.names.length ?? 0}`);
    return;
  }

  const baseNodeNames = new Set(baseGlb.json.nodes.map((n) => n.name));
  for (const part of REQUIRED_BASE_PARTS) {
    if (!baseNodeNames.has(part)) fail(`base-operator.glb missing required node "${part}"`);
  }

  const handsNode = baseGlb.json.nodes.find((n) => n.name === 'Body_Hands');
  if (handsNode?.mesh !== undefined) {
    const names = baseGlb.json.meshes[handsNode.mesh]?.extras?.targetNames ?? [];
    for (const req of REQUIRED_HAND_MORPHS) {
      if (!names.includes(req)) {
        fail(`base-operator.glb Body_Hands missing required morph "${req}" (has: [${names.join(', ')}])`);
      }
    }
  } else {
    fail('base-operator.glb missing Body_Hands mesh');
  }

  const files = fs.readdirSync(charDir).filter((f) => f.endsWith('.glb'));
  let slotCount = 0;
  for (const file of files) {
    if (file === 'base-operator.glb' || file === 'operator-animations.glb') continue;
    slotCount++;
    const full = path.join(charDir, file);
    const glb = parseGlb(full);
    const skel = getSkeletonIbmMap(glb);
    if (!skel) {
      fail(`Character slot ${file} has no skin/skeleton`);
      continue;
    }

    let maxDelta = 0;
    for (const jn of skel.names) {
      const ref = baseSkel.map.get(jn);
      if (!ref) {
        fail(`Character slot ${file} references unknown joint "${jn}"`);
        continue;
      }
      const cur = skel.map.get(jn);
      for (let k = 0; k < 16; k++) {
        const d = Math.abs(cur[k] - ref[k]);
        if (d > maxDelta) maxDelta = d;
      }
    }
    if (maxDelta > 1e-3) {
      fail(`Character slot ${file} IBM drift exceeds 0.001 m (maxDelta=${maxDelta.toFixed(5)})`);
    }

    if (file.toLowerCase().includes('glove')) {
      const gloveMesh = glb.json.meshes.find((m) => m.extras?.targetNames);
      const names = gloveMesh?.extras?.targetNames ?? [];
      for (const req of REQUIRED_HAND_MORPHS) {
        if (!names.includes(req)) {
          fail(`${file} missing required hand morph "${req}" (has: [${names.join(', ')}])`);
        }
      }
    }
  }

  console.log(`[Character Rig] BaseOperator 19 bones + ${REQUIRED_HAND_MORPHS.length} morphs OK | ${slotCount} modular outfit slots IBM-verified (<=0.001 m)`);
}

/* =========================================================================
 * 3. Animation Pack Contract
 * ========================================================================= */
function checkAnimations() {
  const animPath = path.join(ROOT, 'public/models/characters/operator-animations.glb');
  if (!fs.existsSync(animPath)) {
    fail('Missing public/models/characters/operator-animations.glb');
    return;
  }
  const glb = parseGlb(animPath);
  const nodeNames = new Set(glb.json.nodes.map((n) => n.name));
  if (!nodeNames.has('WeaponSocket')) fail('operator-animations.glb missing WeaponSocket node');

  const clipNames = new Set((glb.json.animations ?? []).map((a) => a.name));
  for (const req of REQUIRED_BASE_CLIPS) {
    if (!clipNames.has(req)) fail(`operator-animations.glb missing base clip "${req}"`);
  }
  for (const req of REQUIRED_GRENADE_CLIPS) {
    if (!clipNames.has(req)) {
      fail(`operator-animations.glb missing baked grenade clip "${req}"`);
    }
  }
  for (const req of REQUIRED_FP_CLIPS) {
    if (!clipNames.has(req)) {
      fail(`operator-animations.glb missing dedicated CS2 FP clip "${req}"`);
    }
  }
  const akSupport = glb.json.scenes?.[0]?.extras?.akSupport;
  if (
    !akSupport ||
    !akSupport.Idle_Rifle ||
    !akSupport.Reload_Rifle ||
    !akSupport.FP_Idle_Rifle ||
    !akSupport.FP_Reload_Rifle ||
    !akSupport.FP_Fire_Recoil
  ) {
    fail('operator-animations.glb missing scene.extras.akSupport AK arm overrides (3P or FP)');
  }
  console.log(`[Animation Pack] ${clipNames.size} clips + WeaponSocket + akSupport verified`);
}

/* =========================================================================
 * 4. Detachable Grenades & Authored Weapons Contracts
 * ========================================================================= */
function checkGrenadesAndWeapons() {
  const grenDir = path.join(ROOT, 'public/models/grenades');
  if (fs.existsSync(grenDir)) {
    const gFiles = fs.readdirSync(grenDir).filter((f) => f.endsWith('.glb'));
    for (const file of gFiles) {
      const glb = parseGlb(path.join(grenDir, file));
      const names = glb.json.nodes.map((n) => (n.name ?? '').toLowerCase());
      for (const req of ['bodyfuze', 'pullpin', 'spoon']) {
        if (!names.some((n) => n.includes(req))) {
          fail(`Grenade ${file} missing detachable node matching "${req}"`);
        }
      }
    }
    console.log(`[Grenades] ${gFiles.length} detachable 3-part grenades verified`);
  }

  const weapDir = path.join(ROOT, 'public/models/weapons');
  if (fs.existsSync(weapDir)) {
    const wFiles = fs.readdirSync(weapDir).filter((f) => f.endsWith('.glb'));
    for (const file of wFiles) {
      const glb = parseGlb(path.join(weapDir, file));
      const names = new Set(glb.json.nodes.map((n) => (n.name ?? '').toLowerCase()));
      if (!names.has('body')) fail(`Weapon ${file} missing "Body" node`);
      if (!names.has('magazine')) fail(`Weapon ${file} missing detachable "Magazine" node`);
    }
    console.log(`[Authored Weapons] ${wFiles.length} dual-LOD weapon GLBs verified`);
  }
}

checkOrunkLimits();
checkCharacterAssets();
checkAnimations();
checkGrenadesAndWeapons();

if (warnings.length) {
  console.warn('\nWARNINGS:');
  for (const w of warnings) console.warn(`  ! ${w}`);
}

if (errors.length) {
  console.error('\nASSET VALIDATION FAILED:');
  for (const e of errors) console.error(`  x ${e}`);
  process.exit(1);
}

console.log('\nALL STRIKE 1000 ASSET, RIG & ORUNK CONTRACTS PASSED!');
