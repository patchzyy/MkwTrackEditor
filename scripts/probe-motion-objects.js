// Probe body for scripts/ui-shell-probe.mjs: points the camera at moving objects and takes a few
// screenshots over time. Camera and shot spacing come from the page URL:
//
//   ?smokeTrack=/dev-tracks/old_mario_gc.szs&motionCam=ex,ey,ez,tx,ty,tz&motionShots=4&motionGap=700
//
// Coordinates are game units; the scene draws at a tenth of that.

const params = new URL(location.href).searchParams;
const [ex, ey, ez, tx, ty, tz] = (params.get('motionCam') ?? '0,5000,0,0,0,1').split(',').map(Number);
const count = Number(params.get('motionShots') ?? 4);
const gap = Number(params.get('motionGap') ?? 700);
const prefix = window.__probePrefix;

const eye = [ex * 0.1, ey * 0.1, ez * 0.1];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const z = norm(sub(eye, [tx * 0.1, ty * 0.1, tz * 0.1]));
const x = norm(cross([0, 1, 0], z));
const y = cross(z, x);
mkw.setCameraMatrix([...x, 0, ...y, 0, ...z, 0, ...eye, 1]);

// G toggles Game view; the moving objects are easier to judge without editor markers.
if (params.get('motionGame') === '1')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));

await sleep(1500);
for (let i = 0; i < count; i++) {
  await shot(`${prefix}-${i}`);
  await sleep(gap);
}
await sleep(1000);
return { camera: mkw.getCameraMatrix()?.slice(12, 15) };
