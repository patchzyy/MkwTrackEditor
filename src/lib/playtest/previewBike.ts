import { mat4 } from 'gl-matrix';

// Body-local transforms at rest for the two archives in PreviewDummies.u8.
// The individual bike parts have no attachment nodes in the BRRES.
function part(y: number, z: number, pitch = 0, stretch = 1): mat4 {
  const matrix = mat4.fromTranslation(mat4.create(), [0, y, z]);
  mat4.rotateX(matrix, matrix, pitch);
  return mat4.scale(matrix, matrix, [1, stretch, 1]);
}

const forkAngle = -32 * Math.PI / 180;
const frontAxle = part(-24.257, 125.275, forkAngle);
const transforms = new Map<string, mat4>([
  ['driver', part(-54, -1)],
  ['handle', part(45, 82, forkAngle)],
  ['f_sus', frontAxle],
  ['tire_f', frontAxle],
  ['tire_r', part(-8.374, -90)],
  ['r_sus', part(38, -53, 0.67344, 1.18651)],
  ['swingarm', part(-22, -1, 0.15192)],
]);

export function placePreviewBikePart(out: mat4, body: mat4, name: string) {
  const local = transforms.get(name);
  return local ? mat4.mul(out, body, local) : mat4.copy(out, body);
}
