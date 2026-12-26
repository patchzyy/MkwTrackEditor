// Body for scripts/ui-shell-probe.mjs: a placed object's Details header shows its thumbnail.
const prefix = window.__probePrefix ?? 'content';
const report = {};
for (let i = 0; i < 120 && !(q('.cb') && /Loaded /.test(document.body.textContent)); i++) await sleep(500);
await sleep(1500);
const outlinerRows = () => qa('[role="treeitem"]').filter((row) => !row.closest('.cb'));
report.rows = outlinerRows().slice(0, 12).map((row) => row.textContent.trim());
const objectsRow = outlinerRows().find((row) => row.textContent.trim().startsWith('Objects'));
if (objectsRow) {
  const twisty = objectsRow.querySelector('.worldOutlinerTwisty button');
  if (twisty) twisty.click();
  else {
    objectsRow.focus();
    objectsRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  }
  await sleep(800);
  const rows = outlinerRows();
  report.after = rows.slice(0, 16).map((row) => row.textContent.trim());
  const index = rows.findIndex((row) => row.textContent.trim().startsWith('Objects'));
  report.children = rows.slice(index + 1, index + 6).map((row) => row.textContent.trim());
  const group = rows.find((row) => row.textContent.trim().startsWith('Goomba'));
  group?.querySelector('.worldOutlinerTwisty button')?.click();
  await sleep(800);
  const child = outlinerRows().find((row) => /^Goomba 1/.test(row.textContent.trim()));
  child?.click();
  report.selected = child?.textContent.trim();
}
await sleep(3000);
report.header = q('.inspectorHeader')?.textContent ?? null;
report.headerThumb = q('.inspectorHeaderMedia .cbThumb')?.dataset.state ?? null;
shot(`${prefix}-t4-details`);
await sleep(1200);
console.log(JSON.stringify(report, null, 1));
return report;
