// Body for scripts/ui-shell-probe.mjs: restart a playtest early in the intro and check the race
// still reaches the flag.
const stage = () => q('[data-playtest-stage]')?.dataset.playtestStage ?? null;
const errors = [];
window.addEventListener('error', (event) => errors.push(String(event.message)));
const out = { samples: [] };
const play = qa('button').find((n) => n.textContent.trim() === 'Play');
play.click();
const t0 = performance.now();
while (performance.now() - t0 < 30000 && (!stage() || stage() === 'loading')) await sleep(20);
out.startedMs = Math.round(performance.now() - t0);
await sleep(Number(/delay=(\d+)/.exec(location.hash)?.[1] ?? 50));
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true, cancelable: true }));
window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true, cancelable: true }));
let frames = 0;
const counter = () => { frames++; if (performance.now() - t0 < 40000) requestAnimationFrame(counter); };
requestAnimationFrame(counter);
for (let i = 0; i < 24; i++) {
  await sleep(500);
  const d = window.__mkwPlaytestDebug?.();
  out.samples.push([Math.round(performance.now() - t0), stage(), d?.clip, d?.pos?.join(','), frames, q('[data-playtest-time]')?.dataset.playtestTime]);
  if (stage() === 'race' && i > 2) break;
}
await shot(`${window.__probePrefix ?? 'playtest'}-restart-early`);
await sleep(600);
out.errors = errors;
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
await sleep(400);
return out;
