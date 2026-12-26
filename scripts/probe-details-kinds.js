// Screenshots the Details panel for one item of each kind, found with the Outliner search.
function setInput(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const search = () => q('.worldOutlinerSearch input');
const items = () => qa('.worldOutlinerRow').filter((n) => !n.className.includes('is-folder') && !n.className.includes('is-category'));
async function find(query, { nth = 0, folder = null } = {}) {
  setInput(search(), query);
  await sleep(500);
  let target;
  if (folder) target = qa('.worldOutlinerRow').find((n) => n.textContent.trim().replace(/\d+$/, '') === folder);
  else target = items().filter((n) => n.textContent.toLowerCase().includes(query.toLowerCase()))[nth] ?? items()[nth];
  target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await sleep(700);
  setInput(search(), '');
  await sleep(300);
  return target?.textContent.trim();
}
const details = () => (q('[data-side-panel="details"]')?.innerText ?? '').replace(/\s*\n\s*/g, ' · ').slice(0, 260);
const steps = [
  ['object', 'Goomba', {}],
  ['checkpoint', 'Finish line', {}],
  ['keycheckpoint', 'Checkpoint 9', {}],
  ['driverpoint', 'Point 5', {}],
  ['area', 'Area', {}],
  ['camera', 'Goal camera', {}],
  ['respawn', 'Respawn point 3', {}],
  ['multi', 'Item box', { folder: 'Item box' }],
  ['stage', 'Track settings', {}],
  ['routepoint', 'Point 2', { nth: 140 }],
];
const out = {};
let i = 1;
for (const [name, query, options] of steps) {
  out[name] = `${await find(query, options)} => ${details()}`;
  await shot(`details-${String(i++).padStart(2, '0')}-${name}`);
  await sleep(600);
}
return out;
