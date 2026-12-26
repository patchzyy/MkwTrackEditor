import { getPointHermite } from '../../../vendor/noclip.website/src/Spline';
import { Joint, solveChain } from './chain';
import { FLOOR, OBJECT_COLLIDABLE, type FloorProbe } from './floor';
import type { MotionRandom } from './flocks';
import type { MovingGroup, MovingPart } from './groups';
import { basisTangentTo, identityBasis, orthonormalBasis, rotateXZByYaw, type AnimState, type Basis, type MotionKart, type RoutedPose } from './objects';
import { s16, v3, type V3 } from './rail';
import { rotated } from './scenery';

const up: V3 = [0, 1, 0];
const deg = Math.PI / 180;
const flat = (v: V3): V3 => [v[0], 0, v[2]];
const dir = (v: V3): V3 => v3.normalize(flat(v));

// ObjPoihana 0x80747CFC, 0x80748D98, 0x80749378, 0x80749924, 0x80749B00, 0x8074A104.
export class CataquackController implements RoutedPose {
  pos: V3;
  basis = identityBasis();
  visible = true;
  anim: AnimState = { name: 'walk', frame: 0 };
  private state: 'walk' | 'chase' | 'throw' = 'walk';
  private timer = 0;
  private chased = false;
  private target: V3 | null = null;
  private velocity: V3 = [0, 0, 0];
  private vertical = 0;
  private normal = up;
  private heading: V3 = [0, 0, 1];

  constructor(private readonly origin: V3, private readonly range: number, private readonly radius: number,
      private readonly random: MotionRandom, private readonly floor: FloorProbe | null) {
    this.pos = [...origin];
  }

  private enter(state: 'walk' | 'chase' | 'throw'): void {
    this.state = state;
    this.timer = 0;
    this.target = null;
    if (state !== 'chase')
      this.anim = { name: state, frame: 0 };
  }

  private face(delta: V3): V3 {
    const aim = flat(delta);
    if (v3.dot(aim, aim) <= 1.1920929e-7)
      return aim;
    this.heading = v3.normalize(aim);
    return this.heading;
  }

  private wander(race: boolean): void {
    if (!this.target) {
      const sum = Math.abs(this.pos[0] + this.pos[2]);
      const rem = Math.trunc(sum * 0.1) % 100 + Math.trunc(sum * 100) % 100;
      const rand = (n: number) => race ? this.random.float() : (rem * n % 100) / 100;
      const offset = v3.normalize([rand(1) - 0.5, 0, rand(7) - 0.5]);
      this.target = v3.add(this.origin, v3.scale(offset, 1000 + rand(3) * 1000));
      this.face(v3.sub(this.target, this.pos));
    }
    const delta = flat(v3.sub(this.target, this.pos));
    this.velocity = v3.lerp(this.velocity, v3.scale(v3.normalize(delta), 7), 0.05);
    if (v3.length(delta) < 200)
      this.target = null;
    this.anim.frame++;
  }

  step(kart?: MotionKart): void {
    const delta = kart && v3.sub(this.pos, kart.pos);
    const nearby = kart && delta && Math.abs(delta[0]) <= 7000 && Math.abs(delta[2]) <= 7000 &&
      (Math.abs(kart.speed) <= 30 || v3.dot(v3.normalize(delta), v3.normalize(kart.velocity)) >= -0.3);
    this.timer++;
    if (this.state === 'throw') {
      this.anim.frame++;
    } else if (this.state === 'chase' && kart && delta) {
      const heading = v3.scale(dir(kart.front), kart.speed > 0 ? 1 : -1);
      const lead = Math.max(0, v3.dot(delta, heading)) * 0.7;
      const direction = this.face(v3.sub(v3.scale(heading, lead), delta));
      this.velocity = v3.scale(direction, this.timer > 19 ? 18.9 : 0);
      if (this.timer > 18)
        this.anim.frame += 2.7;
    } else {
      this.wander(!!kart);
    }
    const turn = this.state === 'walk' ? 0.1 : this.state === 'throw' ? 1 : 0.4;
    const facing = v3.normalize(v3.lerp(this.basis[2], this.heading, turn));
    const normal = this.state === 'throw' ? this.basis[1] : v3.normalize(v3.lerp(this.basis[1], this.normal, 0.1));
    this.basis = basisTangentTo(normal, facing);
    if (this.floor)
      this.vertical -= 1.2;
    this.pos = v3.add(this.pos, this.velocity);
    this.pos[1] += this.vertical;
    const center = v3.sub(this.pos, v3.scale(this.normal, 160));
    const hit = this.floor?.(...center, 100, OBJECT_COLLIDABLE);
    if (hit) {
      this.pos = v3.add(this.pos, hit.offset);
      if (hit.mask & FLOOR) {
        this.normal = hit.normal;
        this.vertical = 0;
      }
    }
    const home = v3.length(flat(v3.sub(this.pos, this.origin))) <= this.range;
    if (this.state === 'throw') {
      if (this.timer > 80)
        this.enter('walk');
    } else if (kart?.touches(this.pos, this.radius)) {
      this.enter('throw');
      this.velocity = [0, 0, 0];
      this.face(v3.sub(kart.pos, this.pos));
    } else if (this.state === 'chase') {
      if (!nearby || !home)
        this.enter('walk');
    } else if (nearby && home && this.timer >= (this.chased ? 240 : 30)) {
      this.enter('chase');
      this.chased = true;
    }
  }
}

