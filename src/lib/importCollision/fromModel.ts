import type { ImportedModel } from '../modelImport';
import { parseKcl, type KclMesh } from '../kcl';
import { buildKcl } from './kclWriter';

export const AUTOMATIC = -2;
export const EXCLUDE = -1;

export function suggestedSurface(name: string) {
  const lower = name.toLowerCase().replace(/[_\-.]/g, ' ');
  const hex = lower.match(/^(?:kcl\s*)?([a-f\d]{4})(?:\s|$)/);
  if (hex && (lower.startsWith('kcl') || /^\d/.test(lower))) return parseInt(hex[1], 16);
  if (/\b(no collision|nocollide|sky|skybox|decal|foliage|shadow|decoration|decor)\b/.test(lower)) return EXCLUDE;
  if (/\b(invisible wall|inviswall)\b/.test(lower)) return 13;
  if (/\b(wall|barrier|fence|guardrail)\b/.test(lower)) return 12;
  if (/\b(boost ramp|boostramp)\b/.test(lower)) return 7;
  if (/\b(boost|dash|boostpad)\b/.test(lower)) return 6;
  if (/\b(grass|sand|dirt|offroad|off road)\b/.test(lower)) return 3;
  if (/\b(fall|oob|out of bounds)\b/.test(lower)) return 16;
  return AUTOMATIC;
}

export function importCollision(model: Pick<ImportedModel, 'meshes'>, scale: number, surfaces: number[], existing?: KclMesh) {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Choose a positive scale.');
  const keep = existing?.triangles ?? [];
  const count = model.meshes.reduce((sum, m) => sum + (surfaces[m.materialIndex] === EXCLUDE ? 0 : m.positions.length / 9), 0);
  if (!count) throw new Error('Select at least one collision material or switch off collision generation.');
  const capacity = Math.min(65535, keep.length + count);
  const positions = new Float32Array(capacity * 9);
  const flags = new Uint16Array(capacity);
  let t = 0;
  for (const { a, b, c, flag } of keep) {
    positions.set([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z], t * 9);
    flags[t++] = flag;
  }
  for (const mesh of model.meshes) {
    const choice = surfaces[mesh.materialIndex];
    if (choice === EXCLUDE) continue;
    if (!Number.isInteger(choice) || choice < AUTOMATIC || choice > 0xffff) throw new Error('Invalid collision type.');
    const p = mesh.positions;
    if (p.length % 9) throw new Error('Incomplete collision triangle.');
    for (let i = 0; i < p.length; i += 9) {
      let flag = choice;
      if (choice === AUTOMATIC) {
        const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
        const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
        const up = az * bx - ax * bz;
        const length = Math.hypot(ay * bz - az * by, up, ax * by - ay * bx);
        if (!length || up < -0.5 * length) continue;
        flag = up >= 0.5 * length ? 0 : 12;
      }
      if (t >= 65534) throw new Error('KCL supports 65,534 triangles. Exclude decorative materials or simplify the model.');
      for (let j = 0; j < 9; j++) positions[t * 9 + j] = p[i + j] * scale;
      flags[t++] = flag;
    }
  }
  if (t <= keep.length) throw new Error('No collision surfaces face up or sideways. Check the normals or choose a surface type.');
  if (positions.some(v => !Number.isFinite(v) || Math.abs(v) > 4000000)) throw new Error('Invalid collision coordinates. Check the model and scale.');
  const indices = Uint32Array.from({ length: t * 3 }, (_, i) => i);
  const bytes = buildKcl({ positions, indices, flags }, {
    prismThickness: existing?.header?.thickness,
    sphereRadius: existing?.header?.sphereRadius,
  });
  const kcl = parseKcl(bytes);
  if (keep.length && (kcl.triangles.length !== t || keep.some((face, i) => face.flag !== kcl.triangles[i].flag)))
    throw new Error('Some faces cannot be merged safely. Turn off Add to collision to keep the existing collision unchanged.');
  if (kcl.triangles.length <= keep.length) throw new Error('No usable new collision faces. Check the scale.');
  return { bytes, kcl };
}
