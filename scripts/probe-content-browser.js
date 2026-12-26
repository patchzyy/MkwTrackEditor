// Body for scripts/ui-shell-probe.mjs: opens the Content Browser and walks its folders.
//   PROBE_PORT=9516 PROBE_PROFILE=content PROBE_PREFIX=content node scripts/ui-shell-probe.mjs "http://127.0.0.1:5199/?track=/dev-tracks/Z0.szs" scripts/probe-content-browser.js

const prefix = window.__probePrefix ?? 'content';
const report = {};
for (let i = 0; i < 90 && !q('.cb'); i++) {
  // The shell may fold the drawer; open the Content Browser tab when there is one.
  const tab = q('[data-drawer-tab="content"]');
  if (tab && !q('.cb') && i % 10 === 5) tab.click();
  await sleep(500);
}
report.mounted = !!q('.cb');
const treeRow = (label) => qa('.cbTree [role="treeitem"], .cbTree .uiTreeRow').find((row) => row.textContent.trim().startsWith(label));
const scrollTree = (to) => qa('.cbTree, .cbTree *').forEach((el) => { if (el.scrollHeight > el.clientHeight + 4) el.scrollTop = to; });
const pick = async (label) => {
  qa('.cbTile').forEach((t) => t.dispatchEvent(new MouseEvent('mouseleave')));
  scrollTree(0);
  await sleep(200);
  let row = treeRow(label);
  if (!row) { scrollTree(100000); await sleep(300); row = treeRow(label); }
  if (row) row.click();
  await sleep(1500);
  return !!row;
};

for (let i = 0; i < 120 && !/Loaded /.test(document.body.textContent); i++) await sleep(500);
await pick('Objects');
// Let the shared object previews render.
for (let i = 0; i < 120; i++) {
  if (qa('.cbGrid .cbThumb[data-state="pending"]').length === 0 && qa('.cbGrid .cbTile').length > 0) break;
  await sleep(500);
}
report.objects = { tiles: qa('.cbGrid .cbTile').length, images: qa('.cbGrid .cbThumb[data-state="image"]').length, icons: qa('.cbGrid .cbThumb[data-state="icon"]').length };
shot(`${prefix}-1-objects`);
await sleep(1200);

await pick('Effects');
shot(`${prefix}-2-effects`);
await sleep(1200);
await pick('Enemies');
await sleep(1200);

// Hover a tile for the tooltip card.
const tile = qa('.cbGrid .cbTile')[0];
if (tile) {
  tile.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  tile.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
}
await sleep(900);
report.tooltip = q('.cbTooltip')?.textContent ?? null;
shot(`${prefix}-3-tooltip`);
await sleep(1200);

await pick('Materials');
for (let i = 0; i < 30 && qa('.cbGrid .cbTile').length === 0; i++) await sleep(500);
await sleep(2500);
report.materials = qa('.cbGrid .cbTile').length;
shot(`${prefix}-4-materials`);
await sleep(1200);

await pick('Models');
await sleep(3000);
report.models = qa('.cbGrid .cbTile').length;
shot(`${prefix}-5-models`);
await sleep(1200);

const input = q('.cbSearch input');
if (input) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'tree');
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
await sleep(1500);
report.search = qa('.cbGrid .cbTile .cbTileName').map((n) => n.textContent).slice(0, 30);
shot(`${prefix}-6-search`);
await sleep(1200);
// Clear the search, then Add > Object... must bring the Objects folder back.
const clear = q('.cbSearchClear');
if (clear) clear.click();
await pick('Materials');
const addButton = qa('button').find((b) => b.textContent.trim() === 'Add');
if (addButton) {
  addButton.click();
  await sleep(400);
  const item = qa('[role="menuitem"]').find((el) => el.textContent.includes('Object'));
  if (item) item.click();
}
await sleep(1200);
report.afterAddObject = qa('.cbCrumbs li').map((li) => li.textContent.trim()).join(' > ');

await pick('Enemies');
await sleep(2000);
const first = qa('.cbGrid .cbTile')[0];
if (first) {
  const r = first.getBoundingClientRect();
  first.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 40, clientY: r.top + 40 }));
}
await sleep(800);
report.contextMenu = qa('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]').map((el) => el.textContent.trim());
shot(`${prefix}-7-context`);
await sleep(1200);
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
console.log(JSON.stringify(report, null, 1));
return report;
