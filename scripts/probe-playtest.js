// Body for scripts/ui-shell-probe.mjs. Drives the whole playtest feature against whichever
// runtime src/ui/playtest/runtimeFactory.ts selects (Kinoko in the app): opens the Play
// settings dropdown, starts a session from the toolbar Play button, holds accelerate through the countdown and into the race, restarts,
// and leaves. Reports enough for Node to assert on.
//
//   node scripts/ui-shell-probe.mjs "http://127.0.0.1:5186/?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-playtest.js
//

const prefix = window.__probePrefix ?? 'playtest';
const report = { prefix };

const hudProbe = () => q('.playtestHud [data-playtest-stage]');
const hudState = () => {
  const node = hudProbe();
  if (!node) return null;
  return { stage: node.dataset.playtestStage, speed: node.dataset.playtestSpeed, time: node.dataset.playtestTime };
};
const speedValue = () => Number.parseInt(hudState()?.speed ?? '0', 10) || 0;
const holdKey = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
const releaseKey = (code) => window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }));
const waitFor = async (predicate, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(100);
  }
  return false;
};

// ---------------------------------------------------------------- before

report.before = {
  toolbar: !!q('.viewportBar'),
  outliner: !!q('.worldOutliner'),
  status: q('.uiStatusMessage')?.textContent ?? null,
  kmpOverlayPoints: mkw?.getKmpOverlay?.().points ?? null,
  drawerOpen: !!q('.shellDrawer.isOpen'),
};

// ---------------------------------------------------------------- settings

const settingsButton = q('button[aria-label="Play settings"]');
const playButton = qa('button').find((n) => n.textContent.trim() === 'Play');
report.buttonFound = !!playButton;
report.buttonDisabled = playButton ? playButton.disabled : null;
if (!playButton || !settingsButton) return report;
settingsButton.click();
await sleep(300);
report.menu = {
  open: !!q('.shellPlayMenuBody'),
  fields: qa('.shellPlayMenuBody .uiFieldLabel').map((n) => n.textContent.trim()),
  characters: q('.shellPlayMenuBody select[aria-label="Driver"]')?.options.length ?? 0,
  vehicles: q('.shellPlayMenuBody select[aria-label="Vehicle"]')?.options.length ?? 0,
  driftModes: qa('.shellPlayMenuBody [aria-label="Drift"] .uiSegment').map((n) => n.textContent.trim()),
};
await shot(`${prefix}-01-menu`);
await sleep(500);
settingsButton.click();
await sleep(200);

// ---------------------------------------------------------------- start

playButton.click();

report.hudAppeared = await waitFor(() => !!q('.playtestHud'), 15000);
report.running = await waitFor(() => hudState() !== null && hudState().stage !== 'loading', 20000);
report.duringSession = {
  status: q('.uiStatusMessage')?.textContent ?? null,
  toolbarHidden: !q('.viewportBar'),
  outlinerHidden: !q('.worldOutliner'),
  viewportPlaytesting: !!q('.viewport.isPlaytesting'),
  drawerOpen: !!q('.shellDrawer.isOpen'),
};

// Hold accelerate through the countdown and into the race.
holdKey('Space');
report.countdownStage = hudState()?.stage ?? null;
await sleep(1200);
await shot(`${prefix}-02-countdown`);

report.reachedRace = await waitFor(() => hudState()?.stage === 'race', 20000);
const speedAtFlag = speedValue();
await sleep(2000);
const speedAfter = speedValue();
report.race = {
  stage: hudState()?.stage ?? null,
  time: hudState()?.time ?? null,
  speedAtFlag,
  speedAfter,
  accelerated: speedAfter > speedAtFlag && speedAfter > 0,
  lap: q('.playtestHudLap')?.textContent ?? null,
  speedText: q('.playtestHudSpeed')?.textContent ?? null,
  timeText: q('.playtestHudTime')?.textContent ?? null,
};
await shot(`${prefix}-03-racing`);
await sleep(600);

// Steering has to reach the runtime as well; the kart keeps rolling while it turns.
holdKey('ArrowRight');
await sleep(1200);
releaseKey('ArrowRight');
report.steering = { speed: hudState()?.speed ?? null, time: hudState()?.time ?? null };

// ---------------------------------------------------------------- restart

const timeBeforeRestart = hudState()?.time ?? null;
releaseKey('Space');
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
await sleep(400);
report.restart = {
  timeBefore: timeBeforeRestart,
  stageAfter: hudState()?.stage ?? null,
  timeAfter: hudState()?.time ?? null,
  wentBackToIntro: hudState()?.stage === 'intro',
};

// ---------------------------------------------------------------- exit

window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
report.exited = await waitFor(() => !q('.playtestHud'), 8000);
await sleep(900);
report.after = {
  toolbar: !!q('.viewportBar'),
  outliner: !!q('.worldOutliner'),
  status: q('.uiStatusMessage')?.textContent ?? null,
  kmpOverlayPoints: mkw?.getKmpOverlay?.().points ?? null,
  playtestFlag: document.documentElement.dataset.playtest ?? null,
};
report.overlayRestored = report.after.kmpOverlayPoints === report.before.kmpOverlayPoints;
await shot(`${prefix}-04-back-in-editor`);
await sleep(400);

report.ok =
  report.menu.open && report.menu.characters > 0 && report.menu.vehicles > 0 &&
  report.running &&
  report.reachedRace &&
  report.race.accelerated &&
  report.duringSession.toolbarHidden &&
  report.restart.wentBackToIntro &&
  report.exited &&
  report.after.toolbar &&
  report.overlayRestored;

return report;
