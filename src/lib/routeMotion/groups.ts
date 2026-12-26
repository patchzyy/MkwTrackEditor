import { Joint, solveChain } from './chain';
import { basisTangentTo, identityBasis, orthonormalBasis, rotateAxisAngle, rotateXZByYaw, type AnimState, type FloorProbe, type RoutedPose } from './objects';
import { createRailInterpolator, RailStatus, s16, v3, type Rail, type RailInterpolator, type V3 } from './rail';

export interface MovingPart extends RoutedPose {
  anim?: AnimState;
  scale?: V3;
}

export interface MovingGroup {
  readonly parts: readonly MovingPart[];
  step(): void;
}

const up: V3 = [0, 1, 0];
const forward: V3 = [0, 0, 1];
const horizontal = (v: V3): V3 => v3.normalize([v[0], 0, v[2]]);
const crossXZ = (a: V3, b: V3) => a[0] * b[2] - a[2] * b[0];

// ObjTruckWagonCart 0x806E01C0, 0x806E03E8, 0x806E0DF0, 0x806E1370. LOD 0x806DFD94.
class Cart implements MovingPart {
  readonly rail: RailInterpolator;
  pos: V3 = [0, 0, 0];
  basis = identityBasis();
  visible = false;
  anim: AnimState = { name: null, frame: 0 };
  private state = 0;
  private normal = up;
  private tangent = forward;
  private lastVelocity: V3 = [0, 0, 0];
  private fallSpeed = 0;
  private pitch = 0;
  private angularSpeed = 0;

  constructor(rail: Rail, speed: number, private readonly lod: boolean, private readonly normals: V3[], private readonly floor: FloorProbe | null) {
    this.rail = createRailInterpolator(rail, speed);
  }

  activate(index: number): void {
    this.rail.init(0, Math.min(this.rail.pointCount - 1, index));
    this.rail.setPerPointVelocities(!this.lod);
    this.visible = true;
    this.pos = [...this.rail.curPos];
    this.normal = up;
    this.tangent = forward;
    this.lastVelocity = [0, 0, 0];
    this.fallSpeed = this.rail.curTangentDir[1] * this.rail.speed;
    this.pitch = this.angularSpeed = this.state = 0;
    this.basis = this.lod ? orthonormalBasis(this.rail.curTangentDir) : identityBasis();
    if (!this.lod)
      this.setMode();
  }

  private setMode(): void {
    const mode = this.rail.curPoint.settings[1];
    if (this.state === 1 || mode > 2)
      return;
    this.state = mode;
    this.anim = { name: ['TruckWagon_run', 'TruckWagon_change', 'TruckWagon_lane'][mode], frame: 0 };
  }

  step(): void {
    if (!this.visible)
      return;
    const r = this.rail;
    const status = r.calc();
    if (status === RailStatus.ChangingDirection) {
      this.visible = false;
      return;
    }
    if (this.lod) {
      this.basis = orthonormalBasis(r.curTangentDir);
      this.pos = [...r.curPos];
      return;
    }
    if (status === RailStatus.SegmentEnd)
      this.setMode();
    this.anim.frame++;
    if (this.state === 1) {
      this.swing();
      return;
    }
    let normal = this.normals[r.nextPointIdx] ?? up;
    let tangent = r.curTangentDir;
    if (r.currPointIdx === 3 && this.floor) {
      const [x, , z] = r.curPos;
      const y = this.pos[1] - 15;
      const hit = this.floor(x, y + 50, z, 50);
      if (hit) {
        this.pos = v3.add([x, y, z], hit.offset);
        this.fallSpeed = 0;
        normal = hit.normal;
      } else {
        this.fallSpeed -= 2;
        this.pos = [x, y + this.fallSpeed, z];
        normal = this.normal;
        tangent = this.tangent;
      }
    } else {
      this.pos = [...r.curPos];
    }
    this.normal = v3.normalize(v3.lerp(this.normal, normal, 0.1));
    this.tangent = v3.normalize(v3.lerp(this.tangent, tangent, 0.1));
    this.basis = basisTangentTo(this.normal, this.tangent);
  }

