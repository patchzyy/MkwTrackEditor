// Probe body for scripts/probe-model-ui.mjs: screenshots the KMP record inspector.
//
//   npx vite --host 127.0.0.1 --port 5181 --strictPort
//   node scripts/probe-model-ui.mjs "http://127.0.0.1:5181/?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-inspector-ux.js
//
const { selectRow } = await import('/scripts/editor-probe-helpers.js');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const prefix = new URLSearchParams(location.search).get('shotPrefix') ?? 'inspector-after';
const summary = (panel) => panel.innerText.replace(/\s*\n\s*/g, ' | ').slice(0, 400);
const report = {};
const capture = async (name) => {
  await shot(`${prefix}-${name}`);
  await sleep(1000);
};

for (const [kind, section] of [['object', 'GOBJ'], ['checkpoint', 'CKPT'], ['respawn', 'JGPT'], ['area', 'AREA'], ['camera', 'CAME']]) {
  const id = await selectRow(kind, section + '-');
  const details = document.querySelector('[data-side-panel="details"]');
  report[kind] = { id, details: id ? summary(details) : null };
  if (!id) continue;
  await capture(kind);
  if (kind !== 'object') continue;
  const advanced = details.querySelector('.isAdvanced > button[aria-expanded="false"]');
  advanced?.click();
  advanced?.scrollIntoView();
  await sleep(300);
  await capture('object-advanced');
  const menu = details.querySelector('.inspectorActionsButton');
  menu?.click();
  await sleep(300);
  report.actions = [...document.querySelectorAll('.uiMenuItemLabel')].map((item) => item.textContent);
  if (report.actions.length) {
    await capture('actions-menu');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
}
document.querySelector('.worldOutlinerPinned')?.click();
await sleep(500);
report.stage = summary(document.querySelector('[data-side-panel="world"]'));
await capture('stage');
return report;
