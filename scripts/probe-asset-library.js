// Body for scripts/ui-shell-probe.mjs. Exercises "My Assets": drops a .brres file onto the
// content browser, checks the tile and its details, renames it, drags it into the viewport as
// scenery, and saves a model out of the track's own archive into the library. Run it twice: the
// second run reports what the first one left in IndexedDB (`persistedFromPreviousRun`) without
// clearing the library.
//
//   node scripts/ui-shell-probe.mjs "http://127.0.0.1:5194/?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-asset-library.js
//

const prefix = window.__probePrefix ?? 'asset-library';
const report = { prefix };
const waitFor = async (predicate, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(100);
  }
  return false;
};
const { openFolder } = await import('/scripts/editor-probe-helpers.js');
const libraryTiles = () => qa('.cbTile[data-type="library"]');
const tileLabels = () => libraryTiles().map((n) => n.querySelector('.cbTileName')?.textContent ?? '');
const status = () => q('.uiStatusMessage')?.title;
const menu = async (tile) => {
  tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  await sleep(250);
  return qa('.uiMenuItem');
};
report.libraryFolderPresent = await openFolder('My Assets');
if (!report.libraryFolderPresent) return { ...report, error: 'My Assets folder missing' };
report.persistedFromPreviousRun = tileLabels();
const originalIds = new Set(libraryTiles().map((tile) => tile.dataset.entryId));
await shot(`${prefix}-01-library`);
await sleep(1000);

const response = await fetch('/data/MarioKartWii/Race/Course/Object/kuribo.brres');
if (!response.ok) return { ...report, error: 'Missing kuribo.brres' };
const transfer = new DataTransfer();
transfer.items.add(new File([await response.arrayBuffer()], 'kuribo.brres', { type: 'application/octet-stream' }));
const browser = q('.cb');
browser.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
await sleep(150);
report.dropOverlay = !!q('.cbDropOverlay');
browser.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
const imported = () => libraryTiles().find((tile) => !originalIds.has(tile.dataset.entryId));
report.tileAppeared = await waitFor(imported);
if (!report.tileAppeared) return { ...report, error: status() };
const tile = imported();
tile.scrollIntoView();
tile.click();
await sleep(800);
report.tile = {
  label: tile.querySelector('.cbTileName')?.textContent,
  caption: tile.querySelector('.cbTileType')?.textContent,
  hasThumbnail: !!tile.querySelector('.cbThumb img'),
  draggable: tile.draggable,
  status: status(),
};
await shot(`${prefix}-02-imported`);
await sleep(1000);

const actions = await menu(tile);
report.actions = actions.map((item) => item.textContent.trim());
actions.find((item) => item.textContent.startsWith('Rename'))?.click();
await sleep(200);
const rename = q('.cbTileRename');
if (!rename) return { ...report, error: 'Rename unavailable' };
rename.value = 'Goomba (custom)';
rename.blur();
await sleep(500);
report.renamed = imported()?.querySelector('.cbTileName')?.textContent.startsWith('Goomba (custom)');
const dragTile = imported();
const before = mkw.listImportedMeshes().length;
const dragTransfer = new DataTransfer();
dragTile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dragTransfer }));
report.dragPayload = dragTransfer.getData('application/mkw-library-asset');
const canvas = q('.viewport canvas');
const rect = canvas.getBoundingClientRect();
const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.6 };
const drop = (type) => canvas.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dragTransfer, ...at }));
drop('dragover');
await sleep(150);
drop('drop');
report.placed = await waitFor(() => mkw.listImportedMeshes().length === before + 1);
report.placedStatus = status();
await shot(`${prefix}-03-placed`);
await sleep(1100);

report.trackFolder = await openFolder('Models');
const model = () => q('.cbTile[data-type="model"][data-entry-id*="course_model.brres"]') ?? q('.cbTile[data-type="model"]');
if (!report.trackFolder || !await waitFor(model)) return { ...report, error: 'No track model' };
report.trackAsset = model().querySelector('.cbTileName')?.textContent;
const save = (await menu(model())).find((item) => item.textContent.trim() === 'Save to My Assets');
save?.click();
report.savedModelToLibrary = await waitFor(() => libraryTiles().length === originalIds.size + 2, 20000);
report.libraryTiles = tileLabels();
report.saveStatus = status();
await shot(`${prefix}-04-saved-model`);
await sleep(1200);
return report;
