// Body for scripts/viewport-input-probe.mjs: click the track, then use the material quick panel in
// Details (look gallery, tint, blend) and screenshot each step.
const out = {};
for (let i = 0; i < 40 && !(await evaluate('Boolean(window.__mkwViewport?.surface)')); i++) await sleep(500);
await sleep(1500);
const rect = await evaluate('window.__canvasRect()');
const hit = await evaluate(`(() => {
  const r = window.__canvasRect();
  for (let y = 0.45; y <= 0.85; y += 0.05) for (let x = 0.3; x <= 0.7; x += 0.05) {
    const pick = window.__mkwViewport?.surface?.pickAt?.(r.left + r.width * x, r.top + r.height * y);
    if (pick && pick.kind === 'course') return [x, y];
  }
  return null;
})()`);
out.hit = hit;
const [x, y] = hit ?? [0.5, 0.6];
await mouse.click(rect.left + rect.width * x, rect.top + rect.height * y);
for (let i = 0; i < 30 && !(await evaluate(`Boolean(document.querySelector('.materialQuick .lookTile'))`)); i++) await sleep(300);
await sleep(600);
const details = `document.querySelector('[data-side-panel="details"]')`;
const scrollTo = (sel) => evaluate(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); n?.scrollIntoView({ block: 'start' }); return !!n; })()`);
out.panel = await evaluate(`(() => { const p = ${details}; return p ? p.innerText.slice(0, 600) : null; })()`);
await scrollTo('.materialQuick');
await shot(`${process.env.PROBE_PREFIX ?? 'material'}-quick-1`);
out.glow = await evaluate(`(() => { const b = document.querySelector('.materialQuick .lookTile[data-look="glow"]'); b?.click(); return !!b; })()`);
await sleep(2500);
out.afterGlow = await evaluate(`[...document.querySelectorAll('.materialQuick .lookTile.is-active')].map((n) => n.textContent)`);
out.status = await evaluate(`document.querySelector('.shellStatusBar, .statusBar')?.innerText ?? null`);
out.blocked = await evaluate(`document.querySelector('.materialBlocked')?.innerText ?? null`);
await scrollTo('.materialQuick');
await shot(`${process.env.PROBE_PREFIX ?? 'material'}-quick-2-glow`);
return out;
