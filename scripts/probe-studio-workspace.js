// Probe body: the Model Studio workspace on the demo character, the way a user drives it.
//
//   PROBE_PORT=9520 PROBE_PROFILE=studio2 PROBE_PREFIX=studio2 \
//     node scripts/studio-probe.mjs "http://127.0.0.1:5199/" scripts/probe-studio-workspace.js
const out = {};
const prefix = window.__probePrefix ?? 'studio';
const snap = async (name) => {
  await shot(name);
  await sleep(900);
};
const tab = (label) => qa('.studioLeft [role="tab"]').find((n) => n.textContent.trim().startsWith(label))?.click();
const ctrl = (key, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, ...extra }));

function checkerFile(name, size, a, b) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cell = size / 8;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    ctx.fillStyle = (x + y) % 2 ? a : b;
    ctx.fillRect(x * cell, y * cell, cell, cell);
  }
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(new File([blob], name, { type: 'image/png' })), 'image/png'));
}

function drop(target, file, point) {
  const data = new DataTransfer();
  data.items.add(file);
  const init = { bubbles: true, cancelable: true, dataTransfer: data, ...(point ?? {}) };
  target.dispatchEvent(new DragEvent('dragenter', init));
  target.dispatchEvent(new DragEvent('dragover', init));
  target.dispatchEvent(new DragEvent('drop', init));
}

await openStudio();
const studio = await waitForStudio();
await sleep(4000);
const original = studio.exportBytes();

// 1. Just opened: a material is selected, the graph is closed, no help text.
out.opened = {
  selection: studio.selection(),
  graphOpen: !!q('.materialDock'),
  transport: !!q('.studioTransport'),
  tabs: qa('.studioLeft [role="tab"]').map((n) => n.textContent.trim()),
  groups: qa('.studioGroupLabel').map((n) => n.textContent.trim()),
  badges: qa('.studioRow').slice(0, 8).map((n) => n.textContent.trim()),
  hiddenParts: q('.studioHiddenToggle')?.textContent.trim() ?? null,
  header: q('.studioHeader')?.innerText.replace(/\s+/g, ' ') ?? null,
};
await snap(`${prefix}-01-demo-opened`);

// 2. Pick a material, apply a look from the gallery, then one Ctrl+Z puts it back.
const rows = qa('.studioRow');
rows[Math.min(1, rows.length - 1)]?.click();
await sleep(1500);
out.picked = studio.selection();
const before = { history: studio.history().undo, export: studio.exportBytes().hash, look: q('.lookTile.is-active')?.textContent.trim() ?? null };
const glass = qa('.lookTile').find((n) => n.textContent.trim() === 'Glass');
glass?.click();
await sleep(1500);
out.look = {
  before,
  after: { history: studio.history().undo, label: studio.history().undoLabel, look: q('.lookTile.is-active')?.textContent.trim() ?? null, status: studio.status() },
  toasts: qa('.uiToast').map((n) => n.textContent.trim()),
};
await snap(`${prefix}-02-look-applied`);
ctrl('z');
await sleep(1500);
out.lookUndone = { history: studio.history().undo, look: q('.lookTile.is-active')?.textContent.trim() ?? null, sameBytes: studio.exportBytes().hash === before.export };
await snap(`${prefix}-03-look-undone`);

// 3. Every look on this material: which ones cannot fit, and what Details says then.
const blocked = [];
for (const title of qa('.lookTile').map((n) => n.textContent.trim())) {
  if (title === 'Custom') continue;
  const tile = qa('.lookTile').find((n) => n.textContent.trim() === title);
  tile?.click();
  await sleep(500);
  const line = q('.materialBlocked')?.textContent.trim();
  if (line) blocked.push({ title, line });
}
out.blocked = blocked;
out.warningToasts = qa('.uiToast').map((n) => n.textContent.trim()).filter((t) => /unused|no longer fits/.test(t));
while (studio.history().undo > 0) {
  ctrl('z');
  await sleep(250);
}
await sleep(600);

// 4. Textures: pick one, its details never open the graph; replace it in place by dropping an image.
tab('Textures');
await sleep(600);
const cards = qa('.studioTextureCard');
const card = cards[0];
card?.click();
await sleep(600);
out.textureDetails = {
  shown: !!q('.studioTextureDetails'),
  graph: !!q('.materialDock'),
  usedBy: qa('.studioUsedBy button').map((n) => n.textContent.trim()),
  header: q('.studioTextureDetails .studioDetailsHeaderText')?.innerText.replace(/\s+/g, ' ') ?? null,
};
const pink = await checkerFile('pink.png', 64, '#ff2a6d', '#05d9e8');
drop(card, pink);
await sleep(1500);
out.textureDrop = { status: studio.status(), history: studio.history().undoLabel };
await snap(`${prefix}-04-texture-replaced`);

// 5. Drop an image on a part in the viewport: that part's main texture is replaced.
const canvas = q('.studioCanvas');
const rect = canvas.getBoundingClientRect();
const green = await checkerFile('green.png', 64, '#2bd45a', '#111111');
drop(q('.studioViewportWrap'), green, { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
await sleep(1500);
out.viewportDrop = { status: studio.status(), selection: studio.selection(), history: studio.history().undoLabel };
await snap(`${prefix}-05-image-dropped-on-part`);

// 6. Switch skeletal clips from the transport dropdown: one clip on, and the pose changes.
tab('Animations');
await sleep(500);
const select = q('.studioTransportClip select');
const options = select ? [...select.options].map((o) => o.value).filter(Boolean) : [];
studio.setTransport({ playing: false, frame: 12 });
await sleep(300);
const poseBefore = studio.poseSignature();
const next = options.find((value) => value !== select.value && /run|jump|win|lose/i.test(value)) ?? options.find((value) => value !== select.value);
if (select && next) {
  select.value = next;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
await sleep(300);
studio.setTransport({ playing: false, frame: 12 });
await sleep(400);
out.clip = {
  to: next,
  enabledClips: studio.archives().flatMap((a) => a.animations.filter((x) => x.kind === 'chr0' && x.enabled).map((x) => `${a.archivePath}|${x.name}`)),
  poseBefore,
  poseAfter: studio.poseSignature(),
};
studio.setTransport({ playing: true });
await sleep(800);
await snap(`${prefix}-06-clip-switched`);

// 7. The shader graph splits the centre when asked for, and closes again.
tab('Materials');
await sleep(300);
clickText('Shader graph');
await sleep(2000);
out.graph = { open: !!q('.materialDock'), undoButtons: qa('.materialDock button[aria-label^="Undo"], .materialDock button[aria-label^="Redo"]').length };
await snap(`${prefix}-07-graph-open`);
clickText('Shader graph');
await sleep(700);
out.graph.closed = !q('.materialDock');

// 8. Undo everything with Ctrl+Z: the export is the file as opened.
for (let i = 0; i < 20 && studio.history().undo > 0; i++) {
  ctrl('z');
  await sleep(300);
}
out.undoAll = { history: studio.history(), restored: studio.exportBytes().hash === original.hash };
await sleep(600);
await snap(`${prefix}-08-all-undone`);
return out;
