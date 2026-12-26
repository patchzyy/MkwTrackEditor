// Body for scripts/ui-shell-probe.mjs. Proves drag-to-place still works from the rebuilt
// content browser: drags an object tile and a track-data tile onto the viewport and checks
// the track gained the matching record.
//
//   node scripts/ui-shell-probe.mjs "http://127.0.0.1:5188/?track=/dev-tracks/Z0.szs" scripts/probe-browser-drag.js

const out = {};

const { openFolder } = await import('/scripts/editor-probe-helpers.js');

/** Runs a full HTML5 drag from a tile to the middle of the viewport canvas. */
function dragTileToViewport(tile) {
  const canvas = document.querySelector('.viewport canvas');
  const rect = canvas.getBoundingClientRect();
  const x = Math.round(rect.left + rect.width / 2);
  const y = Math.round(rect.top + rect.height / 2);
  const dataTransfer = new DataTransfer();
  const fire = (target, type, extra = {}) =>
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: y, ...extra }));
  fire(tile, 'dragstart');
  fire(canvas, 'dragover');
  fire(canvas, 'drop');
  fire(tile, 'dragend');
  return { types: [...dataTransfer.types], x, y };
}

const count = (section) => window.__mkwTrackDocument.kmp.entities.filter((entity) => entity.section === section).length;
const records = () => ({ objects: count('GOBJ'), respawns: count('JGPT') });
out.before = records();

// ---------------------------------------------------------------- an object

if (!await openFolder('Objects')) return { ...out, error: 'Objects folder missing' };
await sleep(1500);
const objectTile = q('.cbTile[data-type="object"][draggable="true"]');
out.objectTile = objectTile?.querySelector('.cbTileName')?.textContent ?? null;
out.objectDrag = objectTile ? dragTileToViewport(objectTile) : null;
await sleep(900);
out.afterObject = records();
out.objectPlaced = out.afterObject.objects === out.before.objects + 1;
out.statusAfterObject = q('.uiStatusMessage')?.textContent ?? null;
await shot('drag-01-object-placed');

// ---------------------------------------------------------------- a track-data point

if (!await openFolder('Track markers')) return { ...out, error: 'Track markers folder missing' };
await sleep(600);
const pointTile = qa('.cbTile[data-type="marker"][draggable="true"]').find((tile) => tile.textContent.includes('Respawn'));
out.pointTile = pointTile?.querySelector('.cbTileName')?.textContent ?? null;
out.pointDrag = pointTile ? dragTileToViewport(pointTile) : null;
await sleep(900);
out.afterPoint = records();
out.pointPlaced = out.afterPoint.respawns === out.afterObject.respawns + 1;
out.statusAfterPoint = q('.uiStatusMessage')?.textContent ?? null;
await shot('drag-02-point-placed');

// ---------------------------------------------------------------- undo puts it back

if (!out.objectPlaced || !out.pointPlaced) return { ...out, error: 'Placement failed' };
const undo = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true }));
undo();
await sleep(500);
out.afterFirstUndo = records();
undo();
await sleep(500);
out.afterUndo = records();
out.undoRestored = out.objectPlaced && out.pointPlaced &&
  out.afterFirstUndo.objects === out.afterObject.objects && out.afterFirstUndo.respawns === out.before.respawns &&
  out.afterUndo.objects === out.before.objects && out.afterUndo.respawns === out.before.respawns;
return out;
