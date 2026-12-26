// Body for scripts/ui-shell-probe.mjs. Drives the playtest kart with real key input and records
// what the animation and effects do, phase by phase, restarting the race between phases:
//
//   PROBE_PORT=9517 PROBE_PROFILE=playtest PROBE_PREFIX=playtest \
//     node scripts/ui-shell-probe.mjs "http://127.0.0.1:5199/?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-playtest-drive.js
//
// Set `window.__probeOnly = 'drift-left,offroad'` (from the URL hash `#only=...`) to run a subset.

const prefix = window.__probePrefix ?? 'playtest';
const onlyMatch = /only=([\w,-]+)/.exec(location.hash);
const only = onlyMatch ? new Set(onlyMatch[1].split(',')) : null;
const report = { prefix, phases: {} };

const hudNode = () => q('[data-playtest-stage]');
const stage = () => hudNode()?.dataset.playtestStage ?? null;
const key = (code, down) =>
  window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true, cancelable: true }));
const releaseAll = () => ['Space', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ShiftLeft', 'KeyC'].forEach((code) => key(code, false));
const waitFor = async (predicate, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(50);
  }
  return false;
};
const debug = () => window.__mkwPlaytestDebug?.() ?? null;
// Node takes the screenshots by polling, so hold the current input until the capture is done.
const capture = async (name) => {
  await shot(name);
  await waitFor(() => window.__uiProbeQueue.length === 0, 3000);
  await sleep(300);
};

// Compact time-series: one row per 100 ms, only the fields that change.
let series = null;
let sampler = null;
const startSeries = () => {
  series = [];
  const t0 = performance.now();
  sampler = setInterval(() => {
    const d = debug();
    if (!d) return;
    series.push([Math.round(performance.now() - t0), d.clip, d.from, d.weight, d.frame, d.sparkLevel, d.driftSmoke ? 1 : 0, d.boostKind, d.road.join(''), d.landing, d.speed, d.handleFrame, d.pos.join(','), d.floors.join(','), d.drift]);
  }, 100);
};
const stopSeries = () => {
  clearInterval(sampler);
  return series;
};

async function racing() {
  return waitFor(() => stage() === 'race', 20000);
}

async function restart() {
  releaseAll();
  key('KeyR', true);
  key('KeyR', false);
  await waitFor(() => stage() !== 'race', 3000);
  return racing();
}

const phase = async (name, body) => {
  if (only && !only.has(name)) return;
  startSeries();
  try {
    report.phases[name] = { notes: await body() };
  } catch (error) {
    report.phases[name] = { error: String(error) };
  }
  report.phases[name].series = stopSeries();
  releaseAll();
};

// Manual drift (the hop button drifts and charges mini-turbos), picked in the Play dropdown.
q('button[aria-label="Play settings"]')?.click();
await sleep(300);
qa('button, [role="radio"]').find((n) => n.textContent.trim() === 'Manual')?.click();
await sleep(200);
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await sleep(200);
report.storedOptions = localStorage.getItem('mkw.editor.playtest.v1');

// Start from the toolbar Play button.
const playButton = qa('button').find((n) => n.textContent.trim() === 'Play');
if (!playButton) return { error: 'no Play button' };
const clickedAt = performance.now();
playButton.click();
report.running = await waitFor(() => stage() && stage() !== 'loading', 30000);
report.startMs = Math.round(performance.now() - clickedAt);
if (!report.running) {
  await capture(`${prefix}-drive-failed`);
  await sleep(1200);
  return report;
}

await phase('idle', async () => {
  await sleep(1200);
  await capture(`${prefix}-drive-01-idle`);
  await racing();
});

await phase('straight', async () => {
  key('Space', true);
  await sleep(2200);
  await capture(`${prefix}-drive-02-straight`);
  key('ArrowLeft', true);
  await sleep(450);
  await capture(`${prefix}-drive-03-steer-left`);
  key('ArrowLeft', false);
  key('ArrowRight', true);
  await sleep(700);
  await capture(`${prefix}-drive-04-steer-right`);
  key('ArrowRight', false);
  await sleep(500);
});

const drift = async (side, shotBase) => {
  await restart();
  // Drifts need about half the vehicle's top speed.
  key('Space', true);
  await sleep(3000);
  key(side, true);
  key('ShiftLeft', true);
  await sleep(250);
  // Stick outward after the hop: a wider arc that stays clear of the walls while it charges.
  const outward = side === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';
  key(side, false);
  key(outward, true);
  await sleep(100);
  await capture(`${shotBase}-a-charging`);
  await sleep(400);
  // Then into the turn, which charges faster.
  key(outward, false);
  key(side, true);
  const blue = await waitFor(() => (debug()?.sparkLevel ?? 0) >= 1, 3500);
  await sleep(250);
  await capture(`${shotBase}-b-sparks`);
  key('ShiftLeft', false);
  key(side, false);
  const boosted = await waitFor(() => (debug()?.boostKind ?? 0) > 0, 1000);
  await sleep(50);
  await capture(`${shotBase}-c-release`);
  await sleep(1000);
  return { blue, boosted };
};

await phase('drift-left', () => drift('ArrowLeft', `${prefix}-drive-05-drift-left`));
await phase('drift-right', () => drift('ArrowRight', `${prefix}-drive-06-drift-right`));

await phase('offroad', async () => {
  await restart();
  key('Space', true);
  await sleep(1200);
  key('ArrowRight', true);
  const found = await waitFor(() => (debug()?.road ?? []).some((r) => r > 0), 5000);
  await sleep(300);
  await capture(`${prefix}-drive-07-offroad`);
  return { found };
});

await phase('mushroom', async () => {
  await restart();
  key('Space', true);
  await sleep(1200);
  key('KeyC', true);
  await sleep(60);
  key('KeyC', false);
  await sleep(150);
  await capture(`${prefix}-drive-08-mushroom`);
  await sleep(600);
});

releaseAll();
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
report.exited = await waitFor(() => !hudNode(), 8000);
await sleep(300);
return report;
