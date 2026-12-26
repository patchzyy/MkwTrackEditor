import type { MotionRandom } from './flocks';
import { OBJECT_COLLIDABLE, type FloorProbe } from './floor';
import { basisTangentTo, rotateAxisAngle, rotateXZByYaw, type Basis } from './objects';
import { s16, v3, type V3 } from './rail';
import type { SunController } from './scenery';

const deg = Math.PI / 180;

// pal 807fb060, evaluated at the same z interval as the visual joints
export function auroraHeight(z: number, frame: number): number {
  const phase = 2 * Math.PI * z / 15000;
  const frequency = Math.min(4, 1 + ((frame / 60 - 30) / 60) ** 2);
  return phase * 80 * Math.sin(phase * frequency + Math.PI * frame / 50);
}

export function fireballCount(ring: boolean, settings: number[]): number {
  return Math.min(256, Math.max(1, settings[0] * (ring ? 1 : Math.max(1, settings[3]))));
}

// pal 807678f4, 80767e04, 80767ff4 and 80768408
export class RotorController {
  private angle = 0;
  private phase = 0;
  private readonly axis: V3;
  private readonly direction: V3;
  constructor(readonly ring: boolean, private readonly origin: V3, basis: Basis, private readonly settings: number[]) {
    this.axis = v3.normalize(basis[2]);
    this.direction = v3.normalize(v3.cross(this.axis, rotateAxisAngle(Math.PI / 2, [1, 0, 0], this.axis)));
  }
  step(): void {
    this.phase++;
    this.angle = (this.angle + s16(this.settings[1]) / 60) % 360;
  }
  position(index: number): V3 {
    const spokes = this.ring ? fireballCount(true, this.settings) : Math.max(1, this.settings[3]);
    const radius = this.ring
      ? this.settings[3] * 100 * (1 + 0.1 * this.settings[2] * Math.sin(this.phase * deg))
      : s16(this.settings[2]) * 100 * (1 + Math.floor(index / spokes));
    const angle = (this.angle + 360 * (index % spokes) / spokes) * deg;
    return v3.add(this.origin, rotateAxisAngle(angle, this.axis, v3.scale(this.direction, radius)));
  }
}

// pal 806c2da4, 806c31f0, 806c33c4 and 806c2530
export class FireSnakeController {
  private readonly history: { pos: V3; basis: Basis }[] = [];
  private readonly sunPoint?: V3;
  private readonly direction: V3;
  private readonly flight: V3;
  private readonly duration: number;
  private tick = 0;
  private age = 0;
  private frame = 0;
  private bounce: V3;
  private state: 'idle' | 'fall' | 'high' | 'rest' | 'bounce' = 'idle';
  pos: V3;

  constructor(private readonly pipe: boolean, private readonly origin: V3, public basis: Basis, private readonly settings: number[],
    private readonly floor: FloorProbe | null, private readonly random: MotionRandom, private readonly sun?: SunController) {
    this.pos = [...origin];
    this.direction = this.bounce = basis[0];
    this.sunPoint = sun?.rail.rail.points[settings[0]]?.pos;
    const height = (this.sunPoint?.[1] ?? origin[1]) - origin[1];
    this.duration = height > 0 ? Math.sqrt(height / 1.5) : 1;
    this.flight = v3.scale(v3.sub(origin, this.sunPoint ?? origin), 1 / this.duration);
    this.flight[1] = 0;
  }

  get visible(): boolean {
    return this.state !== 'idle' || (!this.pipe && !this.sunPoint);
  }

  child(index: number) {
    return this.history[(index + 1) * 10];
  }

  step(): void {
    const time = this.tick++ - this.settings[0];
    this.sun?.step();
    const launch = this.pipe ? time === 0 || (time > 0 && this.settings[1] > 0 && (time - 1) % this.settings[1] === 0)
      : this.sunPoint && this.sun?.launchIndex === this.settings[0];
    if (launch) {
      this.state = 'fall';
      this.age = this.frame = 0;
      this.pos = [...(this.sunPoint ?? this.origin)];
      this.bounce = this.direction;
      this.history.length = 0;
    }
    if (this.state === 'idle') return;
    const frame = this.frame++;
    if (this.state === 'rest') {
      if (++this.age >= (this.pipe ? 600 : this.settings[1])) {
        this.state = 'idle';
        this.history.length = 0;
        return;
      }
      if (frame >= 30) {
        this.state = 'bounce';
        this.frame = 0;
      }
    } else if (this.state === 'fall' && this.sunPoint) {
      const center = v3.add(this.sunPoint, v3.scale(this.flight, frame + 1));
      center[1] -= 1.5 * frame * (frame + 1);
      if (center[1] <= this.origin[1]) {
        this.bounce = v3.scale(this.direction, this.random.float() < 0.5 ? -1 : 1);
        this.pos = [...this.origin];
        this.state = 'high';
        this.frame = 0;
      } else {
        const axis: V3 = [this.flight[0], frame * 3, this.flight[2]];
        const up = rotateAxisAngle(Math.atan2(frame * 3, v3.length(this.flight)), rotateXZByYaw(Math.PI / 2, this.flight), [0, 1, 0]);
        const spiral = rotateAxisAngle(frame * 50 * deg, axis, up);
        const fade = 0.9 * Math.max(1, Math.floor(this.duration));
        const radius = 200 * (1 - Math.max(0, frame - Math.floor(fade)) / fade);
        this.pos = v3.add(center, v3.scale(spiral, radius));
      }
    } else {
      this.age++;
      const speed = this.pipe && this.state !== 'bounce' ? this.settings[2] / 140 : 20;
      const vy = this.state === 'fall' ? 120 : this.state === 'high' ? (this.pipe ? 90 : 96) : 60;
      this.pos = v3.add(this.pos, [this.bounce[0] * speed, vy - 3 * frame, this.bounce[2] * speed]);
      const hit = frame > 10 && this.floor?.(...this.pos, 130, this.pipe && this.state !== 'bounce' ? undefined : OBJECT_COLLIDABLE);
      if (hit) {
        this.pos = v3.add(this.pos, hit.offset);
        if (this.state === 'fall') this.state = 'high';
        else {
          this.state = 'rest';
          const target = this.pipe ? v3.add(this.origin, v3.scale(this.direction, this.settings[2])) : this.origin;
          const back = v3.sub(target, this.pos);
          this.bounce = v3.length(back) >= 1000 ? v3.normalize(back) :
            rotateXZByYaw((this.random.float(90) - 45 + (this.random.float() >= 0.5 ? 180 : 0)) * deg, this.direction);
        }
        this.frame = 0;
      }
    }
    if (this.state === 'rest' && frame !== 0)
      this.basis = basisTangentTo([0, 1, 0], v3.lerp(this.basis[2], this.bounce, 0.3));
    else if (this.pipe && (this.state === 'fall' || this.state === 'high'))
      this.basis = basisTangentTo([0, 1, 0], this.bounce);
    this.history.unshift({ pos: this.pos, basis: this.basis });
    if (this.history.length > 21) this.history.pop();
  }
}
