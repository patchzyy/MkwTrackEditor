// Probe body for scripts/ui-shell-probe.mjs: proves the "Refresh the viewport" command rebuilds the
// viewport from the *edited* track and keeps the camera and selection.
//
//   PROBE_PREFIX=refresh PROBE_PORT=9355 PROBE_SIZE=1600x1000 node scripts/ui-shell-probe.mjs \
//     "http://127.0.0.1:5183/?track=/dev-tracks/Z0.szs" scripts/probe-refresh-track.js
//
// The measurement is a pixel diff of the WebGL frame, taken at a fixed delay after each rebuild so
// the scene's animation clock (which restarts with the scene) is at the same phase every time:
//
//   clean rebuild vs clean rebuild  -> the noise floor, must be ~0
//   clean rebuild vs edited rebuild -> the edit, must be well above it
//
// If Refresh rebuilt from the file on disk instead of the edited document, the second number
// would be the noise floor too.
const out = {};
const frames = {};

const { setValue, openFolder } = await import('/scripts/editor-probe-helpers.js');
const key = (init) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
const statusText = () => q('.uiStatusMessage')?.title ?? '';
const rendererText = () => q('.rendererStatus')?.textContent ?? '';

async function capture(name) {
  const url = await mkw.captureFrame();
  if (!url) return null;
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  frames[name] = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return true;
}

function diff(a, b) {
  const A = frames[a];
  const B = frames[b];
  if (!A || !B) return null;
  let sum = 0;
  let changed = 0;
  let n = 0;
  for (let i = 0; i < A.length; i += 4) {
    const d = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
    sum += d / 3;
    n++;
    if (d > 24) changed++;
  }
  return { meanAbsDiff: +(sum / n).toFixed(2), changedPct: +(100 * changed / n).toFixed(2) };
}

async function waitForRefresh() {
  for (let i = 0; i < 200; i++) {
    await sleep(100);
    if (statusText().startsWith('Track refreshed') && /refreshed/i.test(rendererText())) return true;
  }
  return false;
}

async function refreshAndCapture(name) {
  q('[data-menu="file"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  await sleep(300);
  const refresh = qa('.uiMenuItem').find((item) => item.textContent.startsWith('Refresh the viewport'));
  if (!refresh || refresh.disabled) throw new Error('Refresh the viewport unavailable');
  refresh.click();
  const finished = await waitForRefresh();
  await sleep(2000);
  await capture(name);
  return finished;
}

const tint = () => q('.materialQuick input[aria-label="Tint colour"]');
const rect = q('canvas.noclipCanvas').getBoundingClientRect();
let centre;
for (const [x, y] of [[0.4, 0.6], [0.5, 0.75], [0.6, 0.7], [0.5, 0.85]]) {
  centre = { x: rect.left + rect.width * x, y: rect.top + rect.height * y };
  const pick = mkw.pickMeshAt(centre.x, centre.y);
  if (!pick) continue;
  out.pickedMaterial = pick.materialName;
  mkw.selectMeshAt(centre.x, centre.y);
  await sleep(1000);
  if (tint()) break;
}
if (!tint()) return { error: 'Could not select an editable surface' };
const tintBefore = tint().value;
const selection = () => mkw.getSelectedMesh().map((entry) => entry.label);
out.selectionBefore = selection();
await shot(`${window.__probePrefix}-01-surface`);
await sleep(1000);

// Baseline: two rebuilds of the unedited track, to measure how much two rebuilds differ at all.
out.cleanRebuild1 = await refreshAndCapture('clean1');
out.cleanRebuild2 = await refreshAndCapture('clean2');
out.noiseFloor = diff('clean1', 'clean2');

// Camera and view state as the rebuild found them.
const rayBefore = mkw.pickRay(centre.x, centre.y);

setValue(tint(), tintBefore === '#ff0066' ? '#00ff88' : '#ff0066');
await sleep(800);
out.editStatus = statusText();
out.editIsDirty = !!q('.shellUnsavedDot');
await capture('live-edit');
out.liveHotSwap = diff('clean2', 'live-edit');

out.editedRebuild = await refreshAndCapture('edited');
out.rebuiltEdit = diff('clean2', 'edited');
out.rebuiltMatchesLiveEdit = diff('live-edit', 'edited');
await shot(`${window.__probePrefix}-02-after-refresh`);

// ---------------------------------------------------------------- what the rebuild preserved

const rayAfter = mkw.pickRay(centre.x, centre.y);
const maxDelta = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
out.cameraOriginDelta = +maxDelta(rayBefore.origin, rayAfter.origin).toFixed(6);
out.cameraDirectionDelta = +maxDelta(rayBefore.direction, rayAfter.direction).toFixed(6);
out.selectionAfterRefresh = selection();
out.selectionKept = out.selectionBefore.length > 0 && JSON.stringify(out.selectionAfterRefresh) === JSON.stringify(out.selectionBefore);
out.rendererStatusAfterRefresh = rendererText();
out.statusAfterRefresh = statusText();

// ---------------------------------------------------------------- undo still works afterwards

key({ key: 'z', ctrlKey: true });
await sleep(700);
out.undoStatus = statusText();
out.tintAfterUndo = tint()?.value === tintBefore;
out.dirtyAfterUndo = !!q('.shellUnsavedDot');

// ---------------------------------------------------------------- the keyboard shortcut

key({ key: 'r', ctrlKey: true, altKey: true });
await sleep(60);
out.shortcutStartsRebuild = statusText().startsWith('Rebuilding');
out.shortcutFinished = await waitForRefresh();

// The minimap is editable through the Content Browser even though the track scene never draws it.
await openFolder('Materials');
const minimap = () => q('.cbTile[data-type="material"][data-entry-id*="map_model.brres" i]');
for (let i = 0; i < 50 && !minimap(); i++) await sleep(200);
out.minimapMaterial = minimap()?.dataset.entryId ?? null;
if (out.minimapMaterial) {
  minimap().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  for (let i = 0; i < 100 && !q('.studioRoot .lookTile'); i++) await sleep(200);
  const look = q('.studioRoot .lookTile:not(.is-active):not(:disabled)');
  if (!look) return { ...out, error: 'No editable minimap look' };
  const original = window.__mkwTrackDocument;
  look.click();
  await sleep(1200);
  clickText('Back');
  await sleep(1500);
  out.minimapEdited = window.__mkwTrackDocument !== original;
  out.minimapStatus = statusText();
  await shot(`${window.__probePrefix}-03-minimap`);
  await sleep(1000);
  if (out.minimapEdited) {
    key({ key: 'z', ctrlKey: true });
    await sleep(500);
    out.minimapUndo = window.__mkwTrackDocument === original;
  }
}
return out;
