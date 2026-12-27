import { FLOOR, VEHICLE_COLLIDABLE } from './floor';
import type { MotionRandom } from './flocks';
import { basisTangentTo, identityBasis, orthonormalBasis, rotateAxisAngle, type AnimState, type Basis, type FloorProbe, type MotionKart, type RoutedPose } from './objects';
import { createRailInterpolator, RailStatus, s16, v3, type Rail, type RailInterpolator, type V3 } from './rail';

const up: V3 = [0, 1, 0];
const xAxis: V3 = [1, 0, 0];
const forward: V3 = [0, 0, 1];
const deg = Math.PI / 180;

// pal 80773c5c and 80773dac. spectators can turn before they start clapping.
export class MonteController implements RoutedPose {
  visible = true;
  anim: AnimState = { name: 'wait', frame: 0 };
  private readonly home: V3;
  private watching = false;

  constructor(readonly pos: V3, public basis: Basis, private readonly settings: number[]) {
    this.home = basis[2];
  }

  step(kart?: MotionKart): void {
    this.anim.frame++;
    if (this.settings[1] !== 1 || !kart) return;
    const delta = v3.sub(kart.pos, this.pos);
    const distance = v3.length(delta);
    const watch = distance < s16(this.settings[2]);
    const clap = distance < s16(this.settings[3]);
    let target = this.home;
    if (!this.watching) {
      this.watching = watch;
    } else {
      target = v3.normalize([delta[0], 0, delta[2]]);
      if (clap && this.anim.name === 'wait')
        this.anim = { name: 'clapping', frame: 0 };
      else if (!clap && this.anim.name === 'clapping')
        this.anim = { name: 'wait', frame: 0 };
      else if (!watch && !clap)
        this.watching = false;
    }
    this.basis = orthonormalBasis(v3.normalize(v3.add(this.basis[2], v3.scale(target, 0.2))));
  }
}

// pal 80751d60, 80751ee4 and 807527ec. each appearance uses a new drift vector.
export class BackgroundBooController {
  pos: V3;
  alpha = 0;
  private phase: 'hidden' | 'in' | 'float' | 'out' = 'hidden';
  private readonly delay: number;
  private timer: number;
  private center: V3;
  private drift: V3 = [0, 0, 0];
  private angle = 0;
  private pulse = 0;
  private speed = 0;

  constructor(private readonly home: V3, private readonly random: MotionRandom) {
    this.pos = this.center = home;
    this.timer = this.delay = random.integer(180);
    random.integer(2); // texture orientation
  }

  private offset(): V3 {
    return [this.random.float(2000) - 1000, this.random.float(2000) - 1000, this.random.float(2000) - 1000];
  }

  step(): void {
    if (this.phase === 'hidden') {
      if (--this.timer <= 0) {
        this.phase = 'in';
        this.center = v3.add(this.home, this.offset());
        this.drift = this.offset();
        this.timer = 180 + this.random.integer(240);
      }
      return;
    }
    if (this.phase === 'in') {
      this.alpha += 5;
      if (this.alpha === 255) {
        this.phase = 'float';
        this.pulse = 0;
        this.speed = 1 + this.random.float(2);
      }
    } else if (this.phase === 'float') {
      this.pulse += this.speed;
      if (this.pulse > 360) this.pulse = 0;
      this.alpha = Math.floor(191 + 64 * Math.cos(this.pulse * deg));
    } else {
      this.alpha -= 5;
      if (this.alpha < 5) {
        this.alpha = 0;
        this.phase = 'hidden';
        this.timer = this.delay;
      }
    }
    this.angle = (this.angle + 1) % 361;
    this.pos = v3.add(this.center, v3.scale(this.drift, Math.cos(this.angle * deg)));
    if (this.phase !== 'hidden' && --this.timer === 0) this.phase = 'out';
  }
}

export function rotated(basis: Basis, axis: V3, angle: number): Basis {
  return basis.map(col => rotateAxisAngle(angle, axis, col)) as Basis;
}

