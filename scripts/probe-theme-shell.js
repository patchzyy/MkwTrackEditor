// THEME stream: the shell as it stands, an open menu, and a selection if the API is there.
await sleep(1500);
await shot('theme-01-shell');
const info = { hasViewport: !!mkw };
const fileButton = qa('button').find((b) => /^File/.test(b.textContent.trim()));
if (fileButton) {
  fileButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  await sleep(500);
  await shot('theme-03-menu');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await sleep(300);
}
const { selectRow } = await import('/scripts/editor-probe-helpers.js');
const firstRow = await selectRow('object', 'GOBJ-');
if (firstRow) {
  await sleep(900);
  await shot('theme-02-selected');
}
info.buttons = qa('button').length;
return info;
