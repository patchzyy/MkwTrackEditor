// Body for scripts/ui-shell-probe.mjs: start a playtest from the toolbar and report what the HUD
// and kart animator show over the first seconds.
const prefix = window.__probePrefix ?? 'playtest';
const stage = () => q('[data-playtest-stage]')?.dataset.playtestStage ?? null;
const out = { samples: [] };
const settings = q('button[aria-label="Play settings"]');
out.settings = !!settings;
settings?.click();
await sleep(400);
await shot(`${prefix}-start-01-settings`);
const manual = qa('button, [role="radio"], label').find((n) => n.textContent.trim() === 'Manual');
out.manual = manual ? manual.outerHTML.slice(0, 160) : null;
manual?.click();
await sleep(200);
settings?.click();
await sleep(300);
const play = qa('button').find((n) => n.textContent.trim() === 'Play');
const t0 = performance.now();
play.click();
for (let i = 0; i < 40; i++) {
  await sleep(250);
  const d = window.__mkwPlaytestDebug?.();
  out.samples.push([Math.round(performance.now() - t0), stage(), d?.clip, d?.frame]);
  if (i === 6) await shot(`${prefix}-start-02-intro`);
}
await shot(`${prefix}-start-03-later`);
await sleep(800);
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
await sleep(500);
return out;
