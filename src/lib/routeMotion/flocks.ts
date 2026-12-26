import { FLOOR, OBJECT_COLLIDABLE } from './floor';
import { basisTangentTo, identityBasis, orthonormalBasis, rotateXZByYaw, type AnimState, type FloorProbe } from './objects';
import type { MovingGroup, MovingPart } from './groups';
import { createRailInterpolator, RailStatus, s16, v3, type Rail, type RailInterpolator, type V3 } from './rail';

const up: V3 = [0, 1, 0];
const forward: V3 = [0, 0, 1];

// System::Random 0x805556A8. Kinoko's RaceManager uses the time trial seed.
export class MotionRandom {
  private state: bigint;

  constructor(seed = 0x74a1b095) {
    this.state = BigInt(seed >>> 0);
  }

  next(): number {
    this.state = BigInt.asUintN(64, this.state * 0x690379b2b2e3d431n + 0x508ebdn);
    return Number(this.state >> 32n);
  }

  integer(range: number): number {
    return Math.floor(this.next() * range / 4294967296);
  }

  float(range = 1): number {
    return Math.fround(Math.fround(this.next() / 4294967296) * range);
  }

  copy(): MotionRandom {
    const copy = new MotionRandom();
    copy.state = this.state;
    return copy;
  }
}

function separate(parts: MovingPart[], spacing: number, herd: boolean): void {
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const delta = v3.sub(parts[j].pos, parts[i].pos);
      const distance = v3.length(delta);
      if (distance >= spacing || !distance)
        continue;
      const push = v3.scale(delta, (spacing - distance) * (herd ? 1.5 : 1) / distance);
      parts[j].pos = v3.add(parts[j].pos, push);
      if (herd && i !== 0)
        parts[i].pos = v3.sub(parts[i].pos, push);
    }
  }
}

class Flyer implements MovingPart {
  basis = identityBasis();
  visible = true;
  constructor(public pos: V3, public velocity: V3, public anim: AnimState) {}
}

// ObjBird and seagull use the same hidden leader, 0x8077BD80, 0x8077C384, 0x8077C7F0, 0x8077C8F4.
export class FlockController implements MovingGroup {
  readonly parts: Flyer[];
  private readonly leader: RailInterpolator;

  constructor(rail: Rail, settings: readonly number[], random: MotionRandom, duration: number, private readonly floor: FloorProbe | null) {
    const speed = s16(settings[0]);
    this.leader = createRailInterpolator(rail, speed);
    this.leader.init(0, 0);
    this.leader.calc();
    this.leader.setCurrVel(speed);
    random.next();
    this.parts = Array.from({ length: Math.min(64, Math.max(1, s16(settings[1]) || 5)) }, () => {
      const anim = { name: 'flying', frame: random.float(duration) };
      const offset = (): number => random.float(1000) - 500;
      const z = offset(), y = offset();
      return new Flyer(v3.add(this.leader.curPos, [offset(), y, z]), [0, 0, speed], anim);
    });
  }

  step(): void {
    this.leader.calc();
    separate(this.parts, 300, false);
    for (const bird of this.parts) {
      let sum = this.leader.curPos;
      for (const other of this.parts)
        if (other !== bird)
          sum = v3.add(sum, other.pos);
      const toward = v3.sub(v3.scale(sum, 1 / this.parts.length), bird.pos);
      bird.velocity = v3.add(bird.velocity, v3.scale(v3.normalize(toward), 0.5));
      const limit = this.leader.speed * 1.2;
      if (v3.length(bird.velocity) > limit)
        bird.velocity = v3.scale(v3.normalize(bird.velocity), limit);
      bird.pos = v3.add(bird.pos, bird.velocity);
      bird.basis = orthonormalBasis(v3.normalize([bird.velocity[0], 0, bird.velocity[2]]));
      const hit = this.floor?.(...bird.pos, 100);
      if (hit)
        bird.pos = v3.add(bird.pos, hit.offset);
      bird.anim.frame++;
    }
  }
}

