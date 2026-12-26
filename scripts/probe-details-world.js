// World tab, then an empty Details and the Issues tab.
const tab = (text) => qa('[role="tab"]').find((n) => n.textContent.trim().startsWith(text));
tab('World')?.click();
await sleep(800);
await shot('details-20-world');
await sleep(500);
const world = (q('[data-side-panel="world"]') ?? q('.worldPanel'))?.innerText.replace(/\s*\n\s*/g, ' · ').slice(0, 500);
for (const bar of qa('.worldPanel .detailsCategoryBar')) if (bar.getAttribute('aria-expanded') === 'false') bar.click();
await sleep(500);
await shot('details-21-world-open');
await sleep(500);
for (const bar of qa('.worldPanel .detailsCategoryBar')) if (bar.textContent.trim() !== 'Look' && bar.getAttribute('aria-expanded') === 'true') bar.click();
tab('Details')?.click();
await sleep(300);
tab('Issues')?.click();
await sleep(600);
await shot('details-22-issues');
await sleep(500);
return { world };
