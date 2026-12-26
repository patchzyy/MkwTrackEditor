// One selection across kinds: Outliner select, F focus, Ctrl-add a mesh (mixed Details), H / Alt+H,
// the Track settings row, and undo restoring the selection.
await sleep(1500);
const tree = q('.worldOutliner');
const out = {};
const press = (key, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, code: extra.code, ctrlKey: !!extra.ctrl, altKey: !!extra.alt, shiftKey: !!extra.shift, bubbles: true, cancelable: true }));
const header = () => q('.inspectorHeader, .detailsHeader')?.textContent?.trim().slice(0, 120) ?? null;
const expandRow = async (row) => {
  if (row && row.getAttribute('aria-expanded') === 'false') row.querySelector('.worldOutlinerTwisty button')?.click();
  await sleep(300);
};
const expand = async (cat) => {
  await expandRow(tree.querySelector(`[data-outliner-id="cat:${cat}"]`));
  // Then the first folder inside it, so leaf rows are rendered.
  const rows = [...tree.querySelectorAll('[role="treeitem"]')];
  const start = rows.findIndex((n) => n.getAttribute('data-outliner-id') === `cat:${cat}`);
  const child = rows.slice(start + 1).find((n) => n.getAttribute('aria-expanded') !== null);
  if (child && Number(child.getAttribute('aria-level')) > 1) await expandRow(child);
};
const footer = () => q('.worldOutlinerFooter, .worldOutlinerStatus')?.textContent ?? [...qa('.worldOutliner *')].map((n) => n.textContent).find((t) => /items \(/.test(t ?? '') && (t ?? '').length < 60);
const click = (node, extra = {}) => node?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: !!extra.ctrl, shiftKey: !!extra.shift }));
const dbl = (node) => node?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

await expand('objects');
const gobj = tree.querySelector('[data-outliner-id^="GOBJ-"]');
out.gobjLabel = gobj?.textContent?.trim();
out.gobjId = gobj?.getAttribute('data-outliner-id');
out.firstIds = [...tree.querySelectorAll('[data-outliner-id]')].slice(0, 8).map((n) => n.getAttribute('data-outliner-id'));
click(gobj);
await sleep(600);
out.afterObjectHeader = header();
out.afterObjectFooter = footer();
const before = mkw.getCameraMatrix();
press('f');
await sleep(1200);
const after = mkw.getCameraMatrix();
out.focusMovedCamera = JSON.stringify(before) !== JSON.stringify(after);
await shot('integration-sel-01-object-focused');

const search = (text) => {
  const input = tree.querySelector('input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
search('Lightmap');
await sleep(600);
const meshRow = tree.querySelector('[data-outliner-id^="mesh:"]');
out.meshRowLabel = meshRow?.textContent?.trim();
click(meshRow, { ctrl: true });
await sleep(700);
out.mixedHeader = header();
out.mixedFooter = footer();
out.mixedDetails = !!q('.mixedSelectionDetails');
out.statusSelected = [...qa('.statusBar *')].map((n) => n.textContent).find((t) => /object|mesh/.test(t ?? '')) ?? null;
await shot('integration-sel-02-mixed');
search('');
await sleep(300);
// Undo of a move restores the mixed selection.
const moveInput = q('.mixedSelectionDetails .vectorInputs input');
out.centerBefore = moveInput?.value;
if (moveInput) {
  moveInput.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(moveInput, String(Number(moveInput.value) + 500));
  moveInput.dispatchEvent(new Event('input', { bubbles: true }));
  moveInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  moveInput.blur();
  await sleep(500);
  out.centerAfter = q('.mixedSelectionDetails .vectorInputs input')?.value;
  out.statusAfterMove = document.body.textContent.match(/Moved [^.]*\./)?.[0] ?? null;
  await shot('integration-sel-02b-moved');
  out.historyUndo = [...qa('button')].find((b) => b.textContent.trim() === 'Edit') && true;
  q('.worldOutliner')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  press('Escape');
  await sleep(300);
  out.footerAfterEsc = footer();
  press('z', { ctrl: true });
  await sleep(600);
  out.footerAfterUndo = footer();
  out.headerAfterUndo = header();
}

press('f');
await sleep(1200);
await shot('integration-sel-03-mixed-focused');

press('h');
await sleep(600);
out.hiddenAfterH = tree.querySelectorAll('.worldOutlinerRow.is-hidden, [data-hidden="true"]').length;
out.statusAfterH = q('.statusBar')?.textContent?.slice(0, 200);
await shot('integration-sel-04-hidden');
press('h', { alt: true, code: 'KeyH' });
await sleep(600);
out.hiddenAfterAltH = tree.querySelectorAll('.worldOutlinerRow.is-hidden, [data-hidden="true"]').length;

// Track settings row opens World on that category.
const settingsRow = q('.worldOutlinerPinned');
out.trackSettingsRow = settingsRow?.textContent?.trim();
settingsRow?.click();
await sleep(800);
out.worldTabActive = !!q('[role="tab"][aria-selected="true"]') && q('[role="tab"][aria-selected="true"]').textContent;
out.trackSettingsVisible = [...qa('.detailsCategory, [data-category]')].some((n) => /Track settings/.test(n.textContent ?? ''));
await shot('integration-sel-05-track-settings');
return out;
