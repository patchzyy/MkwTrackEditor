const prev = localStorage.getItem('sweepLog');
if (prev) return { previousRunDiedAt: prev.split('\n').slice(-6) };
const log = (m) => localStorage.setItem('sweepLog', (localStorage.getItem('sweepLog') ?? '') + '\n' + m);
const ctrl = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }));
await openStudio();
const studio = await waitForStudio();
await sleep(3500);
const undoAll = async () => {
  for (let i = 0; i < 60 && studio.history().undo > 0; i++) {
    ctrl('z');
    await sleep(150);
  }
};
const blocked = [];
const rowCount = qa('.studioRow').length;
for (let r = 0; r < rowCount; r++) {
  qa('.studioRow')[r].click();
  await sleep(900);
  for (const title of qa('.studioRoot .lookTile').map((n) => n.textContent.trim())) {
    if (title === 'Custom') continue;
    log(`row ${r} ${qa('.studioRow')[r].textContent.trim()} look ${title}`);
    qa('.studioRoot .lookTile').find((n) => n.textContent.trim() === title)?.click();
    await sleep(350);
    const line = q('.studioRoot .materialBlocked')?.textContent.trim();
    if (line) blocked.push({ r, title, line });
  }
  log(`undo row ${r}`);
  await undoAll();
}
localStorage.removeItem('sweepLog');
return { blocked, history: studio.history() };
