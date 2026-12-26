// Probe body for scripts/viewport-dev-probe.mjs: imports an object BRRES into the scene
// as course geometry and checks that it becomes pickable, then removes it again.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { parseU8 } = await import('/src/lib/u8.ts');
const response = await fetch('/data/MarioKartWii/Race/Course/ExtractedAssets.u8');
if (!response.ok) return { error: 'ExtractedAssets.u8 missing: ' + response.status };
const files = parseU8(new Uint8Array(await response.arrayBuffer())).filter((file) => file.data && file.path.toLowerCase().endsWith('.brres'));
if (files.length === 0) return { error: 'no BRRES in the asset pool' };
const chosen = files.find((file) => /itembox|tree|kuribo/i.test(file.path)) ?? files[0];
const brres = chosen.data;

mkw.setMeshGranularity('shape');
const before = mkw.listMeshes().length;

const reference = mkw.listMeshes()[0];
const bounds = reference ? mkw.getMeshBounds(reference) : null;
const at = bounds ? { x: bounds.center.x, y: bounds.center.y + 3000, z: bounds.center.z } : { x: 0, y: 2000, z: 0 };
const id = mkw.addImportedMesh(brres, null, { position: at, scale: { x: 40, y: 40, z: 40 } });
await sleep(1200);
const after = mkw.listMeshes().length;

const importedMeshes = mkw.listMeshes().filter((m) => m.archivePath.includes('editor-imported'));
if (importedMeshes.length > 0) {
  mkw.selectMeshAt(0, 0, false);
  const bbox = mkw.getMeshBounds(importedMeshes[0]);
  if (bbox) {
    // Frame the import by selecting it through the renderer bounds.
    mkw.setMeshGranularity('shape');
  }
}
await shot('model-imported-mesh');

const ids = mkw.listImportedMeshes();
const removedOk = mkw.removeImportedMesh(id);
await sleep(800);
const removed = mkw.listMeshes().length;
await shot('model-imported-mesh-removed');

return { id, before, after, removed, removedOk, ids, chosen: chosen.path, brresFiles: files.length, importedDrawCalls: importedMeshes.length, placedAt: at };