// ObjBasabasa 0x806B70D0, 0x806B74C4 and ObjBasabasaDummy 0x806B5E80, 0x806B6100.
export class BatController implements MovingGroup {
  readonly parts: (MovingPart & { rail: RailInterpolator; offset: V3; anim: AnimState })[];
  private readonly settings: number[];
  private readonly spacing: number;
  private next = 0;
  private timer: number;
  private frame = 0;

  constructor(rail: Rail, settings: readonly number[], private readonly random: MotionRandom) {
    this.settings = settings.map(s16);
    const [speed, interval, count] = this.settings;
    this.timer = interval;
    const valid = speed > 0 && interval > 0 && count > 0;
    this.spacing = valid ? Math.trunc(this.settings[5] / speed / count) : 0;
    const total = valid ? (Math.trunc(rail.pathLength / speed / interval) + 1) * count : 0;
    this.parts = Array.from({ length: Math.min(128, total) }, () => ({
      rail: createRailInterpolator(rail, speed), pos: [...rail.points[0].pos] as V3, offset: [0, 0, 0] as V3,
      basis: identityBasis(), anim: { name: 'fly', frame: 0 }, visible: false,
    }));
    // Setup initializes every pooled bat once before hiding it (0x806B7334).
    for (let i = 0; i < this.parts.length * 3; i++)
      random.next();
  }

  step(): void {
    const [, interval, count, width, height, , start] = this.settings;
    if (this.frame++ <= start || !this.parts.length)
      return;
    if (this.timer === interval + this.spacing * (this.next % count)) {
      const bat = this.parts[this.next];
      bat.rail.init(0, 0);
      bat.visible = true;
      bat.anim.frame = this.random.float(30);
      const y = this.random.float(height);
      bat.offset = [this.random.float(width) - width * 0.5, y, 0];
      if (++this.next % count === 0)
        this.timer = this.spacing * count;
      this.next %= this.parts.length;
    }
    this.timer++;
    for (const bat of this.parts) {
      if (!bat.visible)
        continue;
      const rail = bat.rail;
      if (rail.calc() === RailStatus.ChangingDirection) {
        bat.visible = false;
        continue;
      }
      bat.basis = orthonormalBasis(rail.curTangentDir);
      bat.pos = v3.add(rail.curPos, v3.add(v3.scale(bat.basis[0], bat.offset[0]), v3.scale(bat.basis[1], bat.offset[1])));
      bat.anim.frame++;
    }
  }
}

// ObjHeyho2Lift 0x80829764, 0x808298DC, 0x80829AA4. Riders 0x80829D68, 0x8082A010.
export class LiftController implements MovingGroup {
  readonly parts: MovingPart[] = [];
  readonly models: string[] = [];
  private readonly lifts: RailInterpolator[] = [];
  private readonly riders: { lift: number; x: number }[] = [];
  private readonly nextPoints: number[] = [];

  constructor(rail: Rail, random: MotionRandom) {
    for (let i = 0; i < 20; i++) {
      const lift = createRailInterpolator(rail, 30);
      lift.init(0, 0);
      lift.setCurrVel(30);
      const steps = Math.ceil(rail.pathLength / 20 * i / 30);
      for (let j = 0; j < Math.min(steps, 100000); j++)
        lift.calc();
      this.lifts.push(lift);
      this.models.push('heyho2');
      this.parts.push({ pos: [...lift.curPos], basis: basisTangentTo(up, lift.curTangentDir), visible: true });
    }
    for (let i = 10; i < 20; i++) {
      const count = random.integer(3);
      for (let j = 0; j < 2; j++) {
        const color = random.next() % 3;
        if (j >= count)
          continue;
        this.models.push(['heyho2_model_r', 'heyho2_model_y', 'heyho2_model_g'][color]);
        this.riders.push({ lift: i, x: count === 1 ? 0 : j === 0 ? -450 : 450 });
        this.parts.push({ pos: [0, 0, 0], basis: identityBasis(), visible: true });
      }
    }
    this.placeRiders();
  }

