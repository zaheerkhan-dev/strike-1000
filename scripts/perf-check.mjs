/**
 * `npm run perf`: plays the mansion map on a pretend slow phone and says when it has
 * become too heavy. Takes about a minute. Needs Chrome.
 *
 *   npm run perf              slow phone (processor at a sixth of its speed)
 *   npm run perf -- balanced  the same on another graphics setting
 *
 * Draws and triangles are the same on every computer, so those decide. Frames per
 * second depend on yours and are for comparing before with after.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

/** The most each setting may ask of the graphics card in one frame. Do not raise these to get a green result. */
const BUDGET = {
  turbo: { draws: 185, triangles: 560_000 },
  balanced: { draws: 240, triangles: 1_200_000 },
};
/** Name, x, z and where to look. All on the ground floor, which is 2.6 m up. */
const SPOTS = [['pool', 0, 17, 0], ['forecourt', 12, -29, 1.57], ['garden', -30, 0, -1.2], ['drive', 26, -62, 2.2]];
const SLOWER = 6;
const SECONDS = 4;

const graphics = process.argv[2] ?? 'turbo';
const budget = BUDGET[graphics];
if (!budget) throw new Error(`Pick one of: ${Object.keys(BUDGET).join(', ')}`);
const chrome = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p));
if (!chrome) throw new Error('Chrome was not found. Set CHROME to its path.');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await createServer({ server: { port: 5190 }, logLevel: 'error' });
await server.listen();
const page = server.resolvedUrls.local[0];
const port = 9300 + Math.floor(Math.random() * 500);
const home = mkdtempSync(join(tmpdir(), 'perf-check-'));
const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${home}`, '--window-size=844,390', '--no-first-run', '--mute-audio', '--ignore-gpu-blocklist', 'about:blank'], { stdio: 'ignore' });

let failed = false;
try {
  let tab;
  for (let i = 0; i < 40 && !tab; i++) {
    await sleep(250);
    tab = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => undefined);
  }
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  socket.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? 'error');
    waiting.get(d.id)?.(d.result);
    waiting.delete(d.id);
  };
  const send = (method, params = {}) => new Promise((r) => {
    waiting.set(++id, r);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2.5, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.enable');
  const settings = JSON.stringify({ map: 'long-second', phoneTune: 2, graphics, difficulty: 'low' });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage['strike1000.settings.v1'] = ${JSON.stringify(settings)}; localStorage['strike1000.device.v1'] = '{"weak":true}'` });
  await send('Page.navigate', { url: `${page}?touch=1` });

  const press = `[...document.querySelectorAll('button')].filter((b) => /^\\s*PLAY\\s*$/.test(b.textContent) && b.getBoundingClientRect().width > 0).pop()?.click()`;
  // The match is not on the page's own shelf, so it is taken from the component that holds it.
  const find = `(() => {
    const n = document.querySelector('[data-testid=game-root]');
    let f = n?.[Object.keys(n).find((k) => k.startsWith('__reactFiber'))];
    for (; f; f = f.return) for (let h = f.memoizedState; h; h = h.next) {
      const v = h.memoizedState?.current ?? h.memoizedState;
      if (v?.fixedStep) { window.E = v; return true; }
    }
    return false;
  })()`;
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    await sleep(500);
    ready = await run(find);
    if (!ready && i % 4 === 3) await run(press);
  }
  if (!ready) throw new Error('The match never opened.');
  await sleep(1500);
  await run(`[...document.querySelectorAll('button')].filter((b) => /deploy/i.test(b.textContent)).forEach((b) => b.click()); document.elementFromPoint(422, 175)?.click()`);
  await sleep(1500);
  await run(`(() => {
    E.playerSpawnProtect = 1e9;
    const draw = E.renderer.render;
    window.seen = {};
    let last = 0;
    E.renderer.render = function (scene, camera) {
      draw.call(this, scene, camera);
      if (scene !== E.scene) return;
      const now = performance.now();
      seen.gaps.push(now - last);
      last = now;
      seen.draws.push(this.info.render.calls);
      seen.triangles.push(this.info.render.triangles);
    };
    window.go = (x, z, yaw) => {
      Object.assign(E.body.pos, { x, z, y: 2.65 });
      E.baseYaw = yaw;
      seen.gaps = []; seen.draws = []; seen.triangles = [];
      E.setTouchMove(0.2, 0.3);
    };
    go(0, 17, 0);
  })()`);
  await send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
  console.log(`Slow phone, ${graphics} graphics. At most ${budget.draws} draws and ${budget.triangles.toLocaleString('en')} triangles.\n`);
  for (const [name, x, z, yaw] of SPOTS) {
    await run(`go(${x}, ${z}, ${yaw})`);
    await sleep(SECONDS * 1000);
    const r = await run(`(() => {
      const mid = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];
      return { frames: seen.gaps.length, draws: mid(seen.draws), triangles: mid(seen.triangles), fps: 1000 / (seen.gaps.slice(1).reduce((a, b) => a + b, 0) / (seen.gaps.length - 1)) };
    })()`);
    const ok = r.frames > 5 && r.draws <= budget.draws && r.triangles <= budget.triangles;
    failed ||= !ok;
    console.log(`${ok ? 'ok      ' : 'TOO MUCH'} ${name.padEnd(10)} ${String(r.draws).padStart(4)} draws  ${r.triangles.toLocaleString('en').padStart(9)} triangles  ${r.fps?.toFixed(0)} fps`);
  }
  if (errors.length) {
    failed = true;
    console.log(`\nErrors on the page:\n${[...new Set(errors)].slice(0, 5).join('\n')}`);
  }
  socket.close();
} finally {
  browser.kill();
  await server.close();
  await sleep(800);
  try {
    rmSync(home, { recursive: true, force: true });
  } catch {
    // Chrome holds on to it for a moment longer; the system clears it up.
  }
}
process.exit(failed ? 1 : 0);
