// Probe body for scripts/ui-shell-probe.mjs: the Unreal-style viewport. Takes screenshots of the
// editor view, several kinds of selection, the toolbar menus, an orthographic view and Game view.
//
//   PROBE_PREFIX=viewport-z0 node scripts/ui-shell-probe.mjs "<url>?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-viewport-unreal.js

const prefix = window.__probePrefix;
const canvas = q('.viewport canvas');
const rect = canvas.getBoundingClientRect();
const results = {};

const pointer = (type, x, y, button = 0, extra = {}) =>
  canvas.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button,
    buttons: type === 'pointerup' ? 0 : 1 << (button === 1 ? 2 : button === 2 ? 1 : 0),
    pointerId: 1, pointerType: 'mouse', isPrimary: true, ...extra,
  }));
const click = async (x, y, extra = {}) => {
  pointer('pointerdown', x, y, 0, extra);
  await sleep(30);
  pointer('pointerup', x, y, 0, extra);
  await sleep(400);
};
const frame = async () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true }));
  await sleep(1200);
};
const home = mkw.getCameraMatrix();
// The harness captures queued shots from Node a little later; wait so the page does not move on first.
const snap = async (name) => {
  await shot(name);
  await sleep(1500);
};
const selectionLabel = () => q('.selectionHud')?.textContent ?? null;

// Every marker under a coarse grid, one per section.
const handles = new Map();
for (let fy = 0.1; fy <= 0.92; fy += 0.025) {
  for (let fx = 0.04; fx <= 0.96; fx += 0.0125) {
    const x = Math.round(rect.left + rect.width * fx), y = Math.round(rect.top + rect.height * fy);
    const pick = mkw.pickHandleAt(x, y);
    if (pick?.kind !== 'point') continue;
    const section = pick.id.split('-')[0];
    if (!handles.has(section)) handles.set(section, { x, y, id: pick.id });
  }
}
results.sections = [...handles.keys()];

await sleep(800);
await snap(`${prefix}-editor`);

for (const section of ['CKPT', 'ENPT', 'ITPT', 'JGPT', 'GOBJ', 'AREA', 'CAME', 'KTPT']) {
  const handle = handles.get(section);
  if (!handle) continue;
  // Drop the previous selection so its gizmo cannot sit on top of the next marker.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  await sleep(300);
  await click(handle.x, handle.y);
  results[section] = { id: handle.id, label: selectionLabel() };
  await frame();
  await snap(`${prefix}-select-${section.toLowerCase()}`);
  mkw.setCameraMatrix(home);
  await sleep(300);
}

// A plain click on the track picks a mesh.
let meshSpot = null;
for (let fy = 0.55; fy <= 0.9 && !meshSpot; fy += 0.05) {
  for (let fx = 0.3; fx <= 0.7 && !meshSpot; fx += 0.05) {
    const x = Math.round(rect.left + rect.width * fx), y = Math.round(rect.top + rect.height * fy);
    if (!mkw.pickHandleAt(x, y) && mkw.pickMeshAt(x, y)) meshSpot = [x, y];
  }
}
if (meshSpot) {
  await click(meshSpot[0], meshSpot[1]);
  results.mesh = { selected: mkw.getSelectedMesh().map((entry) => entry.label), label: selectionLabel() };
  await snap(`${prefix}-select-mesh`);
}

// Toolbar menus.
const openMenu = async (label) => {
  const button = qa('.viewportBar button').find((node) => node.textContent.trim().startsWith(label));
  button?.click();
  await sleep(250);
  return !!button;
};
results.litMenu = await openMenu('Lit');
await snap(`${prefix}-menu-lit`);
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await sleep(150);
results.showMenu = await openMenu('Show');
await snap(`${prefix}-menu-show`);
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await sleep(150);
results.viewMenu = await openMenu('Perspective');
await snap(`${prefix}-menu-view`);
results.top = clickText('Top', '.viewportBar [role="menuitemradio"]');
await sleep(1200);
await snap(`${prefix}-top`);
await openMenu('Top');
clickText('Perspective', '.viewportBar [role="menuitemradio"]');
await sleep(800);

// Game view.
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
await sleep(800);
results.gameViewBadge = !!q('.viewportGameViewBadge');
await snap(`${prefix}-gameview`);
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
await sleep(400);

return results;
