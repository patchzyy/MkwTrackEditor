// Body for scripts/ui-shell-probe.mjs. Measures whether the inspector's X/Y/Z rows are wide
// enough for real five-digit track coordinates, for objects, meshes and cameras.
//
//   PROBE_SIZE=1280x800 node scripts/ui-shell-probe.mjs "<url>" scripts/probe-vector-fit.js

const out = {};

/** True when the text in an input is wider than the box showing it. */
function clipped(input) {
  return input.scrollWidth > input.clientWidth + 1;
}

function measure() {
  const inspector = q('[data-side-panel="details"]');
  const fields = [...inspector.querySelectorAll('.uiVectorInput input')].filter((input) => input.clientWidth > 0);
  return {
    inspectorWidth: inspector ? Math.round(inspector.getBoundingClientRect().width) : null,
    fieldCount: fields.length,
    narrowestFieldPx: fields.length ? Math.round(Math.min(...fields.map((f) => f.getBoundingClientRect().width))) : null,
    clippedValues: fields.filter(clipped).map((f) => f.value),
    sampleValues: fields.slice(0, 6).map((f) => f.value),
  };
}

const { selectRow } = await import('/scripts/editor-probe-helpers.js');
for (const [kind, query, prefix] of [['kmp', 'object', 'GOBJ-'], ['model', 'mesh', 'mesh:'], ['camera', 'camera', 'CAME-']]) {
  const id = await selectRow(query, prefix);
  if (!id) return { ...out, error: 'No ' + kind + ' row' };
  out[kind] = { id, ...measure() };
  await shot('vector-fit-' + kind);
  await sleep(900);
}
const measurements = Object.values(out);
out.missingFields = Object.keys(out).filter((kind) => out[kind].fieldCount === 0);
out.anyClipped = measurements.some((m) => m.clippedValues.length > 0);
return out;
