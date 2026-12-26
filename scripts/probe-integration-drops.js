// Content Browser drops on the viewport: an object, a material and a texture, each one undo step.
await sleep(2000);
const out = {};
const viewport = q('section.viewport');
const canvas = viewport.querySelector('canvas');
const rect = canvas.getBoundingClientRect();
const at = { clientX: rect.left + rect.width * 0.5, clientY: rect.top + rect.height * 0.62 };
const statusText = () => q('.uiStatusBar')?.innerText.split('\n')[0] ?? '';
const pickedMaterial = () => mkw.surface.pickAt(at.clientX, at.clientY)?.materialName;
const things = () => q('[data-stat="entities"] .uiStatusStatValue')?.textContent;
const press = (key, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: !!extra.ctrl, bubbles: true, cancelable: true }));
const openFolder = async (label) => {
  const scroller = q('.cbTree');
  for (let y = 0; y < 4000; y += 120) {
    scroller.scrollTop = y;
    await sleep(80);
    const node = qa('.cbTree [role="treeitem"]').find((n) => n.textContent.trim().replace(/\d+$/, '') === label);
    if (node) {
      node.click();
      await sleep(2500);
      return node.textContent.trim();
    }
  }
  return false;
};
const dragTile = async (selector) => {
  const tile = q(selector);
  if (!tile) return null;
  const dt = new DataTransfer();
  tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
  return { dt, name: tile.textContent.trim().slice(0, 40) };
};
const dropOn = async (dt) => {
  for (let i = 0; i < 3; i++) {
    viewport.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
    await sleep(80);
  }
  await sleep(200);
  out.hoverDuringDrag = mkw.surface.hovered()?.materialName ?? null;
  viewport.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
};

out.surfaceUnderCursor = (() => {
  const pick = mkw.surface.pickAt(at.clientX, at.clientY);
  return pick ? `${pick.kind} ${pick.modelName}/${pick.materialName} #${pick.drawOpIndex}` : null;
})();

// Object
out.objectsFolder = await openFolder('Objects');
const thingsBefore = things();
const obj = await dragTile('[data-entry-id^="object:"]');
out.objectTile = obj?.name;
if (obj) await dropOn(obj.dt);
await sleep(800);
out.objectDrop = { before: thingsBefore, after: things(), status: statusText().slice(0, 100) };
await shot('integration-drop-01-object');
press('z', { ctrl: true });
await sleep(600);
out.objectUndo = things();

// Material
out.materialsFolder = await openFolder('Materials');
const mat = await dragTile('[data-entry-id^="material:"]:nth-of-type(3)') ?? (await dragTile('[data-entry-id^="material:"]'));
out.materialTile = mat?.name;
out.materialPayload = mat?.dt.getData('application/mkw-material');
if (mat) await dropOn(mat.dt);
await sleep(2500);
out.materialStatus = statusText();
out.materialAfterDrop = pickedMaterial();
await shot('integration-drop-02-material');
press('z', { ctrl: true });
await sleep(2500);
out.materialUndoStatus = statusText().slice(0, 120);
out.materialAfterUndo = pickedMaterial();

// Texture
out.texturesFolder = await openFolder('Textures');
const tex = await dragTile('[data-entry-id^="texture:"]:nth-of-type(5)') ?? (await dragTile('[data-entry-id^="texture:"]'));
out.textureTile = tex?.name;
if (tex) await dropOn(tex.dt);
await sleep(3500);
out.textureStatus = statusText();
out.textureAfterDrop = q('.materialQuick .textureCard')?.innerText.slice(0, 120);
await shot('integration-drop-03-texture');
press('z', { ctrl: true });
await sleep(3500);
await shot('integration-drop-04-texture-undone');
return out;
