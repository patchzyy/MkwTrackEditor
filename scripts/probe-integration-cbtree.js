await sleep(1500);
const tree = q('.cbTree');
const scroller = tree.closest('.cbSources') ?? tree;
const seen = new Set();
for (let y = 0; y < 4000; y += 150) {
  scroller.scrollTop = y; tree.scrollTop = y;
  await sleep(120);
  for (const n of qa('.cbTree [role="treeitem"]')) seen.add(n.textContent.trim());
}
return { seen: [...seen], scrollH: scroller.scrollHeight, treeH: tree.scrollHeight, cls: scroller.className };
