import { Joint, solveChain } from './chain';
import type { MovingGroup, MovingPart } from './groups';
import { FLOOR, OBJECT_COLLIDABLE } from './floor';
import { ITEMBOX_SCALE, ItemboxController, basisTangentTo, identityBasis, orthonormalBasis, rotateAxisAngle, type Basis, type FloorProbe, type MotionKart, type RoutedPose } from './objects';
import { createRailInterpolator, RailStatus, s16, v3, type Rail, type RailInterpolator, type V3 } from './rail';
import { rotated } from './scenery';

const up: V3 = [0, 1, 0];
const deg = Math.PI / 180;
const project = (v: V3, n: V3) => v3.sub(v, v3.scale(n, v3.dot(v, n)));

// ObjRock 0x8076F384, 0x8076F590, 0x8076F768, 0x8076FA60.
// ObjKoopaBall 0x807703D0, 0x80770F4C, 0x80771248, 0x80771324, 0x80771624.
export class RollingController implements MovingGroup {
  readonly rail: RailInterpolator;
  readonly parts: MovingPart[];
  private readonly ball: MovingPart;
  private readonly base: Basis;
  private readonly initialY: number;
  private readonly speed: number;
  private readonly koopa: boolean;
  private cooldown: number;
  private explosion = 0;
  private horizontal: V3 = [0, 0, 0];
  private vertical: number;
  private angle = 0;
  private angularSpeed = 3;

  constructor(rail: Rail, private readonly settings: readonly number[], pos: V3, private readonly scaleX: number,
      private readonly floor: FloorProbe | null, private readonly explosionFrames?: number, private readonly radius = 200) {
    this.koopa = explosionFrames !== undefined;
    this.speed = this.koopa ? 400 : s16(settings[2]);
    this.cooldown = this.koopa ? 221 : s16(settings[0]);
    this.vertical = this.koopa ? -30 : s16(settings[3]);
    const r = this.rail = createRailInterpolator(rail, this.speed);
    r.init(0, 0);
    r.setCurrVel(this.speed);
    r.calc();
    this.initialY = r.curPos[1];
    this.base = orthonormalBasis(r.curTangentDir);
    this.ball = { visible: !this.koopa, pos: [pos[0], this.initialY, pos[2]], basis: this.base };
    this.parts = [this.ball];
    if (this.koopa) {
      this.parts.push({ visible: false, pos: [...pos], basis: identityBasis(), scale: [2, 2, 2], anim: { name: 'bombCore', frame: 0 } });
      this.parts.push({ visible: false, pos: [...pos], basis: rotated(identityBasis(), up, Math.PI / 2), scale: [1, 1, 1] });
    }
  }

  step(kart?: MotionKart): void {
    const r = this.rail;
    if (this.ball.visible) {
      // ObjRock::OnCollision (0x80770068) breaks only undersized rocks on a regular hit.
      if (!this.koopa && this.scaleX < 1 && kart?.touches(this.ball.pos, this.radius * this.scaleX))
        this.breakRock();
      else
        this.advance();
    } else if (this.explosion > 0) {
      const core = this.parts[1];
      core.pos = [...this.ball.pos];
      core.anim!.frame++;
      if (--this.explosion === 0) {
        core.visible = false;
        this.ball.scale = [1.01, 1.01, 1.01];
        r.init(0, 0);
        this.ball.pos = [r.curPos[0], this.initialY, r.curPos[2]];
      }
    } else if (this.cooldown < 0) {
      this.ball.visible = true;
      r.setCurrVel(this.speed);
      this.angularSpeed = 3;
      this.vertical = this.koopa ? -30 : s16(this.settings[3]);
      this.cooldown = this.koopa ? 270 : s16(this.settings[1]);
    }
    this.cooldown--;
    if (this.koopa) {
      // The effect follows the position only (0x807707AC, 0x80770ADC).
      this.parts[2].visible = this.ball.visible;
      this.parts[2].pos = this.ball.pos;
    }
    this.horizontal = v3.scale(r.curTangentDir, r.currVel);
  }

  private breakRock(): void {
    this.ball.visible = false;
    this.rail.init(0, 0);
    this.rail.setCurrVel(this.speed);
    this.ball.pos[1] = this.initialY;
  }

