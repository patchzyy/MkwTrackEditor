// Body for scripts/viewport-input-probe.mjs: one world, real mouse input. A click on the track
// selects a mesh piece, a right-click opens the context menu, G toggles Game view, and an Outliner
// row selects an object.
const out = {};
const rect = await evaluate('window.__canvasRect()');
const at = (fx, fy) => [rect.left + rect.width * fx, rect.top + rect.height * fy];
const details = () => evaluate(`(() => { const p = document.querySelector('[data-side-panel="details"]'); return p ? p.innerText.slice(0, 160) : null; })()`);
for (let i = 0; i < 40 && !(await evaluate('Boolean(window.__mkwViewport?.surface)')); i++) await sleep(500);
await sleep(1500);

// Find a point that hits the track model.
const hit = await evaluate(`(() => {
  const r = window.__canvasRect();
  for (let y = 0.35; y <= 0.75; y += 0.05) for (let x = 0.3; x <= 0.7; x += 0.05) {
    const pick = window.__mkwViewport?.surface?.pickAt?.(r.left + r.width * x, r.top + r.height * y);
    if (pick && pick.kind === 'course') return [x, y];
  }
  return null;
})()`);
out.meshHit = hit;
const [mx, my] = hit ? at(hit[0], hit[1]) : at(0.5, 0.5);
await mouse.click(mx, my);
await sleep(900);
out.afterMeshClick = await details();
await shot('editor-6-mesh-selected');

await mouse.click(mx, my, { button: 'right' });
await sleep(600);
out.contextMenu = await evaluate(`[...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] [role="menuitemcheckbox"]')].map((n) => n.textContent.trim()).slice(0, 12)`);
await shot('editor-7-context-menu');
await key('Escape');
await sleep(300);

await key('g');
await sleep(800);
await shot('editor-8-game-view');
await key('g');
await sleep(500);

// An object from the Outliner.
await evaluate(`(() => {
  const folder = [...document.querySelectorAll('.worldOutlinerRow.is-category')].find((n) => /Objects/.test(n.textContent));
  folder?.querySelector('.worldOutlinerTwisty button')?.click();
})()`);
await sleep(400);
out.objectRow = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('.worldOutlinerRow')].filter((n) => !n.classList.contains('is-folder'));
  const row = rows[0];
  row?.click();
  return row ? row.textContent.trim() : null;
})()`);
await sleep(900);
out.afterObject = await details();
await shot('editor-9-object-selected');
return out;
