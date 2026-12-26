import { mat4 } from 'gl-matrix';
import type { Basis } from './objects';
import { s16, type V3 } from './rail';

// PAL ObjKinoko 8080782C, ObjKinokoUd 80807A54 and ObjKinokoBend 80807C98.
export class MushroomController {
  private readonly matrix = mat4.create();
  private readonly period: number;
  private readonly amplitude: number;
  private readonly wait: number;
  private phase: number;
  private paused = 0;
  private pulse = 1;
  private rest = 0;
  readonly pos: V3;
  basis: Basis;
  scale: V3;

  constructor(private readonly bends: boolean, private readonly origin: V3, private readonly rotation: V3,
      scale: V3, settings: readonly number[]) {
    this.pos = [...origin];
    this.scale = scale;
    this.amplitude = s16(settings[1]);
    this.period = Math.max(2, settings[2]);
    this.phase = bends ? s16(settings[3]) : settings[3];
    this.wait = s16(settings[4]);
    this.basis = this.rotate(rotation);
  }

  private rotate([x, y, z]: V3): Basis {
    const m = mat4.fromZRotation(this.matrix, z);
    mat4.rotateY(m, m, y);
    mat4.rotateX(m, m, x);
    return [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  }

  step() {
    if (!this.rest) this.pulse++;
    if (this.pulse === 40) this.rest++;
    if (this.rest > 10) this.rest = 0;
    if (this.pulse > 40) this.pulse = 0;
    const scale = 1 + 0.0008 * (40 - this.pulse) * Math.sin(6 * Math.PI / 40 * this.pulse);
    this.scale = [scale, scale, scale];
    const angle = 2 * Math.PI * this.phase / this.period;
    if (this.bends) {
      const [x, y, z] = this.rotation;
      const tilt = z + Math.sin(angle) * this.amplitude * Math.PI / 180;
      const [a, b, c] = this.basis;
      const axis = (i: number) => a[i] * x + b[i] * y + c[i] * tilt;
      this.basis = this.rotate([axis(0), axis(1), axis(2)]);
      if (this.phase++ >= this.period) this.phase = 0;
    } else {
      this.pos[1] = this.origin[1] + this.amplitude * (Math.cos(angle) + 1) / 2;
      if (!this.paused) this.phase++;
      if (this.phase === Math.floor(this.period / 2)) this.paused++;
      if (this.paused > this.wait) this.paused = 0;
      if (this.phase > this.period) this.phase = 0;
    }
  }
}
