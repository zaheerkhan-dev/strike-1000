/**
 * STRIKE 1000 — Permanent Asset, Rig, Grip & Orunk-Budget Contract Validator.
 *
 * Run via: `npm run verify:assets` (or `node scripts/validate-assets.mjs`)
 *
 * Prevents every silent asset / rigging / deploy regression permanently:
 *   1. Orunk Studio storage caps:
 *        - Tracked text/code files (non-public): <= 12 MiB total, <= 1.5 MiB/file
 *        - Binary public/** assets: <= 50 MiB total, <= 100 files, <= 5 MiB/file (Free cap), 0 `.gz`
 *   2. Articulated `OperatorRig` contract (51 joints, order fixed by scripts/handrig/export.py):
 *        - `base-operator.glb` has all joints in order and 6 `Body_*` parts
 *        - Every outfit slot GLB (`ct-*.glb`, future `t-*.glb`) uses a prefix of that joint list with
 *          matching inverseBindMatrices (<= 0.001 m), and carries no hand morphs
 *        - Every glove GLB is skinned to all 30 finger joints
 *   3. Animation pack contract (`operator-animations.glb`): `WeaponSocket` + 20 body clips, no arm/FP clips
 *   4. Detachable grenade & authored weapon contracts:
 *        - Every grenade GLB exposes `BodyFuze`, `PullPinRing`, `SafetySpoon`
 *        - Every authored weapon GLB exposes `Body` and `Magazine`, in both LODs
 *   5. Solved grips (`grip-data.ts`): every weapon and grenade has bare + gloved hands
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIB = 1024 * 1024;

const CORE_JOINTS = 19;
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
const HAND_JOINTS = [
  'LeftForeArmTwist',
  'RightForeArmTwist',
  ...['Left', 'Right'].flatMap((side) => FINGERS.flatMap((f) => [1, 2, 3].map((k) => `${side}Hand${f}${k}`))),
];
const JOINT_COUNT = CORE_JOINTS + HAND_JOINTS.length;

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
 * 2. Articulated Character Rig Contract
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
  if (!baseSkel || baseSkel.names.length !== JOINT_COUNT) {
    fail(`base-operator.glb expected ${JOINT_COUNT} bones, found ${baseSkel?.names.length ?? 0}`);
    return;
  }

  HAND_JOINTS.forEach((name, i) => {
    if (baseSkel.names[CORE_JOINTS + i] !== name) {
      fail(`base-operator.glb joint ${CORE_JOINTS + i} must be "${name}", found "${baseSkel.names[CORE_JOINTS + i]}"`);
    }
  });

  const baseNodeNames = new Set(baseGlb.json.nodes.map((n) => n.name));
  for (const part of REQUIRED_BASE_PARTS) {
    if (!baseNodeNames.has(part)) fail(`base-operator.glb missing required node "${part}"`);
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

    skel.names.forEach((name, i) => {
      if (name !== baseSkel.names[i]) fail(`${file} joint ${i} is "${name}", expected "${baseSkel.names[i]}"`);
    });
    if (glb.json.meshes.some((m) => m.extras?.targetNames?.some((t) => /grip/i.test(t)))) {
      fail(`${file} still carries baked hand morphs; hands are posed by finger joints`);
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

    if (file.toLowerCase().includes('glove') && skel.names.length !== JOINT_COUNT) {
      fail(`${file} must be skinned to all ${JOINT_COUNT} joints, found ${skel.names.length}`);
    }
  }

  console.log(`[Character Rig] BaseOperator ${JOINT_COUNT} joints (30 finger, 2 twist) OK | ${slotCount} modular outfit slots IBM-verified (<=0.001 m)`);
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
  for (const name of clipNames) {
    if (/^(FP|Grenade)_/.test(name)) fail(`operator-animations.glb ships unused arm clip "${name}"`);
  }
  console.log(`[Animation Pack] ${clipNames.size} clips + WeaponSocket verified`);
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
    for (const file of wFiles) {
      const twin = file.includes('lod0') ? file.replace('lod0', 'lod2') : file.replace('lod2', 'lod0');
      if (!wFiles.includes(twin)) fail(`Weapon ${file} has no ${twin}`);
    }
    console.log(`[Authored Weapons] ${wFiles.length} dual-LOD weapon GLBs verified`);
  }
}

/* =========================================================================
 * 5. Solved Grip Library Contract
 * ========================================================================= */
function checkGrips() {
  const src = fs.readFileSync(path.join(ROOT, 'src/game/weapons/grip-data.ts'), 'utf8');
  const read = (name) => {
    const m = src.match(new RegExp(`export const ${name}[^=]*= (\\{[\\s\\S]*?\\});`));
    if (!m) throw new Error(`grip-data.ts: ${name} not found`);
    return JSON.parse(m[1]);
  };
  const lib = read('GRIP_LIBRARY');
  const relaxed = read('RELAXED_HANDS');
  const unit = (q) => Math.abs(Math.hypot(...q) - 1) < 5e-3;
  const fingersOk = (f) => f?.length === 60 && [...Array(15).keys()].every((i) => unit(f.slice(i * 4, i * 4 + 4)));
  const need = {
    ...Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, ['right', 'support', 'mag']])),
    ...Object.fromEntries(['he', 'flash', 'smoke'].map((id) => [id, ['right', 'pin', 'pull']])),
  };
  let count = 0;
  for (const [id, sockets] of Object.entries(need)) {
    for (const socket of sockets) {
      for (const kind of ['bare', 'gloved']) {
        const g = lib[id]?.[socket]?.[kind];
        if (!g) fail(`grip-data.ts: "${id}" has no ${kind} ${socket} grip`);
        else if (g.p.length !== 3 || !unit(g.q) || !fingersOk(g.f)) fail(`grip-data.ts: "${id}" ${kind} ${socket} grip is malformed`);
        else count++;
      }
    }
  }
  if (!fingersOk(relaxed.left) || !fingersOk(relaxed.right)) fail('grip-data.ts: RELAXED_HANDS malformed');
  for (const name of ['GUIDE_HAND', 'RELEASE_HAND']) {
    const g = read(name);
    if (g.p?.length !== 3 || !unit(g.q) || !fingersOk(g.f)) fail(`grip-data.ts: ${name} malformed`);
  }
  // A cradled grenade sits in the palm: wrist level with or below mid-body, beside and behind it.
  for (const id of ['he', 'flash', 'smoke']) {
    for (const kind of ['bare', 'gloved']) {
      const p = lib[id]?.right?.[kind]?.p;
      if (p && !(p[0] > 0.02 && p[1] < 0.02 && p[2] > 0.01)) fail(`grip-data.ts: "${id}" ${kind} hand is not cradling the body (wrist at ${p})`);
    }
  }
  console.log(`[Grips] ${count} contact-solved hands verified (bare + gloved)`);
}

checkOrunkLimits();
checkGrips();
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