// ObjWanwan::initTransformKeyframes 0x806E8A60. The chain socket follows the head animation.
function socketCurve(keys: [number, number, number][]): number[] {
  const values: number[] = [];
  for (let i = 1; i < keys.length; i++) {
    const [from, a, slopeA] = keys[i - 1], [to, b, slopeB] = keys[i];
    for (let frame = from; frame <= to; frame++)
      values[frame] = getPointHermite(a, b, slopeA, slopeB, (frame - from) / (to - from));
  }
  return values;
}
const socketPitch = socketCurve([[0, 0, 2], [5, 10, -1.111111], [9, -10, -1.111111], [14, 0, 2]]);
const socketY = socketCurve([[0, 0, -9.1166658], [3, -27.35, 3.75], [9, 33.75, 2.4863639], [14, 0, -6.75]]);
const socketZ = socketCurve([[0, 0, -6.75], [5, -33.75, -4.8214278], [7, -33.75, 8.4375],
  [9, 0, 14.464999], [11, 24.11, 0], [14, 0, -8.0366669]]);

// 0x806E8520. Intercept the horizontal kart trajectory at a charge speed of 120.
function intercept(pos: V3, kart: MotionKart): V3 {
  const delta = flat(v3.sub(kart.pos, pos));
  let velocity = flat(kart.velocity);
  let speed = Math.max(0.01, v3.length(velocity) * 1.3);
  if (speed > 120 && v3.dot(velocity, delta) > 0) speed = 60;
  velocity = v3.scale(v3.normalize(velocity), speed);
  const a = 120 ** 2 - speed ** 2, b = -v3.dot(velocity, delta), c = -v3.dot(delta, delta);
  const root = Math.sqrt(b * b - a * c);
  const times = a === 0 ? [-c / (2 * b)] : [(-b - root) / a, (-b + root) / a];
  const time = times.find(t => t > 0 && t <= 100000) ?? 100;
  return dir(v3.add(delta, v3.scale(velocity, time)));
}

// ObjWanwan 0x806E4224, 0x806E4F2C, 0x806E56C4, 0x806E6208, 0x806E6F6C, 0x806E79E4.
export class ChompController implements MovingGroup {
  readonly parts: MovingPart[];
  private readonly head: MovingPart;
  private readonly anchor: V3;
  private readonly length: number;
  private readonly distance: number;
  private readonly center: V3;
  private readonly joints: Joint[];
  private lastSocket: V3;
  private readonly lengths: number[];
  private readonly twists: number[];
  private normal = up;
  private targetNormal = up;
  private tangent: V3 = [1, 0, 0];
  private velocity: V3 = [0, 0, 0];
  private target: V3 = [0, 0, 0];
  private speed = 0;
  private vertical = 0;
  private pitch = 0;
  private turn = 0;
  private angle = 0;
  private state = -1;
  private next = 0;
  private timer = 0;
  private frame = 0;
  private idle = 0;
  private attacked = false;
  private retargeted = false;
  private taut = false;
  private still = false;
  private grounded = false;

  constructor(private readonly settings: readonly number[], origin: V3, basis: Basis, private readonly random: MotionRandom,
      private readonly floor: FloorProbe | null) {
    this.length = s16(settings[0]);
    this.distance = 4800 + s16(settings[2]);
    this.anchor = v3.add(origin, [0, 20, 0]);
    const pos = v3.add(this.anchor, [-this.length / 2, 600, -this.length / 2]);
    this.center = [s16(settings[3]) * 10 || pos[0], pos[1], s16(settings[4]) * 10 || pos[2]];
    this.head = { pos, basis: basisTangentTo(up, this.tangent), visible: true, scale: [2, 2, 2] };
    const count = Math.max(1, Math.trunc(Math.hypot(this.length, 600) / 270) - 1);
    const socket = this.lastSocket = this.socket();
    this.joints = Array.from({ length: count + 1 }, (_, i) => new Joint(v3.lerp(socket, this.anchor, i / count)));
    this.lengths = Array(count).fill(270);
    this.twists = Array(count).fill(0);
    this.parts = [this.head, { pos: origin, basis, visible: true }];
    for (let i = 0; i <= count; i++)
      this.parts.push({ pos: i ? this.joints[i - 1].pos : socket, basis: this.head.basis, visible: true, scale: [2, 2, 2] });
    this.placeChain();
  }

