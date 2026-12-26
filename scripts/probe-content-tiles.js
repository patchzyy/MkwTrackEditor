// Body for scripts/ui-shell-probe.mjs: object tiles render real pictures, and a selected object's
// Details header shows the same thumbnail.
//   PROBE_PORT=9516 PROBE_PROFILE=content PROBE_PREFIX=content node scripts/ui-shell-probe.mjs "http://127.0.0.1:5199/?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-content-tiles.js
const prefix = window.__probePrefix ?? 'content';
const report = {};
for (let i = 0; i < 120 && !(q('.cb') && /Loaded /.test(document.body.textContent)); i++) await sleep(500);
const treeRow = (root, label) => qa(`${root} [role="treeitem"]`).find((row) => row.textContent.trim().startsWith(label));
const pick = async (label) => {
  const row = treeRow('.cbTree', label);
  if (row) row.click();
  await sleep(800);
  for (let i = 0; i < 90 && qa('.cbGrid .cbThumb[data-state="pending"]').length > 0; i++) await sleep(500);
  return !!row;
};
await pick('Enemies');
report.enemies = qa('.cbGrid .cbTile').map((t) => `${t.querySelector('.cbTileName')?.textContent}:${t.querySelector('.cbThumb')?.dataset.state}`);
shot(`${prefix}-t1-enemies`);
await sleep(1000);
for (const folder of ['Hazards', 'Scenery', 'Effects']) {
  await pick(folder);
  report[folder] = qa('.cbGrid .cbTile').map((t) => `${t.querySelector('.cbTileName')?.textContent}:${t.querySelector('.cbThumb')?.dataset.state}`);
}
shot(`${prefix}-t2-effects`);
await sleep(1000);
await pick('Scenery');
shot(`${prefix}-t3-scenery`);
await sleep(1000);
// Select the first placed object from the Outliner.
const objectsRow = treeRow('.outliner, [class*="utliner"]', 'Objects') ?? qa('[role="treeitem"]').find((row) => !row.closest('.cbTree') && row.textContent.trim().startsWith('Objects'));
if (objectsRow) {
  objectsRow.querySelector('.uiTreeTwistyButton')?.click();
  await sleep(600);
  const rows = qa('[role="treeitem"]').filter((row) => !row.closest('.cbTree'));
  const index = rows.indexOf(objectsRow);
  const child = rows[index + 1];
  child?.click();
  report.selected = child?.textContent.trim();
}
await sleep(2500);
report.header = q('.inspectorHeader')?.textContent ?? null;
report.headerThumb = q('.inspectorHeaderMedia .cbThumb')?.dataset.state ?? null;
shot(`${prefix}-t4-details`);
await sleep(1200);
console.log(JSON.stringify(report, null, 1));
return report;