// ObjMoray 0x80887B04, 0x80887BE4 and ObjBoble 0x8075DBA0, 0x8075E070.
export class SwimController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  anim?: AnimState;
  scale?: V3;
  private tangent: V3;

  constructor(rail: Rail, speed: number, normal: V3, moray: boolean) {
    this.rail = createRailInterpolator(rail, s16(speed));
    this.rail.init(0, 0);
    this.rail.setPerPointVelocities(true);
    this.pos = [...this.rail.curPos];
    this.tangent = [...this.rail.curTangentDir];
    this.basis = basisTangentTo(normal, this.tangent);
    if (moray)
      this.anim = { name: 'swim', frame: 0 };
    else
      this.scale = [1, 1, 1];
  }

  step(): void {
    this.rail.calc();
    this.pos = [...this.rail.curPos];
    if (this.anim) {
      this.basis = basisTangentTo(this.basis[1], v3.lerp(this.basis[2], this.rail.curTangentDir, 0.05));
      this.anim.frame += this.rail.currVel / 35;
    } else {
      this.tangent = v3.normalize(v3.lerp(this.tangent, this.rail.curTangentDir, 0.2));
      let axis = v3.cross(this.tangent, xAxis);
      if (!v3.length(axis))
        axis = v3.cross(this.tangent, forward);
      this.basis = basisTangentTo(v3.cross(v3.normalize(axis), this.tangent), this.tangent);
    }
  }
}

// ObjCruiserR 0x80886838, 0x80886B58, 0x808873D0. Constants 0x808DCD10.
export class CruiserController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  anim = { name: 'cruiser', frame: 0 };
  private velocity: V3 = [0, 0, 0];
  private heading: V3;
  private thrust = 0;
  private roll = 0;
  private pitch = 0;

  constructor(rail: Rail, speed: number, private readonly index: number) {
    this.rail = createRailInterpolator(rail, s16(speed));
    this.rail.init(0, 0);
    this.rail.setPerPointVelocities(true);
    this.pos = [...this.rail.curPos];
    this.heading = [...this.rail.curTangentDir];
    this.basis = this.orientation();
  }

  private orientation(): Basis {
    const right = v3.normalize(v3.cross(up, this.heading));
    const basis: Basis = [right, v3.cross(this.heading, right), this.heading];
    return rotated(rotated(basis, this.heading, this.roll), right, this.pitch);
  }

  step(): void {
    this.rail.calc();
    const target = this.rail.curPos;
    const wave = target[1] + 50 * Math.sin((this.anim.frame++ + this.index * 90) * 2 * deg);
    const depth = Math.max(0, Math.min(1, (wave - this.pos[1] + 100) / 100));
    this.thrust = depth === 0 ? this.thrust * 0.99 : this.rail.currVel;
    const drag = v3.scale(this.velocity, -(0.05 + 0.25 * depth));
    const force = v3.add(drag, [0, 40 * (depth - 1), 0]);
    this.velocity = v3.lerp(this.velocity, v3.add(force, v3.scale(this.basis[2], this.thrust)), 0.1);
    const to: V3 = [target[0] - this.pos[0], 0, target[2] - this.pos[2]];
    const dir = v3.length(to) ? v3.normalize(to) : this.rail.curTangentDir;
    this.heading = v3.normalize(v3.lerp(this.heading, dir, depth * 0.1));
    if (depth > 0) {
      const axis = v3.normalize(v3.cross(up, this.basis[2]));
      this.roll += 0.01 * (-25 * v3.dot(axis, this.heading) - this.roll);
      this.roll = Math.max(-0.4, Math.min(0.4, this.roll));
      this.pitch += 0.7 * (-0.0015 * Math.hypot(this.velocity[0], this.velocity[2]) - this.pitch);
      this.pitch = Math.max(-3.14, Math.min(3.14, this.pitch));
    }
    this.pos = v3.add(this.pos, v3.scale(this.velocity, 0.99));
    this.basis = this.orientation();
  }
}

