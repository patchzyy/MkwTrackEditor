// The level editor shell: default layout, a menu, a selection, the camera timeline and issues.
localStorage.removeItem('mkw.shell.layout.v1');
await sleep(1500);
const out = {};
out.errors = qa('.uiStatusMessage').map((n) => n.textContent);
await shot('editor-1-shell');
q('[data-menu="view"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
await sleep(400);
await shot('editor-2-view-menu');
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
await sleep(300);
qa('.worldOutlinerRow.is-category').find((n) => /Objects/.test(n.textContent))?.querySelector('.worldOutlinerTwisty button')?.click();
await sleep(400);
const row = qa('.worldOutlinerRow').find((n) => !n.classList.contains('is-category') && !n.classList.contains('is-folder'));
out.rowFound = row ? row.textContent.trim() : null;
if (row) { row.click(); await sleep(800); }
await shot('editor-3-selected');
q('[data-drawer-tab="timeline"]')?.click();
await sleep(800);
await shot('editor-4-timeline');
q('[data-drawer-tab="issues"]')?.click();
await sleep(600);
await shot('editor-5-issues');
out.sideTabs = qa('[data-side-tab]').map((n) => n.textContent);
out.drawerTabs = qa('[data-drawer-tab]').map((n) => n.textContent);
await sleep(1000);
return out;
