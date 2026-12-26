// THEME stream: screenshot the primitives gallery.
await sleep(800);
await shot('theme-gallery');
return { font: getComputedStyle(document.body).fontFamily, loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.unicodeRange.slice(0, 12)) };