  private enter(kart?: MotionKart): void {
    this.state = this.next;
    this.timer = 0;
    this.velocity = [0, 0, 0];
    this.speed = 0;
    const home = flat(v3.sub(this.anchor, this.head.pos));
    if (this.state === 0) {
      this.retargeted = false;
      const sign = v3.cross(home, this.tangent)[1] <= 0 ? -1 : 1;
      const heading = rotateXZByYaw((39.6 + this.random.float(19.8)) * sign * deg, dir(home));
      this.target = v3.scale(heading, this.length * (this.length < 3000 ? 0.5 : 0.7));
    } else if (this.state === 1) {
      this.turn = 0;
      this.angle = (79.2 + this.random.float(39.6)) * (this.random.float() >= 0.5 ? -1 : 1);
    } else if (this.state === 5) {
      this.pitch = this.idle = 0;
      this.anchor[1] += 30;
      this.taut = this.still = false;
      this.attacked = true;
      if (kart) {
        this.target = intercept(this.head.pos, kart);
      } else {
        const arc = this.settings[6] || 30;
        const aim = dir(v3.sub(this.center, this.anchor));
        const heading = rotateXZByYaw((this.random.float(arc * 2) - arc) * deg, aim);
        this.target = dir(v3.add(home, v3.scale(heading, this.distance)));
      }
    } else if (this.state === 6) {
      this.pitch = 30;
      this.anchor[1] -= 30;
      this.target = dir(home);
    }
  }

  private wander(kart?: MotionKart): void {
    if (this.state <= 1) {
      if (this.state === 1 && Math.abs(this.turn) < Math.abs(this.angle))
        this.turn += Math.sign(this.angle) * 0.3;
      const offset = this.state === 0 ? this.target : rotateXZByYaw(this.turn * deg, this.target);
      const delta = flat(v3.sub(v3.add(this.anchor, offset), this.head.pos));
      const distance = v3.length(delta);
      if (this.state === 0) {
        if (!this.retargeted && distance < this.length * 0.55) {
          const sign = v3.cross(this.target, v3.sub(this.center, this.anchor))[1] <= 0 ? -1 : 1;
          this.target = rotateXZByYaw((19.8 + this.random.float(9.9)) * sign * deg, this.target);
          this.retargeted = true;
        }
        if (distance < 300) this.next = 2;
      } else {
        this.target = v3.scale(this.target, 0.999);
        if (Math.abs(this.turn) > Math.abs(this.angle) && distance < 400) this.next = 0;
      }
      this.tangent = dir(v3.lerp(this.tangent, dir(delta), 0.04));
      if (this.speed < 8) {
        this.speed += 0.5;
        this.velocity = v3.add(this.velocity, v3.scale(this.tangent, 0.5));
      } else this.velocity = v3.scale(this.tangent, 8);
    } else if (this.state === 2) {
      this.pitch -= 2.4;
      if (Math.abs(this.pitch) > 60) this.next = 3;
    } else if (this.state === 3) {
      this.pitch = -60 * Math.cos(this.timer * 2 * Math.PI / 35);
      if (this.timer > 17.5) this.next = 4;
    } else {
      this.pitch -= 4;
      if (Math.abs(this.pitch) < 2) this.next = 1;
    }
    if (kart) {
      this.center[1] = this.head.pos[1];
      const delta = v3.sub(kart.pos, this.center);
      const cooldown = this.settings[1] || 0;
      if (this.idle >= cooldown && (!this.attacked || this.idle > 4 * cooldown) &&
          v3.length(delta) < this.distance && v3.dot(delta, kart.velocity) < 0)
        this.next = 5;
    } else if (this.idle >= (this.settings[5] || 300)) this.next = 5;
    this.idle++;
  }