  private swing(): void {
    const velocity = v3.scale(this.rail.curTangentDir, this.rail.currVel);
    const delta = v3.sub(velocity, this.lastVelocity);
    const force = Math.hypot(delta[0], delta[2]) * (crossXZ(velocity, this.lastVelocity) > 0 ? -1 : 1);
    this.angularSpeed = (this.angularSpeed + (force * Math.cos(this.pitch) - 3.9 * Math.sin(this.pitch)) / 1300) * 0.998;
    this.pitch += this.angularSpeed;
    this.lastVelocity = velocity;
    const tangent = horizontal(this.rail.curTangentDir);
    this.normal = v3.normalize(v3.lerp(this.normal, rotateAxisAngle(this.pitch, tangent, up), 0.1));
    this.tangent = horizontal(v3.lerp(this.tangent, tangent, 0.1));
    this.basis = [v3.normalize(v3.cross(this.normal, this.tangent)), this.normal, this.tangent];
    this.pos = v3.add(this.rail.curPos, v3.scale(v3.sub(up, this.normal), 710));
  }
}

// ObjTruckWagon 0x806E206C, 0x806E222C, 0x806E23A4.
export class MineCartController implements MovingGroup {
  readonly parts: Cart[];
  private frame = 0;
  private next = 0;
  private readonly first: number;
  private readonly cycle: number;

  constructor(rail: Rail, settings: readonly number[], floor: FloorProbe | null) {
    const lod = !!settings[3];
    this.first = s16(settings[1] ?? 0);
    this.cycle = this.first + s16(settings[2] ?? 0);
    const normals = rail.pointCount > 40 && floor ? rail.points.map(p => floor(...p.pos, 100)?.normal ?? up) : [];
    this.parts = Array.from({ length: lod ? 3 : 12 }, () => new Cart(rail, s16(settings[0]), lod, normals, floor));
    if (!lod) {
      for (let i = 6; i < 12; i++)
        this.parts[i].activate(Math.floor(rail.pointCount / 6) * (12 - i));
    }
  }

  private release(): void {
    this.parts[this.next].activate(0);
    this.next = (this.next + 1) % this.parts.length;
  }

  step(): void {
    if (this.frame === this.first)
      this.release();
    if (this.frame === this.cycle) {
      this.frame = 0;
      this.release();
    }
    this.frame++;
    for (const cart of this.parts)
      cart.step();
  }
}

// ObjHanachan 0x806C8A5C, 0x806C9860, 0x806C9BC0, 0x806C9F98, 0x806CAB5C.
const lengths = [360, 510, 510, 480, 510, 510];
export const wigglerModels = ['hanachan', ...[1, 2, 3, 4, 1, 2].map(n => 'hanachan_body' + n)];

class Link extends Joint implements MovingPart {
  visible = true;
  scale: V3 = [3, 3, 3];
  basis = identityBasis();
  anim: AnimState;

  constructor(pos: V3, readonly distance: number) {
    super(pos);
    this.anim = { name: distance === 0 ? 'head_walk' : 'walk', frame: 0 };
  }
}

export class WigglerController implements MovingGroup {
  readonly parts: Link[];
  readonly rail: RailInterpolator;
  private frame = 0;
  private waiting = false;
  private waitDuration = 0;
  private transition = false;
  private aligned = false;
  private turnLeft = -Infinity;
  private turnRight = -Infinity;
  private sway = 15;