  private placeRiders(): void {
    this.riders.forEach(({ lift, x }, j) => {
      const chair = this.parts[this.lifts[lift - 10].curPoint.settings[0] ? lift - 10 : lift];
      const rider = this.parts[20 + j];
      rider.basis = chair.basis;
      rider.pos = v3.add(v3.add(chair.pos, v3.scale(chair.basis[0], x)), [0, -2820, 0]);
    });
  }

  step(): void {
    this.lifts.forEach((lift, i) => {
      lift.calc();
      this.parts[i].pos = [...lift.curPos];
      if (this.nextPoints[i] !== lift.nextPointIdx) {
        this.parts[i].basis = basisTangentTo(up, lift.curTangentDir);
        this.nextPoints[i] = lift.nextPointIdx;
      }
    });
    this.placeRiders();
  }
}

class Cow implements MovingPart {
  basis = identityBasis();
  visible = true;
  anim: AnimState = { name: 'wait', frame: 0 };
  velocity: V3 = [0, 0, 0];
  target: V3;
  tangent = forward;
  previous = forward;
  normal = up;
  floorNormal = up;
  grounded = false;
  turn = 0.05;
  stopping = false;
  topSpeed = 0;
  threshold = 0;
  timer = 0;
  state = -1;
  next = 0;
  frame = 0;

  constructor(public pos: V3, readonly offset: V3) {
    this.target = v3.add(pos, v3.scale(offset, 2));
  }

  face(normal: V3, speed: number): void {
    this.previous = this.tangent;
    this.tangent = v3.normalize(v3.lerp(this.tangent, v3.normalize(v3.sub(this.target, this.pos)), this.turn));
    this.normal = v3.normalize(v3.lerp(this.normal, normal, 0.1));
    this.basis = basisTangentTo(this.normal, this.tangent);
    this.anim.frame += this.anim.name === 'walk' ? speed * 0.3 : 1;
    this.frame++;
  }
}

// ObjCowHerd 0x806BEB54, 0x806BF064, 0x806BF114. Leader 0x806BD264, 0x806BDA70.
// Followers 0x806BE1A8, 0x806BE62C, 0x806BE794, 0x806BE9CC.
export class HerdController implements MovingGroup {
  readonly parts: Cow[];
  private readonly rail: RailInterpolator;
  private readonly start: number;
  private frame = 0;
  private speed = 0;

  constructor(rail: Rail, settings: readonly number[], position: V3, private readonly random: MotionRandom, private readonly floor: FloorProbe | null) {
    this.start = settings[2];
    this.rail = createRailInterpolator(rail, s16(settings[0]));
    this.rail.init(0, 0);
    this.rail.setCurrVel(s16(settings[1]));
    const leader = new Cow([...this.rail.curPos], [0, 0, 0]);
    leader.target = v3.add(leader.pos, v3.scale(this.rail.curTangentDir, 10));
    leader.turn = 1;
    leader.next = 2;
    this.parts = [leader];
    const count = Math.min(64, settings[0] & 255);
    for (let i = 0; i < count; i++) {
      const a = i * 2 * Math.PI / count;
      const offset: V3 = [600 * Math.cos(a), 0, 600 * Math.sin(a)];
      this.parts.push(new Cow(v3.add(position, offset), offset));
    }
  }

  private lead(cow: Cow): void {
    const r = this.rail;
    if (cow.next >= 0) {
      cow.state = cow.next;
      cow.next = -1;
      cow.stopping = false;
      cow.frame = 0;
      cow.anim = { name: ['wait', 'eat_st', 'walk'][cow.state], frame: 0 };
      if (cow.state === 1)
        cow.timer = 120 + this.random.integer(120);
    }
    if (cow.state === 0) {
      if (cow.frame > r.curPoint.settings[0])
        cow.next = 2;
    } else if (cow.state === 1) {
      if (cow.frame === 40)
        cow.anim = { name: 'eat', frame: 0 };
      if (cow.frame === cow.timer + 41)
        cow.anim = { name: 'eat_ed', frame: 0 };
      if (cow.frame === cow.timer + 100)
        cow.next = 2;
    } else {
      this.speed = cow.stopping ? this.speed - 0.1 : Math.min(4, this.speed + 0.1);
      if (this.speed < 0) {
        this.speed = 0;
        cow.next = r.curPoint.settings[1] ? 1 : 0;
      }
      r.setCurrVel(this.speed);
      if (r.calc() === RailStatus.SegmentEnd && r.curPoint.settings.some(Boolean))
        cow.stopping = true;
      cow.pos = v3.add(r.curPos, [0, -10, 0]);
      cow.target = v3.add(r.curPos, v3.scale(r.curTangentDir, 10));
    }
  }