  private charge(): void {
    if (this.timer > 120) this.next = 6;
    this.pitch = Math.min(30, this.pitch + 1.2);
    this.tangent = dir(v3.lerp(this.tangent, this.target, 0.4));
    if (this.taut) {
      if (!this.still) {
        const socket = this.socket();
        const away = flat(v3.sub(socket, this.anchor));
        this.target = dir(v3.sub(v3.add(socket, away), this.head.pos));
        const reach = v3.length(flat(v3.sub(this.head.pos, socket)));
        const shift = v3.add(socket, v3.scale(dir(away), reach));
        this.head.pos = [shift[0], this.head.pos[1], shift[2]];
        this.tangent = dir(v3.add(this.tangent, dir(away)));
      }
      this.still = true;
      this.vertical = 0;
      this.velocity = v3.scale(this.velocity, -0.85);
    } else this.velocity = v3.scale(this.tangent, 120);
  }

  step(kart?: MotionKart): void {
    if (this.state !== this.next) this.enter(kart);
    if (this.state === 5) {
      this.charge();
    } else {
      if (this.state === 6) {
        if (Math.abs(this.pitch) > 2) this.pitch -= 2;
        this.velocity = v3.scale(this.target, 22.5);
        if (this.timer > 90) this.next = 0;
      } else this.wander(kart);
      if (this.grounded) this.vertical = 12;
    }
    this.vertical -= 2.5;
    const head = this.head;
    head.pos = v3.add(head.pos, this.velocity);
    head.pos[1] += this.vertical;
    this.normal = v3.normalize(v3.lerp(this.normal, this.targetNormal, 0.1));
    const base = basisTangentTo(this.state === 5 ? up : this.normal, this.tangent);
    head.basis = rotated(base, base[0], this.pitch * deg);
    if (this.state === 5) {
      const delta = v3.sub(this.socket(), this.anchor);
      const excess = v3.length(delta) - this.lengths.length * 270;
      if (excess > 0 || this.still) {
        this.taut = true;
        head.pos = v3.add(head.pos, v3.scale(v3.normalize(delta), 35 - excess));
      }
    }
    const hit = this.floor?.(head.pos[0], head.pos[1] - 570, head.pos[2], 30);
    this.grounded = !!hit;
    if (hit) {
      head.pos[1] += v3.length(hit.offset);
      this.targetNormal = hit.normal;
    } else if (!this.floor && head.pos[1] < this.parts[1].pos[1] + 600) {
      head.pos[1] = this.parts[1].pos[1] + 600;
      this.grounded = true;
    }
    if (head.pos[1] < this.anchor[1] - 1000) {
      head.pos[1] = this.anchor[1] + 1000;
      this.vertical = 0;
    }
    this.placeChain();
    this.timer++;
    this.frame++;
  }

  private socket(): V3 {
    const { pos, basis } = this.head;
    return v3.add(v3.sub(pos, v3.scale(basis[2], 780)), v3.scale(basis[1], 40));
  }

  private placeChain(): void {
    const head = this.head, link = this.parts[2];
    const frame = this.state === 5 ? 0 : this.frame % 15;
    head.anim = { name: 'wanwan', frame };
    link.basis = rotated(head.basis, head.basis[0], socketPitch[frame] * deg);
    const origin = v3.add(v3.add(head.pos, v3.scale(head.basis[1], socketY[frame] * 2)), v3.scale(head.basis[2], socketZ[frame] * 2));
    link.pos = v3.sub(origin, v3.scale(link.basis[2], 500));
    const count = this.lengths.length;
    const joint = this.joints[0];
    const socket = v3.add(v3.sub(link.pos, v3.scale(link.basis[2], 280)), v3.scale(link.basis[1], 40));
    joint.pos = this.state === 5 ? socket : v3.lerp(socket, this.lastSocket, 0.2);
    this.lastSocket = socket;
    const pin = this.joints[count];
    const previous = this.joints[count - 1].pos;
    const end = v3.add(this.anchor, v3.scale(v3.normalize(v3.sub(this.anchor, previous)), 120));
    const pinned = v3.length(v3.sub(previous, end)) > 270;
    if (pinned) {
      pin.pos = end;
      pin.velocity = [0, 0, 0];
    }
    solveChain(this.joints, this.lengths, this.floor, { center: head.pos, rolling: false });
    if (pinned) pin.pos = end;
    for (let i = count - 1; i >= 0; i--) {
      const part = this.parts[i + 3], current = this.joints[i], next = this.joints[i + 1];
      const delta = v3.sub(current.pos, next.pos);
      const axis = v3.normalize(delta);
      if (i && v3.length(delta) > 297) current.pos = v3.add(next.pos, v3.scale(axis, 297));
      const twist = current.grounded ? (i % 2 ? -1 : 1) * Math.PI / 7 : i % 2 ? 0 : Math.PI / 2;
      this.twists[i] += (twist - this.twists[i]) * 0.1;
      part.pos = current.pos;
      part.basis = rotated(orthonormalBasis(axis), axis, this.twists[i]);
    }
  }
}