  private advance(): void {
    const r = this.rail;
    const ball = this.ball;
    const status = r.calc();
    if (status === RailStatus.ChangingDirection) {
      if (this.koopa) {
        ball.visible = false;
        this.explosion = Math.max(1, this.explosionFrames!);
        const core = this.parts[1];
        core.visible = true;
        core.pos = [...ball.pos];
        core.anim!.frame = 0;
      } else {
        this.breakRock();
      }
    } else if (this.koopa && status === RailStatus.SegmentEnd) {
      this.vertical = 60;
      r.setCurrVel(400 / 3);
    }
    this.vertical -= 2;
    const [x, , z] = r.curPos;
    ball.pos = [x, ball.pos[1] + this.vertical, z];
    if (!this.koopa) {
      ball.pos[0] += this.horizontal[0];
      ball.pos[2] += this.horizontal[2];
    }
    const height = this.koopa ? 1000 : 240 * this.scaleX;
    const radius = this.koopa ? 100 : 50;
    const bottom = ball.pos[1] - height;
    const hit = this.floor?.(ball.pos[0], bottom + radius, ball.pos[2], radius);
    if (hit) {
      ball.pos = v3.add(ball.pos, hit.offset);
      this.vertical *= this.koopa ? -0.4 : -0.3;
      this.angularSpeed = this.koopa ? Math.max(10, this.angularSpeed) :
        Math.max(360 * this.speed / (2 * Math.PI * height || 1), this.angularSpeed + 1);
    }
    this.angle += this.angularSpeed * deg * (this.koopa ? -1 : 1);
    if (this.koopa) {
      ball.basis = rotated(this.base, [1, 0, 0], this.angle);
    } else {
      const base = orthonormalBasis(v3.normalize([r.curTangentDir[0], 0, r.curTangentDir[2]]));
      ball.basis = rotated(base, base[0], this.angle);
    }
  }
}

// ObjVolcanoBallLauncher 0x806E3458, 0x806E3920. ObjVolcanoBall 0x806E3034, 0x806E327C.
export class VolcanoController implements MovingGroup {
  readonly parts: (MovingPart & { rail: RailInterpolator; landed: boolean })[];
  private readonly delay: number;
  private readonly cycle: number;
  private readonly accel: number;
  private readonly horizontalSq: number;
  private readonly endY: number;
  private readonly finalSq: number;
  private next = 0;
  private frame = 0;

  constructor(rail: Rail, settings: readonly number[]) {
    const start = rail.points[0].pos;
    const apex = rail.points.find(p => p.settings[0] === 1)?.pos[1] ?? 0;
    this.endY = rail.points[rail.pointCount - 1].pos[1];
    const speed = s16(settings[0]);
    this.delay = s16(settings[1]);
    this.cycle = s16(settings[2]);
    const [x, y, z] = v3.scale(v3.normalize(v3.sub(rail.points[1].pos, start)), speed);
    this.horizontalSq = x * x + z * z;
    this.accel = apex === start[1] ? 0 : y * y / (2 * (apex - start[1]));
    this.finalSq = 2 * this.accel * (apex - this.endY);
    const time = (y + Math.sqrt(Math.max(0, this.finalSq))) / this.accel;
    const count = this.cycle > 0 && Number.isFinite(time) && time > 0 ?
      Math.min(128, Math.max(1, Math.floor((time + s16(settings[3])) / this.cycle) + 2)) : 0;
    this.parts = Array.from({ length: count }, () => ({
      rail: createRailInterpolator(rail, speed), pos: [...start] as V3, basis: identityBasis(), visible: false, landed: false,
    }));
  }

  step(): void {
    if (!this.parts.length)
      return;
    const t = this.frame++ - this.delay;
    if (t === 0 || (t > 0 && t % this.cycle === this.cycle - 1)) {
      const ball = this.parts[this.next];
      this.next = (this.next + 1) % this.parts.length;
      ball.rail.init(0, 0);
      ball.pos = [...ball.rail.curPos];
      ball.visible = true;
      ball.landed = false;
    }
    for (const ball of this.parts) {
      if (ball.landed)
        ball.visible = false;
      if (!ball.visible)
        continue;
      const r = ball.rail;
      const verticalSq = this.finalSq - 2 * this.accel * (ball.pos[1] - this.endY);
      r.setCurrVel(Math.sqrt(this.horizontalSq + Math.max(0.01, verticalSq)));
      if (r.calc() === RailStatus.ChangingDirection) {
        ball.landed = true;
        continue;
      }
      const tangent: V3 = [...r.curTangentDir];
      if (Math.abs(tangent[1]) > 0.1)
        tangent[1] = 0.01;
      ball.basis = orthonormalBasis(v3.normalize(tangent));
      ball.pos = [...r.curPos];
    }
  }
}

