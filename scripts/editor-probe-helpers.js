// Browser-side helpers for probe bodies served by Vite.
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function setValue(input, value) {
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export async function selectRow(search, prefix) {
  document.querySelector('button[aria-label="Show the Outliner and Details"]')?.click();
  await wait(100);
  document.querySelector('.shellOutlinerPane .shellPaneTitle[aria-expanded="false"]')?.click();
  await wait(100);
  const input = document.querySelector('.worldOutlinerSearch input');
  if (!input) return null;
  setValue(input, search);
  await wait(400);
  const row = document.querySelector(`[data-outliner-id^="${prefix}"]`);
  row?.click();
  await wait(250);
  setValue(input, '');
  await wait(350);
  return row?.dataset.outlinerId ?? null;
}

export async function openFolder(name) {
  document.querySelector('[data-drawer-tab="content"][aria-selected="false"]')?.click();
  await wait(200);
  const scroller = document.querySelector('.cbTree');
  if (!scroller) return false;
  for (let y = 0; y < scroller.scrollHeight; y += Math.max(50, scroller.clientHeight - 20)) {
    scroller.scrollTop = y;
    await wait(100);
    const row = [...scroller.querySelectorAll('[role="treeitem"]')].find((item) => item.querySelector('.uiTreeLabel')?.textContent === name);
    if (!row) continue;
    row.click();
    await wait(500);
    return true;
  }
  return false;
}

export async function frameOpeningShot(viewport) {
  const first = viewport.getCameraOverlay().openingChain[0];
  if (!first) return false;
  viewport.previewCamera(first.cameraIndex, { play: false, time: 40 });
  await wait(1000);
  const matrix = viewport.getCameraMatrix();
  viewport.stopCameraPreview();
  await wait(300);
  viewport.setCameraMatrix(matrix);
  await wait(500);
  return true;
}