// ObjHeyho 0x806CE828, 0x806CF4D0, 0x806CF72C, 0x806CFDB0.
export class SkierController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis = identityBasis();
  visible = true;
  anim: AnimState = { name: 'move', frame: 0 };
  private readonly center: V3;
  private readonly accel: number;
  private normal = up;
  private direction = forward;
  private floorNormal = up;
  private touching = false;
  private falling = false;
  private vertical = 0;
  private spin = 0;

  constructor(rail: Rail, private readonly settings: readonly number[], private readonly floor: FloorProbe | null, private readonly landingFrames: number) {
    this.rail = createRailInterpolator(rail, s16(settings[0]));
    const middle = Math.floor(rail.pointCount / 2);
    this.rail.init(0, middle);
    this.center = rail.points[middle].pos;
    this.pos = [...this.center];
    const drop = Math.max(rail.points[0].pos[1], rail.points[rail.pointCount - 1].pos[1]) - this.center[1];
    this.accel = drop > 0 ? this.rail.speed ** 2 / drop : 0;
  }

  step(): void {
    const r = this.rail;
    const jumping = r.curPoint.settings[1] && r.nextPoint.settings[1];
    this.anim.frame++;
    if (!this.falling) {
      const sq = r.speed ** 2 - this.accel * (this.pos[1] - this.center[1]);
      const speed = Math.sqrt(sq > 0 ? sq : 0.001);
      r.setCurrVel(speed);
      if (r.calc() === RailStatus.ChangingDirection && speed > 1) {
        this.falling = true;
        this.vertical = speed;
      }
      this.pos = [r.curPos[0], jumping || this.touching || !this.floor ? r.curPos[1] : this.pos[1], r.curPos[2]];
    } else {
      this.pos[1] += --this.vertical;
      if (this.vertical < 0 && Math.abs(this.pos[1] - r.curPos[1]) <= -this.vertical)
        this.falling = false;
    }
    const hit = this.floor?.(this.pos[0], this.pos[1] + 10, this.pos[2], 100, jumping ? VEHICLE_COLLIDABLE : undefined);
    this.touching = !!hit;
    const a = r.curPoint.pos, b = r.nextPoint.pos;
    if (hit) {
      if (hit.mask & FLOOR)
        this.floorNormal = hit.normal;
      const y = this.pos[1];
      this.pos = v3.sub(v3.add(this.pos, hit.offset), v3.scale(this.floorNormal, 60));
      if (jumping)
        this.pos[1] = y;
    }
    if (!jumping) {
      this.direction = v3.sub(b, a);
      this.spin = 0;
      if (hit && this.anim.name === 'jump_ed' && this.anim.frame >= this.landingFrames)
        this.anim = { name: 'move', frame: 0 };
    } else {
      if (hit && !(hit.mask & (1 << 13)) && this.anim.name !== 'move') {
        this.direction = v3.sub(b, a);
        if (this.anim.name === 'jump')
          this.anim = { name: 'jump_ed', frame: 0 };
      } else if (this.touching) {
        this.touching = false;
        this.direction = v3.sub(b[1] > a[1] ? b : a, this.center);
        const t = this.spin++ - 5;
        if (this.settings[1] === 0 && t >= 0 && t <= 60)
          this.direction = rotateAxisAngle(-12 * deg * t, this.normal, this.direction);
      }
      if (r.segmentT > 0.6 && this.anim.name === 'move')
        this.anim = { name: 'jump', frame: 0 };
    }
    this.normal = v3.normalize(v3.lerp(this.normal, this.floorNormal, 0.2));
    this.basis = basisTangentTo(this.normal, this.direction);
  }
}

// ObjChoropu 0x806B9BF8, 0x806B9E60, 0x806BA7FC, 0x806BB144, 0x806BB5F0.
export class MoleController implements RoutedPose {
  readonly rail: RailInterpolator | null;
  pos: V3;
  visible = false;
  anim: AnimState = { name: 'start', frame: 0 };
  private frame = 0;
  private state = 0;
  private timer = 0;

  private spin = 0;
  basis: Basis;

  constructor(rail: Rail | null, private readonly settings: readonly number[], private readonly origin: V3,
      private readonly initialBasis: Basis, private readonly radius = 90) {
    this.basis = initialBasis;
    this.rail = rail && createRailInterpolator(rail, s16(settings[0]));
    this.rail?.init(0, 0);
    this.rail?.setPerPointVelocities(true);
    this.pos = [...(this.rail?.curPos ?? origin)];
  }

