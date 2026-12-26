// Probe body for scripts/studio-probe.mjs: the material Details in the Model Studio, on the demo
// character. Shows the simple Details, applies a look, recolours, and opens the shader graph.
const out = {};
const snap = async (name) => {
  await shot(`material-studio-${name}`);
  await sleep(600);
};
const windowMenu = q('.shellMenuTitle[data-menu="window"]') ?? qa('.shellMenuTitle').find((n) => n.textContent.trim() === 'Window');
windowMenu?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
await sleep(300);
qa('.uiMenuItem').find((n) => n.textContent.trim().startsWith('Model Studio'))?.click();
for (let i = 0; i < 80 && !window.__mkwStudio; i++) await sleep(250);
if (!window.__mkwStudio.document()) await window.__mkwStudio.openDemo?.();
const studio = await waitForStudio();
for (let i = 0; i < 80 && !q('.studioDetails .lookTile'); i++) await sleep(250);
await sleep(1500);
out.selection = studio.selection();
out.header = q('.studioDetails .inspectorHeader')?.innerText ?? null;
out.categories = qa('.studioDetails .detailsCategoryName').map((n) => n.textContent);
await snap('1-details');

q('.studioDetails .lookTile[data-look="shiny"]')?.click();
await sleep(2500);
out.afterShiny = qa('.studioDetails .lookTile.is-active').map((n) => n.textContent);
out.history = studio.history?.();
out.blocked = q('.studioDetails .materialBlocked')?.innerText ?? null;
out.appearance = q('.studioDetails [data-category="Appearance"]')?.innerText ?? null;
await snap('2-shiny');

const editGraph = [...qa('.studioDetails button')].find((n) => n.textContent.trim() === 'Edit shader graph')
  ?? [...qa('button')].find((n) => n.textContent.trim() === 'Shader graph');
editGraph?.click();
out.graphOpened = Boolean(editGraph);
await sleep(1500);
out.nodes = qa('.graphNode, .materialGraphNode, [data-node-id]').length;
await sleep(2000);
await snap('3-graph');

q('.materialStatsButton')?.click();
await sleep(800);
out.stats = q('.materialStats')?.innerText ?? null;
await snap('4-stats');
q('.materialStatsButton')?.click();
await sleep(300);

const stepsToggle = qa('.materialDockTools button').find((n) => /compiled steps|steps the graph/i.test(n.getAttribute('aria-label') ?? n.title ?? ''));
stepsToggle?.click();
out.stepsToggle = Boolean(stepsToggle);
await sleep(1200);
out.stepsShown = Boolean(q('.materialDockStages'));
await snap('5-steps');
stepsToggle?.click();
out.status = studio.status();
return out;
