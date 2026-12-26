import { rotateAxisAngle, type FloorProbe } from './objects';
import { v3, type V3 } from './rail';

const up: V3 = [0, 1, 0];
const gravity: V3 = [0, 2.5, 0];

export class Joint {
  normal = up;
  velocity: V3 = [0, 0, 0];
  force: V3 = [0, 0, 0];
  grounded = true;
  constructor(public pos: V3) {}
}

// ObjHanachanChainManager 0x806F49BC. Setup writes the coefficients at 0x806C9630 and 0x806C571C.
export function solveChain(parts: Joint[], lengths: number[], floor: FloorProbe | null, chomp?: { center: V3; rolling: boolean }): void {
  const head = parts[0];
  head.velocity = [0, 0, 0];
  if (floor)
    head.force = v3.add(head.force, gravity);
  const tension = chomp ? 3 : 2;
  const stiffness = chomp ? 0 : 0.15;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < parts.length; i++) {
      const link = parts[i];
      const prev = parts[i - 1];
      const delta = v3.sub(prev.pos, link.pos);
      const extension = v3.length(delta) - lengths[i - 1];
      if (extension < 0)
        continue;
      const axis = v3.normalize(delta);
      const speed = v3.dot(v3.sub(prev.velocity, link.velocity), axis);
      const force = v3.scale(axis, (extension > 0 ? tension : 0) + stiffness * (extension - speed));
      link.force = v3.add(link.force, force);
      if (i > 1)
        prev.force = v3.sub(prev.force, force);
    }
    for (const link of parts) {
      link.velocity = v3.scale(v3.add(link.velocity, floor ? v3.sub(link.force, gravity) : link.force), 0.9);
      link.pos = v3.add(link.pos, link.velocity);
      link.force = [0, 0, 0];
    }
  }

  // Length constraint 0x806F2490, head clearance 0x806F6194, floor contact 0x806F2A38.
  const recoil = chomp ? chomp.rolling ? 0.8 : 0.2 : 0;
  for (let i = 1; i < parts.length; i++) {
    const link = parts[i];
    const prev = parts[i - 1];
    const delta = v3.sub(link.pos, prev.pos);
    const length = lengths[i - 1] * (chomp ? 1.1 : 1);
    const excess = v3.length(delta) - length;
    if (excess <= 0)
      continue;
    let dir = v3.normalize(delta);
    if (chomp && !link.grounded && dir[1] > Math.sin(-75 * Math.PI / 180)) {
      const horizontal: V3 = [dir[0], 0, dir[2]];
      const axis = v3.cross(dir, dir[1] >= 0 ? v3.scale(horizontal, -1) : horizontal);
      if (v3.length(axis))
        dir = rotateAxisAngle(-8 * Math.PI / 180, axis, dir);
    }
    const next = v3.add(prev.pos, v3.scale(dir, length));
    link.velocity = v3.scale(v3.normalize(v3.sub(next, link.pos)), excess * recoil);
    link.pos = next;
  }
  for (const link of parts) {
    if (chomp) {
      const away = v3.sub(link.pos, chomp.center);
      const depth = 700 - v3.length(away);
      if (depth > 0) {
        const correction = v3.scale(v3.normalize(away), depth);
        link.pos = v3.add(link.pos, correction);
        link.velocity = v3.add(link.velocity, v3.scale(correction, recoil));
      }
    }
    const center = v3.add(link.pos, v3.scale(link.normal, 55));
    if (chomp)
      center[1] -= 20;
    const hit = floor?.(...center, 55);
    link.grounded = !!hit;
    if (hit) {
      const length = v3.length(hit.offset);
      if (Math.abs(hit.offset[1]) <= 0.7 * length || length * length <= 1.1920929e-7)
        link.pos = v3.add(link.pos, hit.offset);
      else
        link.pos[1] += hit.offset[1];
      const vertical = v3.scale(link.normal, v3.dot(link.normal, link.velocity));
      const tangent = v3.sub(link.velocity, vertical);
      link.velocity = v3.scale(vertical, 0.5);
      link.force = gravity;
      if (chomp)
        link.force = v3.sub(gravity, v3.scale(v3.normalize(tangent), 2));
    }
    link.normal = v3.lerp(link.normal, link.grounded && hit ? hit.normal : up, 0.1);
  }
}
