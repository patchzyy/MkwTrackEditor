// Body for scripts/viewport-dev-probe.mjs. Game view should hide every helper and restore them on exit.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { frameOpeningShot } = await import('/scripts/editor-probe-helpers.js');
await frameOpeningShot(mkw);
const toggle = async () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
  await sleep(600);
};
if (document.querySelector('.viewportGameViewBadge')) await toggle();
const editor = mkw.getKmpOverlay();
await shot('kmp-editor-overlay');
await sleep(1000);
await toggle();
const game = mkw.getKmpOverlay();
await shot('kmp-game-view');
await sleep(1000);
await toggle();
const restored = mkw.getKmpOverlay();
const counts = ['points', 'lines', 'checkpointWalls', 'areaVolumes', 'objectBounds', 'routeDeviationSegments'];
return {
  editor, game, restored,
  helpersHidden: editor.points > 0 && counts.every((key) => game[key] === 0),
  helpersRestored: counts.every((key) => editor[key] === restored[key]),
};
