// Probe body: a track surface opened from the level editor as the Material Editor.
//
// Load a track, click the road in the viewport, press "Edit material" in Details, edit the
// material, go Back, and check the edit is in the track and Ctrl+Z there undoes it.
//
//   PROBE_STUDIO_OPEN=track PROBE_PORT=9520 PROBE_PROFILE=studio2 PROBE_PREFIX=studio2 \
//     node scripts/studio-probe.mjs "http://127.0.0.1:5199/?smokeTrack=/dev-tracks/Z0.szs" scripts/probe-studio-track.js
const out = {};
const prefix = window.__probePrefix ?? 'studio';
const snap = async (name) => {
  await shot(name);
  await sleep(900);
};

await sleep(2500);
const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
const rect = canvas.getBoundingClientRect();
// The lower middle of the view is usually road.
const points = [[0.5, 0.75], [0.5, 0.85], [0.4, 0.7], [0.6, 0.7], [0.5, 0.6]];
for (const [fx, fy] of points) {
  mkw.selectMeshAt(rect.left + rect.width * fx, rect.top + rect.height * fy);
  await sleep(600);
  if (qa('button').some((n) => n.textContent.trim() === 'Edit material')) break;
}
out.picked = mkw.getSelectedMesh?.() ?? null;
await snap(`${prefix}-10-track-surface-selected`);
const edit = qa('button').find((n) => n.textContent.trim() === 'Edit material' && !n.disabled);
out.editButton = !!edit;
edit?.click();
const studio = await waitForStudio();
await sleep(3000);
out.opened = {
  title: q('.studioHeaderTitle')?.innerText.replace(/\s+/g, ' ') ?? null,
  dialog: q('.studioRoot')?.getAttribute('aria-label') ?? null,
  selection: studio.selection(),
  document: studio.document(),
  graphOpen: !!q('.materialDock'),
  transport: !!q('.studioTransport'),
};
await snap(`${prefix}-11-material-editor`);

// Apply a look, then come back: the track holds the edit and its own undo takes it out.
const tile = qa('.studioRoot .lookTile').find((n) => n.textContent.trim() === 'Glow') ?? qa('.studioRoot .lookTile').find((n) => !n.classList.contains('is-active'));
out.look = tile?.textContent.trim() ?? null;
tile?.click();
await sleep(1500);
out.afterLook = { status: studio.status(), history: studio.history() };
await snap(`${prefix}-12-material-editor-look`);
out.meshes = studio.meshes().length;
out.camera = studio.camera();
clickText('Back');
await sleep(2000);
out.back = { studioGone: !q('.studioRoot'), status: q('.uiStatusMessage, .shellStatus')?.textContent ?? null };
await snap(`${prefix}-13-back-in-track`);
// The track's own undo takes the material edit out again.
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
await sleep(1500);
out.trackUndo = q('.uiStatusMessage, .shellStatus')?.textContent ?? null;
return out;
