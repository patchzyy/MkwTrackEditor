// The World Outliner as mounted in the editor shell.
await sleep(1500);
const tree = q('.worldOutliner');
if (!tree) return { mounted: false };
const row = (id) => tree.querySelector(`[data-outliner-id="${id}"]`);
row('cat:objects')?.querySelector('.worldOutlinerTwisty button')?.click();
await sleep(300);
const first = tree.querySelector('[data-outliner-id^="GOBJ-"]');
first?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
await sleep(800);
await shot('outliner-8-app');
await sleep(600);
// Select a checkpoint as the viewport would, then check the row was revealed.
const ids = window.__mkwViewport;
return { mounted: true, rows: tree.querySelectorAll('.worldOutlinerRow').length, selected: [...tree.querySelectorAll('.worldOutlinerRow.is-selected .worldOutlinerLabel')].map((n) => n.textContent), details: q('.worldOutliner')?.parentElement?.className, viewport: !!ids };
