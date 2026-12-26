// Probe body for scripts/camera-ui-probe.mjs: proves course fog is really rendered.
//
//   node scripts/camera-ui-probe.mjs "http://127.0.0.1:5192/?track=/dev-tracks/Z0.szs" scripts/probe-fog.js
//
// It measures the actual canvas pixels (via the viewport's captureFrame() dev hook) with fog off
// and with fog on, and checks that (a) the image changes, (b) it changes *towards* the fog
// colour, and (c) both Editor and Game view render.
const out = {};

const decode = async (dataUrl) => {
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
    image.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
};

const stats = (pixels) => {
  let r = 0;
  let g = 0;
  let b = 0;
  let nonBlack = 0;
  const total = pixels.data.length / 4;
  for (let i = 0; i < pixels.data.length; i += 4) {
    r += pixels.data[i];
    g += pixels.data[i + 1];
    b += pixels.data[i + 2];
    if (pixels.data[i] > 8 || pixels.data[i + 1] > 8 || pixels.data[i + 2] > 8) nonBlack++;
  }
  return { r: r / total, g: g / total, b: b / total, nonBlackFraction: nonBlack / total, total };
};

const diff = (a, b) => {
  let changed = 0;
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 12) changed++;
    sum += d;
  }
  return { changedFraction: changed / (a.data.length / 4), meanAbsDiff: sum / (a.data.length / 4) };
};

const grab = async () => decode(await mkw.captureFrame());

const { frameOpeningShot, setValue: setInput } = await import('/scripts/editor-probe-helpers.js');
out.framed = await frameOpeningShot(mkw);
out.openedEditor = clickText('World', '.shellDetailsPane [role="tab"]');
await sleep(500);
for (const name of ['Advanced', 'Effect files', 'Fog preset 0']) {
  q(`[data-side-panel="world"] [data-category="${name}"] > button[aria-expanded="false"]`)?.click();
  await sleep(250);
}
const fogSelect = () => q('select[aria-label="Fog preset 0 type"]');
const fogStart = () => q('input[aria-label="Fog preset 0 start Z"]');
const fogEnd = () => q('input[aria-label="Fog preset 0 end Z"]');
const fogColor = () => q('[data-category="Fog preset 0"] input[type="color"]');
out.hasFogControls = !!(fogSelect() && fogColor() && fogStart() && fogEnd());
if (!out.hasFogControls) return { ...out, error: 'Missing fog controls' };
out.fogTypeOptionCount = fogSelect().options.length;

// --- Fog OFF (type 0 = None) -------------------------------------------------------------
setInput(fogSelect(), '0');
await sleep(1600);
const fogOff = await grab();
out.fogOff = stats(fogOff);
await shot('fog-00-off');
await sleep(200);

// --- Fog ON: bright magenta, pulled right in so it is unmistakable ------------------------
setInput(fogSelect(), '1'); // Perspective Linear
await sleep(400);
setInput(fogStart(), '10');
await sleep(400);
setInput(fogEnd(), '6000');
await sleep(400);
setInput(fogColor(), '#ff2f6a');
await sleep(2200);
const fogOn = await grab();
out.fogOn = stats(fogOn);
out.fogOnVsOff = diff(fogOff, fogOn);
out.fogColorAfter = fogColor()?.value ?? null;
await shot('fog-01-on-magenta');
await sleep(200);

// The whole point: the image must move towards the fog colour (red up, green down).
out.movedTowardsFogColour = out.fogOn.r > out.fogOff.r && out.fogOn.g < out.fogOff.g;

// --- A second, different fog: deep blue, further out --------------------------------------
setInput(fogColor(), '#1030ff');
await sleep(500);
setInput(fogEnd(), '20000');
await sleep(2000);
const fogBlue = await grab();
out.fogBlue = stats(fogBlue);
out.blueVsMagenta = diff(fogOn, fogBlue);
out.blueIsBluer = out.fogBlue.b > out.fogOn.b;
await shot('fog-02-on-blue');
await sleep(200);

// --- Every fog type renders (the InvExp ones used to throw in the shader generator) --------
out.perType = {};
for (const type of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
  setInput(fogSelect(), String(type));
  await sleep(900);
  try {
    const frame = await grab();
    const s = stats(frame);
    out.perType[type] = { nonBlack: Number(s.nonBlackFraction.toFixed(3)), r: Math.round(s.r), g: Math.round(s.g), b: Math.round(s.b) };
  } catch (error) {
    out.perType[type] = { error: String(error) };
  }
}

setInput(fogSelect(), '1');
await sleep(500);
setInput(fogEnd(), '12000');
await sleep(1500);

out.views = {};
for (let i = 0; i < 2; i++) {
  const view = q('.viewportGameViewBadge') ? 'game' : 'editor';
  const s = stats(await grab());
  out.views[view] = { nonBlackFraction: Number(s.nonBlackFraction.toFixed(4)), r: Math.round(s.r), g: Math.round(s.g), b: Math.round(s.b) };
  await shot('fog-03-' + view);
  await sleep(1000);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', bubbles: true }));
  await sleep(1200);
}
out.bothViewsRender = out.views.editor?.nonBlackFraction > 0.2 && out.views.game?.nonBlackFraction > 0.2;
return out;