  step(kart?: MotionKart): void {
    if (this.frame++ < 300 + s16(this.settings[1]))
      return;
    const r = this.rail;
    const t = this.timer++;
    if (this.state === 0) {
      this.visible = false;
      this.spin = 0;
      this.basis = this.initialBasis;
      const peek = r ? r.calc() === RailStatus.SegmentEnd && r.curPoint.settings[1] === 1 : t > this.settings[0];
      if (r)
        this.pos = [...r.curPos];
      if (peek) {
        this.state = 1;
        this.timer = 0;
      }
    } else if (this.state === 1) {
      this.visible = true;
      this.pos = [...(r?.curPos ?? this.origin)];
      this.anim = { name: 'start', frame: t };
      if (t > 100) {
        this.state = 3;
        this.timer = 0;
      }
    } else {
      const height = 65 * t - 1.35 * t * t;
      this.pos[1] = (r?.curPos ?? this.origin)[1] + height;
      this.anim = { name: 'jump', frame: t };
      // 0x806BA144: normal contact spins the airborne mole, never the emerging one.
      if (this.spin || kart?.touches(this.pos, this.radius)) {
        this.spin += 10;
        this.basis = rotated(this.initialBasis, this.initialBasis[2], this.spin * deg);
      }
      if (height < 0) {
        this.state = 0;
        this.timer = 0;
      }
    }
  }
}

// ObjSunDS 0x806DE03C, 0x806DE1C8, 0x806DE1E4, 0x806DE408.
export class SunController implements RoutedPose {
  readonly rail: RailInterpolator;
  visible = true;
  scale: V3 = [1, 1, 1];
  private frame = 0;
  private wait = -1;
  private timer = 0;

  get launchIndex(): number {
    return this.wait >= 0 && this.timer === 31 ? this.rail.currPointIdx : -1;
  }

  constructor(rail: Rail, private readonly settings: readonly number[], public pos: V3, public basis: Basis) {
    this.rail = createRailInterpolator(rail, s16(settings[0]));
    this.rail.init(0, 0);
  }

  step(): void {
    if (this.frame++ < s16(this.settings[1]))
      return;
    const r = this.rail;
    if (r.calc() === RailStatus.SegmentEnd) {
      r.segmentT = 0;
      if (r.curPoint.settings[0]) {
        this.wait = r.curPoint.settings[0];
        this.timer = 0;
        r.setCurrVel(0);
      }
    }
    if (this.wait >= 0) {
      const t = this.timer++;
      let scale = this.scale[0];
      if (t > this.wait) {
        r.setCurrVel(r.speed);
        this.wait = -1;
      } else if (t >= 10 && t < 30) {
        scale = 1.5 - 0.5 * ((t - 30) / 20) ** 2;
      } else if (t >= 30 && t < 40) {
        scale = 0.7 + 0.8 * ((t - 40) / 10) ** 2;
      } else if (t >= 40 && t < 60) {
        scale = 1 + 0.3 * (1 - (t - 40) / 20) * Math.sin((t - 2) * Math.PI / 4);
      }
      this.scale = [scale, scale, scale];
    }
    this.pos = [...r.curPos];
  }
}

// ObjRmRing1 0x80811E48, 0x80812E48. Its timer drives the shake and fall without a route.
export class RingController implements RoutedPose {
  visible = true;
  phase = 0;
  timer = 0;
  private readonly durations: number[];

  constructor(settings: readonly number[], public pos: V3, public basis: Basis) {
    this.durations = [s16(settings[1]) * 60, s16(settings[2]) * 60, s16(settings[3])];
  }

  step(): void {
    if (!this.durations[0] || !this.visible)
      return;
    const t = ++this.timer;
    if (this.phase < 3 && t > this.durations[this.phase]) {
      this.phase++;
      this.timer = 0;
    } else if (this.phase === 1) {
      const offset = (t % 8) + 1;
      this.pos[1] += 3 * (offset > 4 ? 4 - offset : offset);
    } else if (this.phase === 3) {
      this.pos[1] -= t * 0.1;
      if (this.pos[1] < -10000)
        this.phase = 4;
    } else if (this.phase === 4) {
      this.visible = false;
    }
  }
}
