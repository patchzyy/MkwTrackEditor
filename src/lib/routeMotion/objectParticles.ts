import { mat4, vec3, type ReadonlyMat4 } from 'gl-matrix';
import { type CourseEmitter } from './objectEffects';

interface Layer {
  emitter: CourseEmitter;
  transform: mat4;
  source: CourseEmitter;
}

function layers(project: Map<string, CourseEmitter>, root: string) {
  const dst: Layer[] = [];
  let remaining = 128;
  function visit(name: string, parent: mat4, depth: number, source?: CourseEmitter) {
    const e = project.get(name);
    if (!e || depth >= 8 || --remaining < 0) return;
    const transform = mat4.translate(mat4.create(), parent, e.translation as vec3);
    mat4.rotateZ(transform, transform, e.rotation[2]);
    mat4.rotateY(transform, transform, e.rotation[1]);
    mat4.rotateX(transform, transform, e.rotation[0]);
    mat4.scale(transform, transform, e.scale as vec3);
    if ((e.texture && e.texture !== '#1_2') || e.textureKeys.length || (e.draw.stages.length && !(e.draw.flags & 0x70)))
      dst.push({ emitter: e, transform, source: source ?? e });
    for (const child of e.children)
      visit(child, transform, depth + 1, e.form === 5 ? e : undefined);
  }
  const identity = mat4.create();
  visit(root, identity, 0);
  if (root === 'rk_choropuMoko0') visit('rk_choropuMoko1', identity, 0);
  return dst;
}

export interface CourseParticle {
  emitter: CourseEmitter;
  birth: number;
  pos: vec3;
  velocity: vec3;
  gravity: vec3;
  width: number;
  height: number;
  angle: number;
  plane?: [vec3, vec3];
}

const origin = vec3.create(), velocity = vec3.create(), matrix = mat4.create();

// Keep a particle's birth pose so a moving emitter leaves a trail.
export class ObjectParticles {
  readonly particles: CourseParticle[] = [];
  private readonly layers: Layer[];
  private started = 0;
  private active = false;
  private lastFrame = -1;
  private seed: number;

  constructor(project: Map<string, CourseEmitter>, root: string, private readonly initialSeed: number) {
    this.seed = initialSeed;
    this.layers = layers(project, root);
  }

  private random() {
    this.seed = (Math.imul(this.seed, 0x343fd) + 0x269ec3) >>> 0;
    return (this.seed >>> 16) / 65536;
  }

  reset() {
    this.seed = this.initialSeed;
    this.lastFrame = -1;
    this.active = false;
    this.particles.length = 0;
  }

  sample(frame: number, pose: ReadonlyMat4 | null, warm: boolean) {
    if (frame < this.lastFrame) this.reset();
    if (frame === this.lastFrame) return;
    let keep = 0;
    for (const particle of this.particles) {
      if (frame - particle.birth < particle.emitter.life)
        this.particles[keep++] = particle;
    }
    this.particles.length = keep;
    if (pose) {
      if (!this.active) this.started = frame;
      for (const layer of this.layers) {
        const { emitter: e, source } = layer;
        mat4.multiply(matrix, pose, layer.transform);
        const start = this.started + source.delay;
        const first = this.active ? this.lastFrame + 1 : warm && source.span === 65535 ? frame - e.life + 1 : frame;
        const interval = source.interval;
        const rate = Math.min(128, Math.max(0, source.divisions || source.rate));
        const offset = (this.initialSeed % 257) / 257;
        for (let t = Math.max(first, frame - e.life + 1, frame - 1023); t <= frame && this.particles.length < 2048; t++) {
          if ((t < start && !warm) || (t - start) % interval !== 0 || (source.span !== 65535 && t - start >= source.span)) continue;
          const cycle = (t - start) / interval;
          const count = !warm && cycle === 0 && rate > 0 ? Math.max(1, Math.floor(rate)) :
            Math.floor((cycle + 1) * rate + offset) - Math.floor(cycle * rate + offset);
          for (let i = 0; i < count && this.particles.length < 2048; i++) this.emit(e, source, t, i);
        }
      }
    }
    this.active = pose !== null;
    this.lastFrame = frame;
  }

  private emit(e: CourseEmitter, source: CourseEmitter, birth: number, index: number) {
    const theta = Math.PI * 2 * (e.divisions ? index / e.divisions : this.random());
    const sin = Math.sin(theta), cos = Math.cos(theta);
    vec3.zero(origin);
    if (source.form === 5) {
      vec3.set(origin, (2 * this.random() - 1) * source.extentX, (2 * this.random() - 1) * source.boxY, (2 * this.random() - 1) * source.boxZ);
    } else if (e.form === 0) {
      const radius = Math.sqrt(e.inner ** 2 + this.random() * (1 - e.inner ** 2));
      vec3.set(origin, cos * e.extentX * radius, 0, sin * e.extentZ * radius);
    } else if (e.form === 8 || e.form === 7) {
      const y = 2 * this.random() - 1;
      const radius = Math.sqrt(1 - y * y) * (e.inner + (1 - e.inner) * Math.cbrt(this.random()));
      vec3.set(origin, cos * e.extentX * radius, y * e.extentY, sin * e.extentZ * radius);
    }
    const pitch = e.pitch + (2 * this.random() - 1) * e.spread;
    const yaw = e.yaw + (2 * this.random() - 1) * e.spread;
    vec3.normalize(velocity, origin);
    vec3.scale(velocity, velocity, e.radial);
    velocity[0] += e.speed * Math.sin(pitch) * Math.sin(yaw) + cos * e.horizontal + e.random * (2 * this.random() - 1);
    velocity[1] += e.speed * Math.cos(pitch) + e.random * (2 * this.random() - 1);
    velocity[2] += e.speed * Math.sin(pitch) * Math.cos(yaw) + sin * e.horizontal + e.random * (2 * this.random() - 1);
    vec3.scale(velocity, velocity, 1 + (2 * this.random() - 1) * e.speedRandom);
    const v = vec3.create();
    for (let i = 0; i < 3; i++)
      v[i] = matrix[i] * velocity[0] + matrix[4 + i] * velocity[1] + matrix[8 + i] * velocity[2];
    const height = Math.hypot(matrix[4], matrix[5], matrix[6]);
    v[1] += height * e.force;
    const axes: [vec3, vec3] | undefined = e.groundPlane ?
      [vec3.fromValues(matrix[0], matrix[1], matrix[2]), vec3.fromValues(matrix[8], matrix[9], matrix[10])] : undefined;
    if (axes) {
      vec3.normalize(axes[0], axes[0]);
      vec3.normalize(axes[1], axes[1]);
    }
    this.particles.push({
      emitter: e, birth, pos: vec3.transformMat4(vec3.create(), origin, matrix), velocity: v,
      gravity: vec3.fromValues(0, height * e.acceleration, 0), plane: axes,
      width: Math.hypot(matrix[0], matrix[1], matrix[2]), height, angle: e.roll * this.random(),
    });
  }
}

export function particlePosition(out: vec3, particle: CourseParticle, age: number) {
  const { drag, sway } = particle.emitter;
  const dt = drag === 1 ? age : (1 - drag ** age) / (1 - drag);
  vec3.scaleAndAdd(out, particle.pos, particle.velocity, dt);
  vec3.scaleAndAdd(out, out, particle.gravity, drag === 1 ? age * (age + 1) / 2 : (age - drag * dt) / (1 - drag));
  out[0] += Math.sin(age * 0.1 + particle.birth) * sway * particle.width * age;
  return out;
}
