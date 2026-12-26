// Probe body: the Model Studio's less travelled paths on the demo character: copy a look to other
// materials, every look on every material (which ones cannot fit), right-drag look, and dropping a
// model file anywhere to open it.
//
//   PROBE_PORT=9520 PROBE_PROFILE=studio2 PROBE_PREFIX=studio2 \
//     node scripts/studio-probe.mjs "http://127.0.0.1:5199/" scripts/probe-studio-extras.js
const out = {};
const prefix = window.__probePrefix ?? 'studio';
const snap = async (name) => {
  await shot(name);
  await sleep(900);
};
const ctrl = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }));
const undoAll = async () => {
  for (let i = 0; i < 60 && studio.history().undo > 0; i++) {
    ctrl('z');
    await sleep(150);
  }
};

await openStudio();
const studio = await waitForStudio();
await sleep(3500);
out.undoButton = { disabledAtStart: q('.studioHeader button[aria-label^="Undo"]')?.disabled ?? null };

// 1. Glass on one material, then copy that look to two others from the header menu.
qa('.studioRow')[1].click();
await sleep(1200);
qa('.studioRoot .lookTile').find((n) => n.textContent.trim() === 'Glass')?.click();
await sleep(1200);
out.undoButton.enabledAfterEdit = q('.studioHeader button[aria-label^="Undo"]')?.disabled === false;
q('.studioDetails .inspectorActionsButton')?.click();
await sleep(400);
const copyItem = qa('.uiMenuItem').find((n) => n.textContent.includes('Copy look'));
out.copyItem = !!copyItem;
copyItem?.click();
await sleep(600);
const boxes = qa('.studioCopyItem input');
boxes.slice(0, 2).forEach((box) => box.click());
await sleep(300);
await snap(`${prefix}-20-copy-look-dialog`);
q('[data-confirm-ok]')?.click();
await sleep(2500);
out.copy = { status: studio.status(), history: studio.history(), badges: qa('.studioRow').map((n) => n.textContent.trim()).slice(0, 6) };
await snap(`${prefix}-21-copy-look-done`);
ctrl('z');
await sleep(1200);
out.copyUndone = { history: studio.history(), badges: qa('.studioRow').map((n) => n.textContent.trim()).slice(0, 6) };
await undoAll();

// 2. Every look on every material: anything that cannot fit says so in one line.
const blocked = [];
const errors = [];
const rowCount = qa('.studioRow').length;
for (let r = 0; r < rowCount; r++) {
  qa('.studioRow')[r].click();
  await sleep(900);
  for (const title of qa('.studioRoot .lookTile').map((n) => n.textContent.trim())) {
    if (title === 'Custom') continue;
    qa('.studioRoot .lookTile').find((n) => n.textContent.trim() === title)?.click();
    await sleep(350);
    const line = q('.studioRoot .materialBlocked')?.textContent.trim();
    if (line) blocked.push({ material: qa('.studioRow')[r].textContent.trim(), title, line });
  }
  errors.push(...qa('.uiToast').map((n) => n.textContent.trim()).filter((t) => /could not|failed|error/i.test(t)));
  await undoAll();
}
out.blocked = blocked;
out.errors = [...new Set(errors)];
if (blocked.length > 0) {
  const first = blocked[0];
  qa('.studioRow').find((n) => n.textContent.trim().startsWith(first.material.replace(/(Glass|Standard|Flat|Cutout|Shiny|Glow|Light beam|Scrolling|Pulse|Two textures|Water|Solid colour)$/, '')))?.click();
  await sleep(900);
  qa('.studioRoot .lookTile').find((n) => n.textContent.trim() === first.title)?.click();
  await sleep(600);
  await snap(`${prefix}-22-look-does-not-fit`);
  await undoAll();
}
out.afterSweep = studio.history();

// 3. Right-drag looks around from where the camera is: the eye stays, the target moves.
const canvas = q('.studioCanvas');
const rect = canvas.getBoundingClientRect();
const eyeOf = (c) => [c.target[0] + c.distance * Math.cos(c.pitch) * Math.sin(c.yaw), c.target[1] + c.distance * Math.sin(c.pitch), c.target[2] + c.distance * Math.cos(c.pitch) * Math.cos(c.yaw)];
const cam0 = studio.camera();
const at = (x, y) => ({ bubbles: true, clientX: rect.left + x, clientY: rect.top + y, pointerId: 7, button: 2, buttons: 2 });
canvas.dispatchEvent(new PointerEvent('pointerdown', at(400, 300)));
canvas.dispatchEvent(new PointerEvent('pointermove', at(460, 320)));
canvas.dispatchEvent(new PointerEvent('pointerup', at(460, 320)));
const cam1 = studio.camera();
out.look = { eyeBefore: eyeOf(cam0).map(Math.round), eyeAfter: eyeOf(cam1).map(Math.round), targetMoved: cam0.target.some((v, i) => Math.abs(v - cam1.target[i]) > 1) };

// 4. Drop a model file anywhere: it opens, framed, with a material selected.
const bytes = await (await fetch('/data/MarioKartWii/Race/PreviewDummies.u8')).arrayBuffer();
const data = new DataTransfer();
data.items.add(new File([bytes], 'Dropped.u8'));
const root = q('.studioRoot');
root.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
root.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
await sleep(3500);
out.dropOpen = { document: studio.document()?.fileName, selection: studio.selection(), status: studio.status() };
return out;
