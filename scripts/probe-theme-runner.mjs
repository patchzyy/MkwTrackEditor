// THEME stream probe runner: like ui-shell-probe.mjs, but survives the dev server reloading the
// page while other work lands, and still screenshots when no track finishes loading.
//   PROBE_PORT=9518 PROBE_PROFILE=theme node scripts/probe-theme-runner.mjs <url> <script.js>
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = resolve(root, 'docs/screenshots');
mkdirSync(shotDir, { recursive: true });
const url = process.argv[2];
const scriptFile = process.argv[3];
const port = Number(process.env.PROBE_PORT ?? 9518);
const [width, height] = (process.env.PROBE_SIZE ?? '1600x1000').split('x').map(Number);
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const child = spawn(edge, [
  `--remote-debugging-port=${port}`,
  `--window-size=${width},${height}`,
  '--window-position=-2400,-2400',
  `--user-data-dir=${resolve(root, `.probe-profile/${process.env.PROBE_PROFILE ?? 'theme'}`)}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let nextId = 1;
const pending = new Map();
function finish(code) {
  try { ws?.close(); } catch {}
  child.kill();
  process.exit(code);
}
try {
  let page;
  for (let i = 0; i < 80 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
    if (!page) await sleep(300);
  }
  if (!page) throw new Error('no browser');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (!m.id || !pending.has(m.id)) return;
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = nextId++; pending.set(id, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception ?? r.exceptionDetails));
    return r.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  let ready = false;
  if (process.env.PROBE_NO_TRACK) await sleep(4000);
  for (let attempt = 0; attempt < 90 && !ready && !process.env.PROBE_NO_TRACK; attempt++) {
    await sleep(1500);
    try { ready = await evaluate('!!(window.__mkwViewport && window.__mkwViewport.listMeshes().length > 0)'); } catch {}
  }
  console.log('track ready:', ready);
  const body = readFileSync(resolve(root, scriptFile), 'utf8');
  const shots = [];
  await evaluate(`window.__themeShots = []; true`);
  const run = evaluate(`(async () => {
    const mkw = window.__mkwViewport;
    const shot = (name) => { window.__themeShots.push(name); return new Promise((r) => setTimeout(r, 700)); };
    const q = (s) => document.querySelector(s), qa = (s) => [...document.querySelectorAll(s)];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    return await (async () => { ${body} })();
  })()`);
  let done = false;
  let result;
  run.then((r) => { result = r; done = true; }, (e) => { result = String(e); done = true; });
  while (true) {
    const names = await evaluate('(() => { const q = window.__themeShots || []; window.__themeShots = []; return q; })()').catch(() => []);
    for (const name of names) {
      // `click:x,y` asks for a real (trusted) mouse click, which opens native pickers.
      if (name.startsWith('click:')) {
        const [x, y] = name.slice(6).split(',').map(Number);
        for (const type of ['mousePressed', 'mouseReleased']) {
          await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        }
        continue;
      }
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(resolve(shotDir, `${name}.png`), Buffer.from(shot.data, 'base64'));
      shots.push(name);
    }
    if (done) break;
    await sleep(100);
  }
  console.log('shots:', shots.join(', '));
  console.log('result:', JSON.stringify(result, null, 2));
  finish(0);
} catch (error) {
  console.error(error);
  finish(1);
}
