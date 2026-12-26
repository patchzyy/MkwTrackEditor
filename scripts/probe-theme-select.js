// THEME stream: open a Select's option list and hover a button for its tooltip.
await sleep(800);
const select = q('.uiSelectField');
const r = select.getBoundingClientRect();
window.__themeShots.push(`click:${Math.round(r.x + 30)},${Math.round(r.y + r.height / 2)}`);
await sleep(900);
await shot('theme-gallery-select');
return { appearance: getComputedStyle(select).appearance, open: select.matches(':open') };