// ObjWanwanT 0x8088A4BC, 0x8088A978, 0x8088AB04, 0x8088B87C.
export class RollingChompController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  visible = true;
  private frame = 0;
  private target: V3;
  private velocity: V3 = [0, 0, 0];
  private normal: V3;
  private axis: V3;
  private spin = 0;
  private readonly radius: number;

  constructor(rail: Rail, private readonly settings: readonly number[], origin: V3, public basis: Basis,
      scaleX: number, private readonly floor: FloorProbe | null) {
    this.rail = createRailInterpolator(rail, s16(settings[0]));
    this.rail.init(0, 0);
    this.rail.setCurrVel(0);
    this.radius = 296 * scaleX;
    this.normal = basis[1];
    this.axis = basis[0];
    this.target = v3.add(this.rail.curPos, [0, this.radius, 0]);
    this.pos = settings[1] ? v3.add(origin, [0, this.radius, 0]) : [...this.target];
  }

  step(): void {
    const t = this.frame++;
    const r = this.rail;
    const start = s16(this.settings[4]);
    const release = s16(this.settings[5]);
    if (t >= release) {
      if (t === release)
        r.setCurrVel(r.speed);
      r.calc();
      const period = s16(this.settings[3]);
      const phase = t >= start && period > 0 ? (t - start) % period / period : 0;
      const side = v3.normalize(v3.cross(up, r.curTangentDir));
      const offset = s16(this.settings[2]) * Math.sin(phase * 2 * Math.PI);
      this.target = v3.lerp(this.target, v3.add(r.curPos, v3.scale(side, offset)), 0.05);
    }
    if (t < start)
      return;
    this.velocity[1] -= 103 * 0.08;
    const previous = this.pos;
    this.pos = v3.add(previous, v3.scale(this.velocity, 0.7));
    const hit = this.floor?.(...this.pos, this.radius, OBJECT_COLLIDABLE, true);
    if (hit) {
      this.pos = v3.add(this.pos, hit.offset);
      const direction = v3.normalize(hit.offset);
      const impact = v3.dot(this.velocity, direction);
      if (impact < 0)
        this.velocity = v3.sub(this.velocity, v3.scale(direction, impact * 1.6));
      const delta = v3.sub(this.pos, previous);
      const axis = v3.cross(this.normal, delta);
      if (v3.length(axis))
        this.axis = v3.normalize(v3.lerp(this.axis, v3.normalize(axis), 0.35));
      if (v3.dot(hit.offset, hit.offset) > 1.1920929e-7)
        this.normal = v3.normalize(v3.lerp(this.normal, direction, 0.05));
      if (hit.mask & FLOOR)
        this.steer();
      this.spin += (v3.length(project(delta, this.normal)) * 0.0007 - this.spin) * 0.9;
    }
    this.basis = rotated(this.basis, this.axis, this.spin);
  }

  private steer(): void {
    const to = project(v3.sub(this.target, this.pos), this.normal);
    if (!v3.length(to))
      return;
    const velocity = project(this.velocity, this.normal);
    const speed = v3.length(velocity);
    const desired = v3.normalize(to);
    const dir = speed ? v3.normalize(velocity) : desired;
    const axis = v3.cross(desired, dir);
    const turn = -Math.atan2(v3.length(axis), v3.dot(desired, dir)) * 0.04;
    const direction = rotateAxisAngle(turn, v3.length(axis) ? v3.normalize(axis) : this.normal, dir);
    const nextSpeed = speed + (Math.min(70, v3.length(to) * 0.3) - speed) * 0.1;
    this.velocity = v3.add(v3.sub(this.velocity, velocity), v3.scale(direction, nextSpeed));
  }
}

// ObjHwanwan 0x806C5354, 0x806C571C, 0x806C5DE0. Head 0x806E9A78, 0x806E9E10, 0x806E9FE4, 0x806EA784.
export class HoppingChompController implements MovingGroup {
  readonly rail: RailInterpolator;
  readonly parts: MovingPart[];
  private readonly boxes: { rail: RailInterpolator; pickup: ItemboxController }[] = [];
  private readonly head: MovingPart;
  private readonly lengths = [260, 260, 260, 260];
  private readonly joints: Joint[];
  private readonly twists = [0, 0, 0, 0];
  private previousAnchor: V3;
  private previousBasis: Basis;
  readonly boxStart: number;
  private frame = 0;
  private roll = -1;
  private pitch = 0;
  private vertical = 0;
  private grounded = false;
  private normal = up;
  private targetNormal = up;