  constructor(rail: Rail, speed: number, private readonly floor: FloorProbe | null, private readonly headWaitFrames: number) {
    this.rail = createRailInterpolator(rail, s16(speed));
    this.rail.init(0, 0);
    this.rail.setCurrVel(this.rail.speed);
    this.parts = [new Link([...this.rail.curPos], 0)];
    this.parts[0].basis = basisTangentTo(up, this.rail.curTangentDir);
    let distance = 0;
    for (const length of lengths) {
      distance += length;
      const link = new Link(v3.sub(this.rail.curPos, v3.scale(this.rail.curTangentDir, distance)), distance);
      link.basis = basisTangentTo(up, this.rail.curTangentDir);
      this.parts.push(link);
    }
  }

  step(): void {
    const before = horizontal(this.rail.curTangentDir);
    const status = this.rail.calc();
    if (this.transition) {
      this.transition = false;
      this.waiting = !this.waiting;
      this.turnLeft -= this.frame - 1;
      this.turnRight -= this.frame - 1;
      this.frame = 0;
      if (!this.waiting) {
        this.rail.setCurrVel(this.rail.speed);
        this.turnLeft = this.turnRight = -Infinity;
        this.sway = 15;
      }
    }
    if (this.waiting) {
      this.transition = this.frame > this.waitDuration;
    } else {
      if (status === RailStatus.SegmentEnd && this.rail.curPoint.settings[0] !== 0) {
        this.waitDuration = this.rail.curPoint.settings[0];
        this.rail.setCurrVel(0);
        this.transition = true;
      }
      const after = horizontal(this.rail.curTangentDir);
      const straight = v3.dot(before, after) >= 0.9995;
      if (this.aligned && !straight) {
        if (crossXZ(before, after) < 0)
          this.turnLeft = this.frame;
        else
          this.turnRight = this.frame;
      }
      this.aligned = straight;
    }
    this.moveChain();
    this.animate();
    this.frame++;
  }

  private animate(): void {
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      if (!this.waiting) {
        part.anim.name = i === 0 ? 'head_walk' : 'walk';
        part.anim.frame = this.frame * (1 + Math.max(0, i - 1) * 6 / 80);
      } else if (i === 0) {
        // The normal Wiggler's virtual function at 0x806CB588 returns 60.
        const t = this.frame - 60;
        if (t < 0)
          part.anim = { name: 'head_wait', frame: this.frame };
        else if (t < this.headWaitFrames)
          part.anim = { name: 'head_wait2', frame: t };
        else
          part.anim = { name: 'head_wait', frame: t - this.headWaitFrames };
      } else if (this.frame >= (i - 1) * 4) {
        part.anim = { name: 'wait', frame: this.frame - (i - 1) * 4 };
      } else {
        part.anim.frame += 1 + (i - 1) * 6 / 80;
      }
    }
  }

  private moveChain(): void {
    const head = this.parts[0];
    head.pos = [...this.rail.curPos];
    const left = this.frame - this.turnLeft < 80;
    const right = this.frame - this.turnRight < 80;
    const turn = left || right;
    if (this.waiting && !turn)
      this.sway = this.sway <= 1.25 ? 0 : this.sway - 0.25;
    const amplitude = left ? 25 : right ? -25 : this.sway;
    const period = turn ? 300 : 50;
    const wavelength = turn ? 5500 : 4000;
    const time = this.frame - (left ? this.turnLeft : right ? this.turnRight : 0);
    for (let i = 1; i < this.parts.length; i++) {
      const link = this.parts[i];
      const axis = rotateXZByYaw(Math.PI / 2, link.basis[2]);
      const phase = 2 * Math.PI * (time / period - link.distance / wavelength);
      link.pos = v3.add(link.pos, v3.scale(axis, amplitude * Math.sin(phase)));
      link.velocity = v3.scale(axis, 2 * Math.PI * amplitude / period * Math.cos(phase));
    }
    solveChain(this.parts, lengths, this.floor);
    for (let i = 0; i < this.parts.length; i++) {
      const link = this.parts[i];
      const dir = i === 0 ? v3.lerp(link.basis[2], this.rail.curTangentDir, 0.1) : v3.sub(this.parts[i - 1].pos, link.pos);
      link.basis = basisTangentTo(link.normal, dir);
    }
  }
}