  private follow(cow: Cow): number {
    const r = this.rail;
    if (cow.next >= 0) {
      cow.state = cow.next;
      cow.next = -1;
      cow.frame = 0;
      cow.stopping = false;
      cow.anim = { name: cow.state ? 'walk' : 'wait', frame: 0 };
      if (!cow.state) {
        cow.timer = 100 + this.random.integer(60);
        cow.threshold = 0.2 + this.random.float(0.8);
      } else {
        cow.topSpeed = 2 + this.random.float(2);
        if (cow.state === 1) {
          const a = r.curPoint.pos;
          const side = (r.curPos[0] - a[0]) * (cow.pos[2] - a[2]) - (cow.pos[0] - a[0]) * (r.curPos[2] - a[2]);
          const yaw = (Math.PI / 9 + this.random.float(Math.PI / 9)) * (side > 0 ? -1 : 1);
          cow.target = v3.add(cow.pos, v3.scale(v3.normalize(rotateXZByYaw(yaw, cow.tangent)), 400 + this.random.float(300)));
        } else {
          cow.turn = 0.01;
        }
      }
    }
    let accel = 0;
    const speed = Math.hypot(cow.velocity[0], cow.velocity[2]);
    if (cow.state === 0) {
      if (cow.frame > cow.timer)
        cow.next = 1;
    } else if (cow.stopping) {
      accel = -0.1;
      if (!speed) {
        cow.turn = 0.05;
        cow.next = 0;
      }
    } else {
      if (cow.state === 2)
        cow.target = v3.add(r.curPos, cow.offset);
      if (speed < cow.topSpeed) {
        cow.turn = 0.05;
        accel = 0.1;
      }
      const d = v3.sub(cow.target, cow.pos);
      cow.stopping = (cow.state === 2 ? v3.length(d) : Math.hypot(d[0], d[2])) < 200;
    }
    if (cow.state !== 2 && r.segmentT > cow.threshold)
      cow.next = 2;
    return accel;
  }

  step(): void {
    const active = this.frame++ >= this.start;
    const leader = this.parts[0];
    separate(this.parts, 400, true);
    if (active)
      this.lead(leader);
    leader.face(this.floor?.(...this.rail.nextPoint.pos, 100)?.normal ?? up, this.speed);
    for (let i = 1; i < this.parts.length; i++) {
      const cow = this.parts[i];
      if (v3.length(v3.sub(cow.pos, leader.pos)) > 4000)
        cow.next = 2;
      const accel = active ? this.follow(cow) : 0;
      const speed = Math.hypot(cow.velocity[0], cow.velocity[2]);
      cow.velocity = v3.add(cow.velocity, v3.add(v3.scale(cow.tangent, accel), v3.scale(v3.sub(cow.tangent, cow.previous), speed)));
      if (cow.tangent[0] * cow.velocity[0] + cow.tangent[2] * cow.velocity[2] < 0)
        cow.velocity[0] = cow.velocity[2] = 0;
      if (this.floor && !cow.grounded)
        cow.velocity[1] -= 2;
      cow.pos = v3.add(cow.pos, cow.velocity);
      const hit = this.floor?.(cow.pos[0], cow.pos[1] + 50, cow.pos[2], 50, OBJECT_COLLIDABLE);
      cow.grounded = !!hit;
      if (hit) {
        cow.pos = v3.add(cow.pos, hit.offset);
        cow.velocity[1] = 0;
        if (hit.mask & FLOOR)
          cow.floorNormal = hit.normal;
      }
      cow.face(cow.floorNormal, Math.hypot(cow.velocity[0], cow.velocity[2]));
    }
  }
}