  constructor(rail: Rail, settings: readonly number[], origin: V3, private readonly floor: FloorProbe | null) {
    const r = this.rail = createRailInterpolator(rail, s16(settings[0]));
    r.init(0, 0);
    r.setCurrVel(r.speed);
    this.head = { pos: v3.add(origin, [0, 400, 0]), scale: [2, 2, 2], basis: identityBasis(), visible: true };
    this.parts = [this.head];
    this.moveHead();
    this.moveHead();
    this.previousBasis = this.head.basis;
    this.previousAnchor = v3.sub(this.head.pos, v3.scale(this.head.basis[2], 500));
    this.joints = Array.from({ length: 5 }, (_, i) =>
      new Joint(v3.sub(this.previousAnchor, v3.scale(this.head.basis[2], 240 + 260 * i))));
    for (let i = 0; i < 5; i++)
      this.parts.push({ pos: i ? this.joints[i - 1].pos : this.previousAnchor, basis: this.head.basis, scale: [2, 2, 2], visible: true });
    this.boxStart = this.parts.length;
    for (let i = 0; i < Math.min(64, settings[1] & 255); i++) {
      const box = createRailInterpolator(rail, r.speed);
      const { idx, len } = r.locationBehind(900 + 1100 * (i + 1));
      box.init(0, idx);
      box.segmentT = len;
      const pickup = new ItemboxController(v3.add(box.curPos, [0, 200, 0]), []);
      this.boxes.push({ rail: box, pickup });
      this.parts.push({ pos: pickup.pos, basis: identityBasis(), visible: true, scale: ITEMBOX_SCALE });
    }
  }

  step(kart?: MotionKart): void {
    const r = this.rail;
    this.moveChain();
    if (r.calc() === RailStatus.SegmentEnd && r.curPoint.settings[1] === 1 && this.roll < 0)
      this.roll = 0;
    this.moveHead();
    // ObjItemboxChild 0x806C5070. Boxes are phased half a cycle apart.
    this.boxes.forEach(({ rail: box, pickup }, i) => {
      pickup.step(kart);
      box.calc();
      const phase = this.frame + (this.boxes.length - i - 1) * 10;
      let height = 200 + 125 / 3 * Math.sin(phase * Math.PI / 10);
      const t = this.roll - i * 10;
      if (t >= 0 && t <= 25)
        height += (125 - t) * Math.sin(t * 2 * Math.PI / 5);
      pickup.pos = v3.add(box.curPos, [0, height, 0]);
      const part = this.parts[this.boxStart + i];
      part.pos = pickup.drawPos;
      part.visible = pickup.visible;
      part.scale = pickup.scale;
    });
    this.frame++;
    if (this.roll >= 0 && ++this.roll > 60)
      this.roll = -1;
  }

  // The attachment and four loose links are separate wanwan_chn instances (0x806EACD4, 0x806C5BCC, 0x806C63B0).
  private moveChain(): void {
    const head = this.head;
    const anchor = this.parts[1];
    anchor.pos = v3.sub(head.pos, v3.scale(head.basis[2], 500));
    anchor.basis = head.basis;
    const origin = v3.lerp(anchor.pos, this.previousAnchor, 0.2);
    this.joints[0].pos = v3.add(v3.sub(origin, v3.scale(this.previousBasis[2], 280)), v3.scale(this.previousBasis[1], 40));
    this.previousAnchor = anchor.pos;
    this.previousBasis = anchor.basis;
    solveChain(this.joints, this.lengths, this.floor, { center: head.pos, rolling: this.roll >= 0 });
    for (let i = 0; i < this.lengths.length; i++) {
      const joint = this.joints[i];
      const twist = joint.grounded ? (i % 2 ? -1 : 1) * Math.PI / 7 : i % 2 ? 0 : Math.PI / 2;
      this.twists[i] += (twist - this.twists[i]) * 0.2;
      const part = this.parts[i + 2];
      part.pos = joint.pos;
      const dir = v3.normalize(v3.sub(joint.pos, this.joints[i + 1].pos));
      part.basis = rotated(orthonormalBasis(dir), dir, this.twists[i]);
    }
  }

  private moveHead(): void {
    if (this.roll >= 0) {
      this.pitch += 6;
    } else {
      if (this.grounded)
        this.vertical += 12;
      if (this.pitch > 360)
        this.pitch %= 360;
      this.pitch = this.pitch < 10 ? 0 : this.pitch + 3;
    }
    const [x, y, z] = this.rail.curPos;
    this.vertical -= 2.5;
    let height = this.head.pos[1] + this.vertical;
    const hit = this.floor?.(x, height - 400, z, 200);
    this.grounded = false;
    if (hit && height - 400 < y + 300) {
      this.grounded = true;
      this.targetNormal = hit.normal;
      this.vertical = 0;
      height += v3.length(hit.offset);
    } else if (!this.floor) {
      height = y + 400;
    }
    this.head.pos = [x, height, z];
    this.normal = v3.normalize(v3.lerp(this.normal, this.targetNormal, 0.1));
    const base = basisTangentTo(this.normal, this.rail.curTangentDir);
    this.head.basis = rotated(base, base[0], this.pitch * deg);
  }
}
