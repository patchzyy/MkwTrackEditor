// Each controller steps once per 60 Hz game frame and exposes a pose in game units.
// Addresses are PAL. Floor contacts use the preview's KCL probe.

import type { FloorProbe } from './floor';
import {
  RailStatus,
  createRailInterpolator,
  s16,
  v3,
  type Rail,
  type RailInterpolator,
  type V3,
} from './rail';

/** Rotation as the game stores it: columns x, y, z. */
export type Basis = [V3, V3, V3];

export interface MotionKart {
  pos: V3;
  velocity: V3;
  speed: number;
  front: V3;
  touches(center: V3, radius: number, halfAxis?: V3): boolean;
}

export interface MotionController {
  step(kart?: MotionKart): void;
}

export type { FloorProbe } from './floor';

const EY: V3 = [0, 1, 0];
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export function identityBasis(): Basis {
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
}

/** ObjectBase::SetRotTangentHorizontal 0x806B3BB0: up stays up, forward is the tangent flattened against it. */
export function basisTangentTo(up: V3, tangent: V3): Basis {
  const z = v3.normalize(v3.sub(tangent, v3.scale(up, v3.dot(tangent, up))));
  return [v3.cross(up, z), [...up], z];
}

/** ObjectBase::OrthonormalBasis 0x806B3CA4: forward is `v`, roll-free. */
export function orthonormalBasis(v: V3): Basis {
  const z: V3 = [v[0], Math.abs(v[1]) < 0.001 ? 0.001 : v[1], v[2]];
  const h = v3.normalize([v[0], 0, v[2]]);
  const c = v3.cross(h, z);
  const x = v3.normalize(z[1] > 0 ? v3.scale(c, -1) : c);
  return [x, v3.cross(z, x), z];
}

/** FUN_80537740: forward is the tangent, right is up x forward. */
function basisFromForwardUp(forward: V3, up: V3): Basis {
  const z = v3.normalize(forward);
  const x = v3.normalize(v3.cross(up, z));
  return [x, v3.cross(z, x), z];
}

function rotY(yaw: number): Basis {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return [[c, 0, -s], [0, 1, 0], [s, 0, c]];
}

function mulBasis(a: Basis, b: Basis): Basis {
  const col = (v: V3): V3 => v3.add(v3.add(v3.scale(a[0], v[0]), v3.scale(a[1], v[1])), v3.scale(a[2], v[2]));
  return [col(b[0]), col(b[1]), col(b[2])];
}

function interpolate(t: number, from: V3, to: V3): V3 {
  return v3.add(from, v3.scale(v3.sub(to, from), t));
}

function landOnFloor(pos: V3, probe: FloorProbe, radius: number) {
  const hit = probe(pos[0], pos[1] + radius, pos[2], radius);
  if (hit) {
    pos[0] += hit.offset[0];
    pos[1] += hit.offset[1];
    pos[2] += hit.offset[2];
  }
  return hit;
}

export interface RoutedPose {
  pos: V3;
  basis: Basis;
  visible: boolean;
}

export interface AnimState {
  name: string | null;
  frame: number;
}

// ---------------------------------------------------------------------------------------------
// Cars and trucks: ObjectCarTGE (car_body, kart_truck, K_bomb_car, K_bomb_car1).
// ctor 0x806D5EE4, Setup 0x806D6B14, Update 0x806D6ECC, accel 0x806D7D70 / decel 0x806D7E0C,
// CalcPos 0x806D9000. Blinkers: ObjHighwayManager 0x806D2908 / 0x806D345C.
// ---------------------------------------------------------------------------------------------

export type CarKind = 'car' | 'truck' | 'bomb';
export type CarBlinker = 'left' | 'right' | 'off';

export interface CarOptions {
  kind: CarKind;
  /** GOBJ settings 0..2: start point, local speed, highway speed. */
  settings: readonly number[];
  scaleZ: number;
  scaleX?: number;
  collisionRadius?: number;
  floor: FloorProbe | null;
}

const TOLL_BOOTH_ACCEL = 200;
const BOMB_BLAST_FRAMES = 46;
const BOMB_REVIVE_FRAME = 300;

export class CarTgeController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis = identityBasis();
  bombFrame = -1;
  reviveScale: V3 | null = null;
  private recoveredFrame = 0;
  private halfSweep?: V3;
  blinker: CarBlinker = 'off';
  private state = 0;
  private nextState = -1;
  private currSpeed: number;
  private tangent: V3 = [0, 0, 0];
  private up: V3 = [0, 0, 0];
  private readonly localVel: number;
  private readonly highwayVel: number;
  private readonly floorNormals: V3[];

  constructor(rail: Rail, private readonly options: CarOptions) {
    this.rail = createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.localVel = s16(options.settings[1] ?? 0);
    this.highwayVel = s16(options.settings[2] ?? 0);
    this.floorNormals = rail.points.map((p) => options.floor?.(...p.pos, 100)?.normal ?? EY);

    const start = ((options.settings[0] ?? 0) & 0xffff) % rail.pointCount;
    this.rail.init(0, start);
    const speedSetting = rail.points[start].settings[1];
    if (speedSetting === 1)
      this.rail.setCurrVel(this.highwayVel);
    else if (speedSetting === 0)
      this.rail.setCurrVel(this.localVel);
    this.checkSpeedChange();
    this.pos = [...this.rail.curPos];
    this.currSpeed = this.rail.speed;
    this.updateSweep();
  }

  private updateSweep(): void {
    if (this.options.kind === 'bomb')
      this.halfSweep = this.currSpeed ? v3.scale(this.rail.curTangentDir, this.currSpeed * 0.5) : undefined;
  }

  private checkSpeedChange(): void {
    const cur = this.rail.curPoint.settings[1];
    const next = this.rail.nextPoint.settings[1];
    if (cur === 0 && next === 1)
      this.nextState = 1;
    else if (cur === 1 && next === 0)
      this.nextState = 2;
  }

  get visible(): boolean {
    return !CarTgeController.hidden(this.bombFrame);
  }

  static blasting(frame: number): boolean {
    return frame >= 0 && frame <= BOMB_BLAST_FRAMES;
  }

  static hidden(frame: number): boolean {
    return frame >= 0 && frame <= BOMB_REVIVE_FRAME;
  }

  step(kart?: MotionKart): void {
    if (this.nextState >= 0) {
      this.state = this.nextState;
      this.nextState = -1;
    }
    if (this.state === 1) {
      this.currSpeed += TOLL_BOOTH_ACCEL;
      if (this.currSpeed > this.highwayVel) {
        this.currSpeed = this.highwayVel;
        this.nextState = 0;
      }
      this.rail.setCurrVel(this.currSpeed);
    } else if (this.state === 2) {
      this.currSpeed -= TOLL_BOOTH_ACCEL;
      if (this.currSpeed < this.localVel) {
        this.currSpeed = this.localVel;
        this.nextState = 0;
      }
      this.rail.setCurrVel(this.currSpeed);
    }

    if (this.state === 1 || this.state === 2)
      this.updateSweep();
    if (this.rail.calc() === RailStatus.SegmentEnd) {
      this.checkSpeedChange();
      const blink = this.rail.curPoint.settings[0];
      if (blink === 1)
        this.blinker = 'left';
      else if (blink === 2)
        this.blinker = 'right';
      else if (blink === 0)
        this.blinker = 'off';
    }

    if (this.options.kind === 'bomb')
      this.stepBomb(kart);
    else
      this.calcCarPos();
  }

  // 0x806D7F58 / 0x806D8B5C. The rail keeps advancing under the stationary blast.
  private stepBomb(kart?: MotionKart): void {
    const scale = this.options.scaleX ?? this.options.scaleZ;
    if (this.bombFrame >= 0) {
      const frame = this.bombFrame++;
      if (frame < BOMB_BLAST_FRAMES) return;
      if (frame >= BOMB_REVIVE_FRAME && !this.recoveredFrame) {
        const t = frame - BOMB_REVIVE_FRAME;
        const height = 2.5 * Math.sin(t * TAU / 40);
        if (t <= 10 || height > scale) {
          const width = Math.min(scale, (t + 1) * 0.1);
          this.reviveScale = [width, height, width];
        } else {
          this.reviveScale = [scale, scale, scale];
          this.recoveredFrame = frame;
        }
      }
      if (this.recoveredFrame && frame > this.recoveredFrame + 5)
        this.bombFrame = -1;
    }

    this.calcBombPos();
    if (this.bombFrame >= 0 || !kart) return;
    const center = this.halfSweep ? v3.sub(this.pos, this.halfSweep) : this.pos;
    if (kart.touches(center, (this.options.collisionRadius ?? 100) * scale, this.halfSweep)) {
      this.bombFrame = 0;
      this.recoveredFrame = 0;
      this.reviveScale = null;
    }
  }

  private calcCarPos(): void {
    const length = this.options.kind === 'truck' ? 1600 : 1500;
    const t = length * this.options.scaleZ * 0.5;
    const behind = this.rail.evalOnPathBehind(t);
    const curPos = this.rail.curPos;
    const dir = v3.normalize(v3.sub(curPos, behind.pos));
    this.tangent = v3.add(this.tangent, v3.scale(v3.sub(dir, this.tangent), 0.1));
    this.tangent[1] = dir[1];
    this.tangent = v3.normalize(this.tangent);
    this.pos = v3.sub(curPos, v3.scale(this.tangent, t * 0.5));
    if (this.tangent[1] <= -0.05)
      this.pos[1] -= 5;
    this.up = orthonormalBasis(this.tangent)[1];
    this.basis = basisTangentTo(this.up, this.tangent);
  }

  private calcBombPos(): void {
    this.tangent = v3.normalize(interpolate(0.1, this.tangent, this.rail.curTangentDir));
    const a = this.floorNormals[Math.max(0, Math.min(this.floorNormals.length - 1, this.rail.currPointIdx))];
    const b = this.floorNormals[Math.max(0, Math.min(this.floorNormals.length - 1, this.rail.nextPointIdx))];
    const floorNormal = v3.normalize(interpolate(Math.max(0, Math.min(1, this.rail.segmentT)), a, b));
    this.up = v3.normalize(interpolate(0.1, this.up, floorNormal));
    this.pos = [...this.rail.curPos];
    this.basis = basisTangentTo(this.up, this.tangent);
  }
}

// ---------------------------------------------------------------------------------------------
// Goomba: ObjectKuribo. ctor 0x806DB184, Setup 0x806DB40C, Update 0x806DB5B0,
// reroute 0x806DC220, walk/calcAnim 0x806DCDDC, floor 0x806DCB58, rot 0x806DCC9C.
// It slides along the route but always faces the way it was placed.
// ---------------------------------------------------------------------------------------------

export interface KuriboOptions {
  settings: readonly number[];
  position: V3;
  /** The GOBJ rotation's forward (z) axis. */
  forward: V3;
  /** Frame count of the walk CHR0. */
  walkFrames: number;
  floor: FloorProbe | null;
}

export class KuriboController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis = identityBasis();
  visible = true;
  anim: AnimState = { name: 'walk_l', frame: 0 };
  private readonly animStep: number;
  private readonly speedStep: number;
  private readonly maxAnimTimer: number;
  private animTimer = 0;
  private frameCount = 0;
  private currSpeed = 0;
  private state = 0;
  private nextState = 1;
  private stateFrame = 0;
  private rot: V3 = [0, 0, 0];
  private floorNormal: V3 = [0, 1, 0];

  constructor(rail: Rail, private readonly options: KuriboOptions) {
    this.rail = createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.animStep = Math.fround(s16(options.settings[2] ?? 0) / 100);
    this.speedStep = Math.fround(s16(options.settings[1] ?? 0) / 100);
    this.pos = [...options.position];
    this.basis = basisTangentTo(EY, options.forward);
    this.rail.init(0, 0);
    this.rail.setCurrVel(0);
    this.maxAnimTimer = Math.max(1, options.walkFrames);
  }

  step(): void {
    this.animTimer = Math.fround(this.frameCount * this.animStep) % this.maxAnimTimer;

    if (this.nextState >= 0) {
      this.state = this.nextState;
      this.nextState = -1;
      this.stateFrame = 0;
    } else {
      this.stateFrame++;
    }

    if (this.state === 0) {
      if (this.rail.curPoint.settings[0] < this.stateFrame) {
        this.anim.name = this.rail.movementDirectionForward ? 'walk_l' : 'walk_r';
        this.nextState = 1;
      }
    } else {
      this.calcWalk();
    }
    this.checkFloor();
    this.rot = interpolate(0.1, this.rot, this.floorNormal);
    this.rot = v3.dot(this.rot, this.rot) > Number.EPSILON ? v3.normalize(this.rot) : [...EY];
    this.basis = basisTangentTo(this.rot, this.options.forward);
    this.anim.frame = this.animTimer;
    this.frameCount++;
  }

  private calcWalk(): void {
    const shouldMove = this.rail.movementDirectionForward
      ? this.animTimer > 15 && this.animTimer < 25
      : this.animTimer > 45 && this.animTimer < 55;
    this.currSpeed = Math.fround(shouldMove ? Math.min(10, this.currSpeed + this.speedStep) : Math.max(0, this.currSpeed - this.speedStep));
    this.rail.setCurrVel(this.currSpeed);
    this.pos = [this.rail.curPos[0], this.pos[1], this.rail.curPos[2]];
    if (this.rail.calc() === RailStatus.ChangingDirection) {
      this.nextState = 0;
      this.currSpeed = 0;
    }
  }

  private checkFloor(): void {
    if (this.state !== 0)
      this.pos[1] -= 2;
    if (this.options.floor === null) {
      this.pos[1] = this.rail.curPos[1];
      return;
    }
    const hit = landOnFloor(this.pos, this.options.floor, 50);
    if (hit)
      this.floorNormal = hit.normal;
  }
}

// ---------------------------------------------------------------------------------------------
// Crab: ObjCrab. Setup 0x80883844, Update 0x80883B98, LoadAnims 0x80886494 (walk_r, walk_l, wait).
// Walks sideways; it only turns to the route when it stops at a point.
// ---------------------------------------------------------------------------------------------

export interface CrabOptions {
  settings: readonly number[];
}

export class CrabController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis = identityBasis();
  visible = true;
  anim: AnimState = { name: 'walk_r', frame: 0 };
  /** Playback rate of the current clip. */
  animRate = 1;
  private readonly vel: number;
  private readonly faceBackwards: boolean;
  private stationary = false;
  private stillFrames = 0;
  private stillDuration = 0;

  constructor(rail: Rail, options: CrabOptions) {
    this.vel = s16(options.settings[0] ?? 0);
    this.faceBackwards = (options.settings[1] ?? 0) !== 0;
    this.rail = createRailInterpolator(rail, this.vel);
    this.rail.init(0, 0);
    this.pos = [...this.rail.curPos];
    this.faceRoute();
    this.startWalk();
  }

  private faceRoute(): void {
    let yaw = this.faceBackwards ? -Math.PI / 2 : Math.PI / 2;
    if (!this.rail.movementDirectionForward)
      yaw = -yaw;
    this.basis = mulBasis(basisFromForwardUp(this.rail.curTangentDir, EY), rotY(yaw));
  }

  private startWalk(): void {
    const forward = this.rail.movementDirectionForward;
    const useRight = this.faceBackwards ? !forward : forward;
    this.anim = { name: useRight ? 'walk_r' : 'walk_l', frame: 0 };
    this.animRate = this.vel / 9;
  }

  step(): void {
    if (this.stationary) {
      this.stillFrames++;
      if (this.stillFrames >= this.stillDuration) {
        this.rail.setCurrVel(this.vel);
        this.stationary = false;
        this.startWalk();
      }
    } else {
      const status = this.rail.calc();
      this.pos = [...this.rail.curPos];
      if (status === RailStatus.SegmentEnd || status === RailStatus.ChangingDirection) {
        const wait = s16(this.rail.curPoint.settings[0]);
        if (wait > 0) {
          this.rail.setCurrVel(0);
          this.stillDuration = wait;
          this.stillFrames = 0;
          this.stationary = true;
          this.faceRoute();
          this.anim = { name: 'wait', frame: 0 };
          this.animRate = 1;
        }
      }
    }
    this.anim.frame += this.animRate;
  }
}

// ---------------------------------------------------------------------------------------------
// Penguins. ObjPenguin (penguin_m / penguin_l share its Update 0x80775764): Setup 0x807756B0,
// calcWalk 0x807757A0, calcRot 0x80775B1C. They turn towards the route with a 0.2 lerp.
// ObjPenguinS (sliding penguins): Setup 0x807760B0, Update 0x80776198, calcRail 0x807768A0,
// CalcSliding 0x80776498, CalcReset 0x80776670. Clips: walk, dive, slider, stand_up.
// ---------------------------------------------------------------------------------------------

export interface PenguinOptions {
  settings: readonly number[];
  sliding: boolean;
  /** CHR0 frame counts by clip name, for the sliding penguin's one-shot clips. */
  clipFrames: Readonly<Record<string, number>>;
}

export class PenguinController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis = identityBasis();
  visible = true;
  anim: AnimState = { name: 'walk', frame: 0 };
  animRate = 1;
  private dir: V3;
  private state = 0;
  private timer = 0;

  constructor(rail: Rail, private readonly options: PenguinOptions) {
    this.rail = createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.rail.init(0, 0);
    this.dir = options.sliding ? [...this.rail.curTangentDir] : [0, 0, 1];
    this.pos = [...this.rail.curPos];
    this.basis = orthonormalBasis(this.dir);
  }

  private play(name: string, rate: number): void {
    this.anim = { name, frame: 0 };
    this.animRate = rate;
  }

  private clipFrames(name: string): number {
    return Math.max(1, Math.floor(this.options.clipFrames[name] ?? 1));
  }

  private walk(): void {
    if (this.options.sliding)
      this.calcSlidingRail();
    else
      this.rail.calc();
    this.pos = [...this.rail.curPos];
    this.dir = v3.normalize(interpolate(0.2, this.dir, this.rail.curTangentDir));
    this.basis = orthonormalBasis(this.dir);
  }

  private calcSlidingRail(): void {
    if (this.rail.calc() !== RailStatus.SegmentEnd)
      return;
    const setting = this.rail.curPoint.settings[0];
    if (setting === 0 && (this.state === 3 || this.state === 5)) {
      this.play('stand_up', 1);
      this.state = 4;
      this.timer = this.clipFrames('stand_up');
    } else if (setting === 1 && (this.state === 0 || this.state === 1 || this.state === 5)) {
      this.play('dive', 1);
      this.state = 2;
      this.timer = this.clipFrames('dive');
    } else if (setting === 2 && this.state === 0) {
      this.state = 1;
      this.animRate = 1;
    }
    this.rail.setCurrVel(this.rail.curPoint.settings[1]);
  }

  step(): void {
    if (!this.options.sliding) {
      this.walk();
    } else if (this.state === 0 || this.state === 3) {
      this.walk();
    } else if (this.state === 1) {
      // Getting ready to dive: the walk clip speeds up.
      this.animRate = Math.min(3, this.animRate + 0.03);
      this.walk();
    } else if (this.state === 2) {
      this.walk();
      if (--this.timer === 0) {
        this.play('slider', 1);
        this.state = 3;
      }
    } else if (this.state === 4) {
      this.walk();
      if (--this.timer === 0) {
        this.play('walk', 1);
        this.state = 0;
      }
    }
    this.anim.frame += this.animRate;
  }
}

// ---------------------------------------------------------------------------------------------
// Pokey: ObjSanbo. Setup 0x8077A1E8, move 0x8077A5F8, floor 0x8077A8B8.
// Keeps its placed facing; waits at the ends of back-and-forth routes.
// ---------------------------------------------------------------------------------------------

export interface SanboOptions {
  settings: readonly number[];
  position: V3;
  forward: V3;
  floor: FloorProbe | null;
  radius?: number;
  height?: number;
}

export class SanboController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  anim: AnimState = { name: 'move', frame: 0 };
  private up: V3 = [0, 1, 0];
  private yVel = 0;
  private standstill = false;
  private stillDuration = 0;

  constructor(rail: Rail, private readonly options: SanboOptions) {
    this.rail = createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.rail.init(0, 0);
    this.pos = [...options.position];
    this.basis = basisTangentTo(this.up, options.forward);
  }

  step(kart?: MotionKart): void {
    // ObjSanbo::OnCollision and calcAnim 0x8077AB00, 0x8077A76C.
    if (this.anim.name === 'move' && kart?.touches(this.pos, this.options.radius ?? 100, v3.scale(this.up, this.options.height ?? 800)))
      this.anim = { name: 'damage', frame: 0 };
    else {
      this.anim.frame++;
      if (this.anim.name === 'damage' && this.anim.frame === 90)
        this.anim = { name: 'move', frame: 0 };
    }
    if (this.standstill) {
      if (--this.stillDuration === 0)
        this.standstill = false;
      return;
    }
    if (this.rail.calc() === RailStatus.ChangingDirection) {
      this.standstill = true;
      this.stillDuration = this.rail.curPoint.settings[0];
    }
    this.yVel -= 2;
    this.pos = [this.rail.curPos[0], this.pos[1] + this.yVel, this.rail.curPos[2]];
    let normal = this.up;
    if (this.options.floor === null) {
      this.pos[1] = this.rail.curPos[1];
      this.yVel = 0;
    } else {
      const hit = landOnFloor(this.pos, this.options.floor, 10);
      if (hit) {
        this.yVel = 0;
        normal = hit.normal;
      }
    }
    this.up = v3.normalize(v3.add(this.up, v3.scale(v3.sub(v3.normalize(normal), v3.normalize(this.up)), 1 / 60)));
    this.basis = basisTangentTo(this.up, this.options.forward);
  }
}

// ---------------------------------------------------------------------------------------------
// Coconut Mall cars: ObjCarA (CarA1..3). ctor 0x806B7710, Setup 0x806B7CE0, Update 0x806B82CC,
// stop 0x806B8588, accel 0x806B86F0, cruise 0x806B8844. They keep their starting heading and
// reverse back along the route.
// ---------------------------------------------------------------------------------------------

export interface CarAOptions {
  settings: readonly number[];
}

export class CarAController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  /** Wheel animation rate (the SRT0 plays at the car's speed). */
  wheelRate = 0;
  /** Wheel SRT0 frame, advanced by `wheelRate` every frame. */
  wheelFrame = 0;
  private readonly finalVel: number;
  private readonly accel: number;
  private readonly stopTime: number;
  private readonly cruiseTime: number;
  private readonly tangent: V3;
  private up: V3 = [0, 1, 0];
  private vel = 0;
  private motion: 'accel' | 'cruise' | 'decel' = 'accel';
  private changingDir = false;
  private state = 0;
  private nextState = 0;
  private stateFrame = 0;

  constructor(rail: Rail, options: CarAOptions) {
    this.finalVel = s16(options.settings[0] ?? 0);
    this.accel = s16(options.settings[1] ?? 0) / 10;
    this.stopTime = options.settings[2] ?? 0;
    this.rail = createRailInterpolator(rail, this.finalVel);
    this.rail.init(0, 0);
    const finalTime = this.accel !== 0 ? this.finalVel / this.accel : 0;
    this.cruiseTime = this.finalVel !== 0 ? (rail.pathLength - finalTime * this.accel * finalTime) / this.finalVel : 0;
    this.tangent = [...this.rail.curTangentDir];
    this.basis = orthonormalBasis(this.tangent);
    this.pos = [...this.rail.curPos];
  }

  step(): void {
    if (this.nextState >= 0) {
      this.state = this.nextState;
      this.nextState = -1;
      this.stateFrame = 0;
      if (this.state === 0)
        this.vel = 0;
      else if (this.state === 2)
        this.vel = this.finalVel;
    } else {
      this.stateFrame++;
    }

    if (this.state === 0) {
      if (this.stateFrame > this.stopTime) {
        this.motion = 'accel';
        // The game switches state without resetting the frame counter here.
        this.state = 1;
      }
    } else if (this.state === 1) {
      if (this.motion === 'accel') {
        this.vel += this.accel;
        if (this.vel > this.finalVel) {
          this.vel = this.finalVel;
          this.motion = 'cruise';
          this.nextState = 2;
        }
      } else if (this.motion === 'decel') {
        this.vel = Math.max(0.01, this.vel - this.accel);
        if (this.changingDir) {
          this.vel = 0;
          if (this.rail.movementDirectionForward)
            this.rail.init(0, 0);
          this.motion = 'cruise';
          this.nextState = 0;
        }
      }
    } else if (this.state === 2) {
      if (this.stateFrame > this.cruiseTime - 1) {
        this.motion = 'decel';
        this.nextState = 1;
      }
    }

    this.rail.setCurrVel(this.vel);
    this.changingDir = this.rail.calc() === RailStatus.ChangingDirection;
    this.up = v3.normalize(interpolate(0.1, this.up, EY));
    this.basis = basisTangentTo(this.up, this.tangent);
    this.pos = [...this.rail.curPos];
    this.wheelRate = this.vel * 0.1 * (this.rail.movementDirectionForward ? 1 : -1);
    this.wheelFrame += this.wheelRate;
  }
}

// ---------------------------------------------------------------------------------------------
// Thwomps: ObjDossun (dossunc, setting 1 picks the type). Base Setup 0x8075EEA8, initState
// 0x8075F21C, calcStomp 0x8075F254, LoadAnims 0x807649CC (PAT "dossun", CHR "wake_up").
// Normal 0x807602E0 / 0x80760490 / 0x80760964, Syuukai (patrol) 0x80760D18 / 0x80760D8C,
// YokoMove 0x80763E0C, TsuibiHolder (pair) 0x80761744 / 0x8076198C.
// ---------------------------------------------------------------------------------------------

const BEFORE_FALL_DURATION = 10;
const GROUND_DURATION = 60;
const STOMP_ACCEL = 17;
const RISING_VEL = 10;

/** One stomping Thwomp body: the shared fall / land / rise cycle. */
export class DossunBody {
  pos: V3;
  yaw: number;
  /** PAT0 "dossun" frame, or null while no clip has played. */
  patFrame: number | null = null;
  readonly initialPosY: number;
  readonly fullDuration: number;
  stomping: 'still' | 'beforeFall' | 'falling' | 'grounded' | 'rising' = 'still';
  cycleTimer = 0;
  currRot = 0;
  private vel = 0;
  private beforeFallTimer = 0;
  private groundedTimer = 0;
  private patRate = 0;

  constructor(position: V3, yaw: number, private readonly floor: FloorProbe | null, private readonly patFrames: number) {
    this.pos = [...position];
    this.yaw = yaw;
    this.initialPosY = position[1];
    this.fullDuration = this.measureCycle();
  }

  /** Setup pre-simulates one stomp to find how long the cycle lasts. */
  private measureCycle(): number {
    this.pos[1] = this.initialPosY + 30 * BEFORE_FALL_DURATION;
    let vel = 0;
    let fallFrames = 0;
    do {
      fallFrames++;
      vel -= STOMP_ACCEL;
      this.pos[1] += vel;
    } while (!this.checkFloor() && fallFrames < 600);
    const riseFrames = Math.max(1, Math.ceil((this.initialPosY - this.pos[1]) / RISING_VEL));
    this.pos[1] = this.initialPosY;
    return fallFrames + GROUND_DURATION + riseFrames + BEFORE_FALL_DURATION;
  }

  private checkFloor(): boolean {
    if (this.floor)
      return !!landOnFloor(this.pos, this.floor, 20);
    if (this.pos[1] > this.initialPosY - 1000)
      return false;
    this.pos[1] = this.initialPosY - 1000;
    return true;
  }

  startBeforeFall(): void {
    this.stomping = 'beforeFall';
    this.beforeFallTimer = BEFORE_FALL_DURATION;
    this.cycleTimer = this.fullDuration;
    this.patFrame = 0;
    this.patRate = 1;
  }

  /** Returns true on the frame the cycle ends (the game calls startStill then). */
  calcStomp(): boolean {
    if (this.stomping === 'beforeFall') {
      this.pos[1] += 50;
      if (--this.beforeFallTimer === 0)
        this.stomping = 'falling';
    } else if (this.stomping === 'falling') {
      this.vel -= STOMP_ACCEL;
      this.pos[1] += this.vel;
      if (this.checkFloor()) {
        this.vel = 0;
        this.stomping = 'grounded';
        this.groundedTimer = GROUND_DURATION;
      }
    } else if (this.stomping === 'grounded') {
      if (--this.groundedTimer === 0) {
        this.stomping = 'rising';
        this.patFrame = this.patFrames;
        this.patRate = -1;
      }
    } else if (this.stomping === 'rising') {
      this.pos[1] = Math.min(this.pos[1] + RISING_VEL, this.initialPosY);
    }
    if (this.patFrame !== null)
      this.patFrame = Math.max(0, Math.min(this.patFrames, this.patFrame + this.patRate));
    const ended = this.cycleTimer === 0;
    this.cycleTimer--;
    return ended;
  }

  startStill(): void {
    this.stomping = 'still';
    this.vel = 0;
    this.yaw = this.currRot;
  }
}

export interface DossunOptions {
  settings: readonly number[];
  position: V3;
  yaw: number;
  floor: FloorProbe | null;
  patFrames: number;
  wakeFrames?: number;
}

/** dossunc type 0: stomps in place on a timer. */
export class DossunNormalController {
  readonly body: DossunBody;
  private stillTimer: number;
  private shakePhase = 0;
  private active = false;

  constructor(private readonly options: DossunOptions) {
    this.body = new DossunBody(options.position, options.yaw, options.floor, options.patFrames);
    this.stillTimer = options.settings[2] || options.settings[3] || 0;
    this.body.currRot = options.yaw <= Math.PI ? options.yaw - TAU : options.yaw;
  }

  step(): void {
    if (!this.active) {
      if (--this.stillTimer === 0) {
        this.active = true;
        this.body.startBeforeFall();
      }
      if (this.stillTimer <= 30) {
        this.shakePhase += 30;
        this.body.pos[1] = this.body.initialPosY + 30 * Math.sin(this.shakePhase * DEG);
      }
      return;
    }
    if (this.body.calcStomp()) {
      this.body.startStill();
      this.body.yaw = this.options.yaw;
      this.shakePhase = 0;
      this.active = false;
      this.stillTimer = this.options.settings[3] ?? 0;
    }
  }
}

/** dossunc type 1: patrols the route and stomps at every point. */
export class DossunSyuukaiController {
  readonly body: DossunBody;
  readonly rail: RailInterpolator;
  private state: 'moving' | 'rotateBefore' | 'stomping' | 'rotateAfter' = 'moving';
  private rotating = true;
  private readonly initRotY: number;

  constructor(rail: Rail, options: DossunOptions) {
    this.body = new DossunBody(options.position, options.yaw, options.floor, options.patFrames);
    this.rail = createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.rail.init(0, 0);
    this.initRotY = options.yaw;
  }

  step(): void {
    if (this.state === 'moving') {
      if (this.rail.calc() === RailStatus.SegmentEnd)
        this.state = 'rotateBefore';
      this.body.pos = [...this.rail.curPos];
    } else if (this.state === 'rotateBefore' || this.state === 'rotateAfter') {
      this.calcRotating();
    } else if (this.body.calcStomp()) {
      this.body.startStill();
      this.state = 'rotateAfter';
    }
  }

  private calcRotating(): void {
    const body = this.body;
    body.yaw += 5 * DEG;
    if (this.state === 'rotateBefore') {
      let target = this.initRotY;
      if (target < 0)
        target += TAU;
      else if (target >= TAU)
        target -= TAU;
      if (target < body.yaw) {
        if (this.rotating) {
          body.yaw -= TAU;
        } else {
          body.yaw = this.initRotY;
          body.startBeforeFall();
          body.currRot = body.yaw >= Math.PI ? body.yaw - TAU : body.yaw;
          this.state = 'stomping';
        }
      }
      this.rotating = false;
    } else {
      const tan = this.rail.curTangentDir;
      let target = Math.atan2(tan[0], tan[2]);
      if (target < 0)
        target += TAU;
      else if (target >= TAU)
        target -= TAU;
      if (target < body.yaw) {
        body.yaw = target;
        this.state = 'moving';
        this.rotating = true;
      }
    }
  }
}

/** The laughing Thwomp (dossun) and its gliding variant (dossunc type 3). */
export class DossunYokoMoveController {
  readonly body: DossunBody;
  readonly rail: RailInterpolator | null;
  wakeFrame = 0;
  private awake = false;

  constructor(rail: Rail | null, private readonly options: DossunOptions) {
    this.body = new DossunBody(options.position, options.yaw, null, options.patFrames);
    this.rail = rail && createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.rail?.init(0, 0);
  }

  // 0x80763E0C, 0x80763F08, 0x80764410. Finish waking before checking for departure.
  step(kart?: MotionKart): void {
    if (this.rail) {
      this.rail.calc();
      this.body.pos = [...this.rail.curPos];
    }
    if (!kart)
      return;
    const near = v3.length(v3.sub(kart.pos, this.body.pos)) < (this.rail ? 5000 : 3000);
    if (this.awake) {
      if (this.wakeFrame < (this.options.wakeFrames ?? 0))
        this.wakeFrame++;
      else if (!near)
        this.awake = false;
      else if (!this.rail)
        this.wakeFrame = 0;
    } else if (near) {
      this.awake = true;
      this.body.patFrame = 0;
      this.wakeFrame = 0;
      return;
    }
    this.body.patFrame = Math.max(0, Math.min(this.options.patFrames, (this.body.patFrame ?? 0) + (this.awake ? 1 : -1)));
  }
}

const TSUIBI_SPREAD = 500;
const TSUIBI_SWAY = 1500;

// ObjDossunTsuibiHolder 0x8076198C, 0x807624F0, 0x807625F0, 0x8076321C, 0x807634C0.
export class DossunTsuibiController {
  readonly bodies: [DossunBody, DossunBody];
  readonly rail: RailInterpolator;
  yaw: number;
  private state = 0;
  private stillTimer: number;
  private forwardTimer = 0;
  private movingForward = false;
  private movingSideways = false;
  private facingBackwards = false;
  private flipSideways = true;
  private sideways = 0;
  private rotCounter = 0;
  private spinRate = 0;
  private resetZVel = 0;
  private lastStompZ: number;
  private center: V3;
  private readonly vel: number;
  private readonly initRotY: number;

  constructor(rail: Rail, private readonly options: DossunOptions) {
    const [x, y, z] = options.position;
    this.bodies = [
      new DossunBody([x, y, z + TSUIBI_SPREAD], options.yaw, options.floor, options.patFrames),
      new DossunBody([x, y, z - TSUIBI_SPREAD], options.yaw, options.floor, options.patFrames),
    ];
    this.rail = createRailInterpolator(rail, s16(options.settings[0] ?? 0));
    this.rail.init(0, 0);
    this.vel = this.rail.currVel;
    this.stillTimer = options.settings[2] ?? 0;
    this.yaw = options.yaw;
    this.initRotY = options.yaw;
    this.center = [...options.position];
    this.lastStompZ = z;
  }

  private place(pos: V3): void {
    this.center = pos;
    this.bodies[0].pos = [pos[0], pos[1], pos[2] + TSUIBI_SPREAD];
    this.bodies[1].pos = [pos[0], pos[1], pos[2] - TSUIBI_SPREAD];
  }

  private setYaw(yaw: number): void {
    this.yaw = yaw;
    for (const body of this.bodies)
      body.yaw = yaw;
  }

  step(kart?: MotionKart): void {
    switch (this.state) {
    case 0:
      if (kart ? v3.length(v3.sub(kart.pos, this.center)) < 6000 : --this.stillTimer === 0) {
        this.state = 1;
        this.movingSideways = false;
      }
      break;
    case 1:
      this.calcForward(kart);
      this.calcRot(kart);
      break;
    case 2:
      for (const body of this.bodies) {
        body.startBeforeFall();
        body.currRot = body.yaw >= Math.PI ? body.yaw - TAU : body.yaw;
      }
      this.state = 3;
      break;
    case 3: {
      let ended = false;
      for (const body of this.bodies) {
        if (body.calcStomp()) {
          body.startStill();
          ended = true;
        }
      }
      if (ended) {
        this.state = 4;
        this.rail.setCurrVel(this.vel);
      }
      this.calcRot(kart);
      break;
    }
    case 4:
      if (this.rail.calc() === RailStatus.ChangingDirection) {
        this.resetZVel = (this.lastStompZ - this.rail.curPos[2]) / 36;
        this.spinRate = this.facingBackwards ? 5 : 10;
        this.rotCounter = 0;
        this.state = 5;
        this.facingBackwards = false;
        this.rail.init(0, 0);
      }
      this.place([this.rail.curPos[0], this.rail.curPos[1], this.lastStompZ]);
      this.calcRot(kart);
      break;
    case 5:
      this.place([this.center[0], this.center[1], this.center[2] - this.resetZVel]);
      this.calcRot(kart);
      break;
    }
  }

  private calcForward(kart?: MotionKart): void {
    this.forwardTimer++;
    if (this.movingForward) {
      let speed = s16(this.options.settings[0] ?? 0);
      if (kart)
        speed = this.rail.curPos[0] <= kart.pos[0] + 3400 ? Math.max(20, kart.speed) * 1.73 : Math.abs(kart.speed);
      this.rail.setCurrVel(speed);
      if (this.rail.calc() === RailStatus.ChangingDirection)
        this.startStomp();
      this.place([...this.rail.curPos]);
    } else if (this.forwardTimer === 45) {
      this.movingForward = true;
    }
    if (this.movingSideways)
      this.calcSideways(kart);
    const turn = kart ? kart.pos[0] + 3400 < this.center[0] : this.rail.curPoint.settings[1] === 1;
    if (turn && !this.facingBackwards) {
      this.facingBackwards = true;
      this.rotCounter = 0;
    }
  }

  private calcSideways(kart?: MotionKart): void {
    const prev = this.sideways;
    this.sideways += 2;
    const angle = this.flipSideways ? prev + 182 : this.sideways;
    const z = this.center[2] + TSUIBI_SWAY * Math.sin(angle * DEG);
    this.place([this.center[0], this.center[1], z]);
    const aligned = kart && (this.flipSideways ? kart.pos[2] - 500 < z : z < kart.pos[2] + 500);
    if (kart ? this.sideways > 90 && (aligned || this.sideways === 180) : this.sideways === 170) {
      if (this.state !== 2)
        this.rail.reverseDirection();
      this.startStomp();
    }
  }

  private startStomp(): void {
    this.state = 2;
    this.forwardTimer = 0;
    this.movingForward = false;
    this.lastStompZ = this.center[2];
  }

  private calcRot(kart?: MotionKart): void {
    if (!this.facingBackwards) {
      if (this.state !== 5)
        return;
      this.setYaw(this.yaw + this.spinRate * DEG);
      if (++this.rotCounter === 36) {
        this.setYaw(this.initRotY);
        this.state = 0;
        this.stillTimer = this.options.settings[3] ?? 0;
      }
      return;
    }
    this.rotCounter++;
    if (this.rotCounter === 36) {
      this.setYaw(this.initRotY + Math.PI);
      this.movingSideways = true;
      this.sideways = 0;
      this.flipSideways = kart ? kart.pos[2] <= this.center[2] : !this.flipSideways;
    } else if (this.rotCounter < 36) {
      this.setYaw(this.yaw + 5 * DEG);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Item boxes on routes. Every item box sits 180 units above its point (DAT_809c4324).
// f_itembox: ObjItemboxF ctor 0x80828F44, Setup 0x80828F98, Update 0x80829074.
// sin_itembox: ObjItemboxSin Setup 0x8077CF44, Update 0x8077D024.
// w_itembox: ObjItemboxW ctor 0x8076C85C, Setup 0x8076CAC4, Update 0x8076CB08, box 0x8076CDB8.
// w_itemboxline: ObjectItemboxLine 0x8076D604 / 0x8076D64C, ObjItemboxPress 0x8076DAF4,
// stomper ObjectPress 0x8077788C / ObjectPressSenko 0x8076E870.
// ---------------------------------------------------------------------------------------------

export const ITEMBOX_HEIGHT = 180;
// Both ObjItembox constructors replace the placement scale (0x808285B0, 0x8082876C).
export const ITEMBOX_SCALE: V3 = [0.9, 0.9, 0.9];

function boxPos(rail: RailInterpolator): V3 {
  return [rail.curPos[0], rail.curPos[1] + ITEMBOX_HEIGHT, rail.curPos[2]];
}

// ObjItembox 0x808285B0, 0x808288D8, 0x80828CB8. Only the model moves during regrowth.
export class ItemboxController implements RoutedPose {
  basis: Basis = identityBasis();
  visible = true;
  scale = ITEMBOX_SCALE;
  private offsetY = 0;
  private timer = 0;
  private readonly respawn: number;

  constructor(public pos: V3, settings: readonly number[], private readonly radius = 215) {
    const type = settings[5];
    this.respawn = type === 6 ? 900 : type === 4 || type === 5 ? 600 : 150;
  }

  get drawPos(): V3 {
    return this.offsetY ? v3.add(this.pos, [0, this.offsetY, 0]) : this.pos;
  }

  protected collect(): void {
    if (!this.visible) return;
    this.timer = -this.respawn - 1;
    this.visible = false;
  }

  step(kart?: MotionKart): void {
    if (this.timer >= 10 && kart?.touches(this.pos, this.radius * ITEMBOX_SCALE[0])) {
      this.collect();
      return;
    }
    if (this.timer > 18 || ++this.timer <= 0) return;
    this.visible = true;
    if (this.timer > 18) {
      this.scale = ITEMBOX_SCALE;
      this.offsetY = 0;
      return;
    }
    const t = this.timer - 12;
    const size = 0.9 * (1.21 - (t <= 0 ? 1.2 * (t / 11) ** 2 : 0.2 * (t / 6) ** 2));
    this.scale = [size, size, size];
    this.offsetY = Math.max(0, 45 * (1 - (t / (t <= 0 ? 7 : 6)) ** 2));
  }
}

/** f_itembox: rides the route at the points' speeds; breaks and restarts at a point with setting 2 = 1. */
export class ItemboxFController extends ItemboxController {
  readonly rail: RailInterpolator;

  constructor(rail: Rail, settings: readonly number[], radius = 235) {
    super([0, 0, 0], settings, radius);
    this.rail = createRailInterpolator(rail, s16(settings[0] ?? 0));
    const start = Math.max(0, Math.min(rail.pointCount - 1, s16(settings[4] ?? 0)));
    this.rail.init(0, start);
    this.applyPointSpeed();
    this.pos = boxPos(this.rail);
  }

  private applyPointSpeed(): void {
    const speed = this.rail.curPoint.settings[0];
    if (speed !== 0)
      this.rail.setCurrVel(speed);
  }

  override step(kart?: MotionKart): void {
    super.step(kart);
    if (this.rail.curPoint.settings[1] === 1) {
      this.collect();
      this.rail.init(0, 0);
      this.applyPointSpeed();
    } else {
      this.rail.calc();
      this.applyPointSpeed();
    }
    this.pos = boxPos(this.rail);
  }
}

/** sin_itembox: swings along the route with a sine speed profile, one way per half period. */
export class ItemboxSinController extends ItemboxController {
  readonly rail: RailInterpolator;
  private waiting = true;
  private delay: number;
  private readonly halfLength: number;
  private readonly angleStep: number;
  private angle = 90;
  private offset: number;

  constructor(rail: Rail, settings: readonly number[], position: V3, radius = 235) {
    super([position[0], position[1] + ITEMBOX_HEIGHT, position[2]], settings, radius);
    this.rail = createRailInterpolator(rail, s16(settings[0] ?? 0));
    this.rail.init(0, 0);
    this.delay = s16(settings[4] ?? 0);
    this.halfLength = rail.pathLength * 0.5;
    const period = s16(settings[0] ?? 0);
    this.angleStep = period !== 0 ? 360 / period : 0;
    this.offset = this.halfLength;
  }

  override step(kart?: MotionKart): void {
    super.step(kart);
    if (this.waiting) {
      if (--this.delay < 0)
        this.waiting = false;
      return;
    }
    this.angle += this.angleStep;
    const prev = this.offset;
    this.offset = this.halfLength * Math.sin(this.angle * DEG);
    this.rail.setCurrVel(Math.abs(this.offset - prev));
    if (this.rail.calc() === RailStatus.ChangingDirection) {
      this.angle = 90;
      this.offset = this.halfLength;
    }
    this.pos = boxPos(this.rail);
  }
}

// ObjWoodbox 0x8077E74C, 0x8077E9E0, 0x8077EBC4. The collision sphere sits above the origin.
export class WoodboxController implements RoutedPose {
  visible = true;
  private hidden = 0;

  constructor(readonly pos: V3, readonly basis: Basis, private readonly permanent: boolean, private readonly radius: number) {}

  step(kart?: MotionKart): void {
    if (!this.visible) {
      if (!this.permanent && --this.hidden === 0)
        this.visible = true;
    } else if (kart?.touches(v3.add(this.pos, [0, 100, 0]), this.radius)) {
      this.visible = false;
      this.hidden = 300;
    }
  }
}

interface ConveyorBox {
  rail: RailInterpolator;
  active: boolean;
  pos: V3;
}

/** w_itembox and w_woodbox share the spawn clock. Wood crates sit on the rail (0x8077E1E4, 0x8077E49C). */
export class ItemboxWController {
  readonly boxes: ConveyorBox[] = [];
  private timer: number;
  private next = 0;

  constructor(rail: Rail, private readonly settings: readonly number[], private readonly kind: 'itembox' | 'woodbox' = 'itembox',
      private readonly radius = kind === 'woodbox' ? 130 : 235 * ITEMBOX_SCALE[0]) {
    const count = s16(settings[6] ?? 0) || 5;
    for (let i = 0; i < Math.max(1, Math.min(64, count)); i++) {
      const interp = createRailInterpolator(rail, s16(settings[0] ?? 0));
      this.boxes.push({ rail: interp, active: false, pos: [...interp.curPos] });
    }
    this.timer = s16(settings[4] || settings[5] || 0);
  }

  step(kart?: MotionKart): void {
    if (--this.timer < 1) {
      this.timer = s16(this.settings[5] ?? 0);
      const box = this.boxes[this.next];
      box.active = true;
      box.rail.init(0, 0);
      box.rail.setPerPointVelocities(true);
      box.pos = this.kind === 'woodbox' ? [...box.rail.curPos] : boxPos(box.rail);
      this.next = (this.next + 1) % this.boxes.length;
    }
    for (const box of this.boxes) {
      if (!box.active)
        continue;
      if (kart?.touches(this.kind === 'woodbox' ? v3.add(box.pos, [0, 100, 0]) : box.pos, this.radius)) {
        box.active = false;
        continue;
      }
      if (box.rail.calc() === RailStatus.ChangingDirection)
        box.active = false;
      box.pos = this.kind === 'woodbox' ? [...box.rail.curPos] : boxPos(box.rail);
    }
  }
}

interface PressBox {
  rail: RailInterpolator;
  /** 0 hidden, 1 item box, 2 brick block. */
  state: 0 | 1 | 2;
  pos: V3;
}

/** w_itemboxline: blocks ride a conveyor, the stomper presses them into item boxes. */
export class ItemboxLineController {
  readonly boxes: PressBox[] = [];
  /** Stomper height and CHR0 "Press" frame. */
  readonly pressPos: V3;
  get pressY(): number { return this.pressPos[1]; }
  pressFrame = 0;
  private cooldown: number;
  private next = 0;
  private pressState: 'raised' | 'windup' | 'lowering' | 'lowered' | 'raising' = 'raised';
  private startWindup = false;
  private windupTimer = 0;
  private lowerVel = 0;
  private anmDuration = 0;
  private startingRise = false;
  private pressRate = 0;
  private readonly raisedY: number;

  constructor(
    rail: Rail,
    private readonly settings: readonly number[],
    pressPosition: V3,
    private readonly floor: FloorProbe | null,
    private readonly pressFrames: number,
  ) {
    const count = s16(settings[6] ?? 0) || 5;
    for (let i = 0; i < Math.max(1, Math.min(64, count)); i++) {
      const interp = createRailInterpolator(rail, s16(settings[0] ?? 0));
      this.boxes.push({ rail: interp, state: 0, pos: [...interp.curPos] });
    }
    this.cooldown = s16(settings[4] || settings[5] || 0);
    this.raisedY = pressPosition[1];
    this.pressPos = [...pressPosition];
  }

  step(kart?: MotionKart): void {
    if (--this.cooldown <= 0) {
      this.cooldown = s16(this.settings[5] ?? 0);
      const box = this.boxes[this.next];
      box.state = 2;
      box.rail.init(0, 0);
      box.rail.setPerPointVelocities(true);
      this.next = (this.next + 1) % this.boxes.length;
    }
    for (const box of this.boxes) {
      if (box.state === 0)
        continue;
      if (box.state === 1 && kart?.touches(box.pos, 115 * ITEMBOX_SCALE[0]))
        box.state = 2;
      const status = box.rail.calc();
      if (status === RailStatus.SegmentEnd) {
        const setting = box.rail.curPoint.settings[1];
        if (setting === 1)
          this.startWindup = true;
        else if (setting === 2)
          box.state = 1;
      } else if (status === RailStatus.ChangingDirection) {
        box.state = 0;
      }
      box.pos = boxPos(box.rail);
    }
    this.stepPress();
  }

  private stepPress(): void {
    switch (this.pressState) {
    case 'raised':
      if (this.startWindup) {
        this.pressState = 'windup';
        this.windupTimer = 10;
        this.startWindup = false;
      }
      break;
    case 'windup':
      this.pressPos[1] += 10;
      if (--this.windupTimer === 0)
        this.pressState = 'lowering';
      break;
    case 'lowering':
      this.lowerVel -= 3;
      this.pressPos[1] += this.lowerVel;
      if (this.floor ? landOnFloor(this.pressPos, this.floor, 10) : this.pressY <= this.raisedY) {
        if (!this.floor)
          this.pressPos[1] = this.raisedY;
        this.lowerVel = 0;
        this.pressState = 'lowered';
        this.startingRise = false;
        this.pressFrame = 0;
        this.pressRate = 2;
        this.anmDuration = this.pressFrames / 2;
      }
      break;
    case 'lowered':
      if (--this.anmDuration > 0)
        break;
      if (this.startingRise) {
        this.pressState = 'raising';
      } else {
        this.pressFrame = this.pressFrames;
        this.pressRate = -2;
        this.startingRise = true;
        this.anmDuration = this.pressFrames / 2;
      }
      break;
    case 'raising':
      this.pressPos[1] = Math.min(this.pressY + 10, this.raisedY);
      if (this.pressY >= this.raisedY)
        this.pressState = 'raised';
      break;
    }
    this.pressFrame = Math.max(0, Math.min(this.pressFrames, this.pressFrame + this.pressRate));
  }
}

// ---------------------------------------------------------------------------------------------
// Ships and balloons that cruise a route and bob up and down.
// skyship, castleballoon1, MashBalloonGC: ObjFloating ctor 0x806DD2D8, Setup 0x806DD480,
// Update 0x806DD5E0. HeyhoShipGBA: ObjHeyhoShip ctor 0x806D18FC, Setup 0x806D19D8,
// Calc 0x806D1B9C, turn 0x806D1DD4, roll 0x806D20C4, ObjHeyhoShipManager::Setup 0x806D2590,
// ObjHeyhoBall::InitProjectile 0x806D10A4. DKship64: ObjShip64 Setup 0x80765E30, Update 0x80766144.
// ---------------------------------------------------------------------------------------------

/** ObjectBase::RotateXZByYaw 0x806B3900: drops y, then turns about +y. */
export function rotateXZByYaw(angle: number, v: V3): V3 {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  return [v[0] * c + v[2] * s, 0, -v[0] * s + v[2] * c];
}

/** ObjectBase::RotateAxisAngle 0x806B3AC4: turns `v` by `angle` radians about `axis`. */
export function rotateAxisAngle(angle: number, axis: V3, v: V3): V3 {
  const k = v3.normalize(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kv = v3.cross(k, v);
  return v3.add(v3.add(v3.scale(v, c), v3.scale(kv, s)), v3.scale(k, v3.dot(k, v) * (1 - c)));
}

function normalizeOr(v: V3, fallback: V3): V3 {
  return v3.dot(v, v) > 1.1920929e-7 ? v3.normalize(v) : [...fallback];
}

/** sin of the game's frame counter over a period in frames (SinFIdx of frame * 256 / period). */
function bob(frame: number, period: number): number {
  return Math.sin((frame / period) * TAU);
}

export type FloatingKind = 'skyship' | 'castleballoon1' | 'MashBalloonGC';

const FLOATING_PERIOD: Record<FloatingKind, number> = { MashBalloonGC: 900, skyship: 900, castleballoon1: 500 };

/**
 * ObjFloating: rides the route at the points' speeds (setting 1 of each point, the object's
 * setting 1 where that is 0), eases its heading 1% a frame towards the route and bobs by
 * setting 2 units. castleballoon1 keeps the rotation it was placed with.
 */
export class FloatingController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  /** False when the placed rotation is kept (castleballoon1). */
  readonly turns: boolean;
  private forward: V3;
  private frame = 0;
  private readonly amplitude: number;
  private readonly period: number;

  constructor(rail: Rail, settings: readonly number[], kind: FloatingKind) {
    this.rail = createRailInterpolator(rail, s16(settings[0] ?? 0));
    this.rail.init(0, 0);
    this.rail.setPerPointVelocities(true);
    this.amplitude = s16(settings[1] ?? 0);
    this.period = FLOATING_PERIOD[kind];
    this.turns = kind !== 'castleballoon1';
    this.pos = [...this.rail.curPos];
    this.forward = [...this.rail.curTangentDir];
    this.basis = orthonormalBasis(this.forward);
  }

  step(): void {
    this.rail.calc();
    if (this.turns) {
      const target: V3 = [...this.rail.curTangentDir];
      if (Math.abs(target[1]) > 0.1)
        target[1] = 0.01;
      this.forward = normalizeOr(interpolate(0.01, this.forward, target), [0, 0, 1]);
      this.basis = orthonormalBasis(this.forward);
    }
    const cur = this.rail.curPos;
    this.pos = [cur[0], cur[1] + this.amplitude * bob(this.frame, this.period), cur[2]];
    this.frame++;
  }
}

/** A HeyhoBallGBA cannonball: which route point fires it, how long it flies, where it lands. */
export interface HeyhoBallInput {
  pointIdx: number;
  airtime: number;
  pos: V3;
}

type BallState = 'waiting' | 'flight' | 'blink' | 'blast';

// ObjHeyhoBall::Calc, calcState1..3 and effect update (806D0780, 806D0AD8, 806D15A8).
export class HeyhoBallController {
  state: BallState = 'waiting';
  frame = -1;
  pos: V3;
  angle = 0;
  private readonly speed: V3 = [0, 0, 0];
  private next: BallState | null = null;
  private spray = false;

  constructor(readonly input: HeyhoBallInput, private readonly origin: V3) {
    this.pos = [...input.pos];
    this.setTarget(input.pos);
  }

  setTarget(pos: V3): void {
    const { airtime } = this.input;
    if (this.state !== 'waiting') {
      const t = this.state === 'flight' ? Math.min(1, (this.frame + 1) / airtime) : 1;
      this.pos = v3.add(this.pos, v3.scale(v3.sub(pos, this.input.pos), t));
    }
    this.input.pos = pos;
    this.speed[0] = (pos[0] - this.origin[0]) / airtime;
    this.speed[1] = (pos[1] - 50 - this.origin[1]) / airtime + airtime * 2;
    this.speed[2] = (pos[2] - this.origin[2]) / airtime;
    this.angle = Math.atan2(this.speed[1], Math.hypot(this.speed[0], this.speed[2])) / DEG - 40;
  }

  launch(): void {
    this.next = 'flight';
  }

  get visible(): boolean {
    return this.state !== 'waiting' && (this.state !== 'blast' || this.frame < 46);
  }

  get blinkFrame(): number {
    if (this.state !== 'blink') return 0;
    return Math.min(this.frame, 121) * 3 + Math.max(0, this.frame - 121) * 20;
  }

  get effect(): string {
    // The smoke child follows rk_bombHei3 for its 35-frame lifetime.
    if (this.state === 'blast' && this.frame < 35) return 'rk_bombHei';
    return this.spray ? 'rk_HeyhoBallGBA' : 'off';
  }

  step(): void {
    if (this.next !== null) {
      this.state = this.next;
      this.next = null;
      this.frame = 0;
    } else {
      this.frame++;
    }
    const [x, y, z] = this.input.pos;
    switch (this.state) {
      case 'waiting':
        if (this.frame === 100) this.pos = [...this.origin];
        break;
      case 'flight': {
        if (this.frame === 0) this.spray = false;
        if (this.frame === this.input.airtime - 5) this.spray = true;
        const height = this.pos[1] + (this.speed[1] - 4 * this.frame);
        if (height > y - 50) {
          this.pos[0] += this.speed[0];
          this.pos[1] = height;
          this.pos[2] += this.speed[2];
        } else {
          this.pos = v3.lerp(this.pos, [x, y - 50, z], 0.5);
          this.next = 'blink';
        }
        break;
      }
      case 'blink':
        if (this.frame === 0) this.pos = [x, y - 50, z];
        if (this.frame >= 180) this.next = 'blast';
        break;
      case 'blast':
        this.spray = false;
        if (this.frame >= 46) this.next = 'waiting';
        break;
    }
  }
}

/**
 * HeyhoShipGBA: sails broadside (route turned 90 degrees), bobs by setting 2 over 100 frames,
 * turns towards each cannonball target near the end of a segment and rolls with the shot.
 */
export class HeyhoShipController implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  private tangent: V3;
  private framesSinceLaunch = 1000;
  private roll = 0;
  private rollStart = 0;
  private frame = 0;
  private readonly amplitude: number;
  readonly balls = new Map<number, HeyhoBallController>();

  constructor(rail: Rail, settings: readonly number[], balls: readonly HeyhoBallInput[]) {
    this.rail = createRailInterpolator(rail, s16(settings[0] ?? 0));
    this.amplitude = s16(settings[1] ?? 0);
    for (const ball of balls) {
      const idx = ball.pointIdx;
      if (idx < 0 || idx >= rail.pointCount || ball.airtime <= 0)
        continue;
      this.rail.init(0, idx);
      const dir: V3 = [...this.rail.curTangentDir];
      const offset = v3.sub(v3.add(v3.scale(rotateXZByYaw(Math.PI / 2, dir), 1200), [0, 1600, 0]), v3.scale(dir, 700));
      const shipPos = v3.add(rail.points[idx].pos, offset);
      this.balls.set(idx, new HeyhoBallController(ball, shipPos));
    }

    this.rail.init(0, 0);
    this.rail.setPerPointVelocities(true);
    this.pos = [...this.rail.curPos];
    const flat = v3.normalize([this.rail.curTangentDir[0], 0, this.rail.curTangentDir[2]]);
    this.tangent = normalizeOr(rotateXZByYaw(Math.PI / 2, flat), [0, 0, 1]);
    this.basis = basisTangentTo(EY, this.tangent);
  }

  step(): void {
    // ObjHeyhoShipManager runs after the projectiles (806D2868).
    for (const ball of this.balls.values())
      ball.step();
    if (this.rail.calc() === RailStatus.SegmentEnd) {
      this.balls.get(this.rail.currPointIdx)?.launch();
      this.framesSinceLaunch = 0;
      this.rollStart = this.roll;
    } else {
      this.framesSinceLaunch++;
    }
    this.turn();
    const cur = this.rail.curPos;
    this.pos = [cur[0], cur[1] + this.amplitude * bob(this.frame, 100), cur[2]];
    this.frame++;
  }

  private turn(): void {
    const next = this.balls.get(this.rail.nextPointIdx);
    let axis = v3.normalize([this.rail.curTangentDir[0], 0, this.rail.curTangentDir[2]]);
    if (this.rail.segmentT < 0.7 || !next?.angle) {
      const target = rotateXZByYaw(Math.PI / 2, axis);
      this.tangent = normalizeOr(interpolate(0.01, this.tangent, target), [0, 0, 1]);
    } else {
      const aim = next.input.pos;
      const toTarget = v3.normalize([aim[0] - this.pos[0], 0, aim[2] - this.pos[2]]);
      const target = rotateXZByYaw(-Math.PI / 4, toTarget);
      this.tangent = normalizeOr(interpolate(0.01, this.tangent, target), [0, 0, 1]);
      axis = rotateXZByYaw(-Math.PI / 2, this.tangent);
    }
    this.calcRoll();
    const up = rotateAxisAngle(this.roll * DEG, axis, EY);
    this.basis = basisTangentTo(up, this.tangent);
  }

  private calcRoll(): void {
    const k = 0.02222222276031971;
    const top = Math.max(0, this.rollStart + 20);
    const peak = 30 + Math.sqrt(top / k);
    const noShot = !this.balls.get(this.rail.currPointIdx)?.angle;
    const t = this.framesSinceLaunch;
    if (this.rail.segmentT >= 0.8) {
      this.roll += ((this.balls.get(this.rail.nextPointIdx)?.angle ?? 0) - this.roll) * 0.05;
    } else if (t < peak && !noShot) {
      this.roll = top - k * (t - 30) * (t - 30);
    } else if (t < peak || t >= peak * 1.4 || noShot) {
      this.roll -= this.roll * 0.01;
    } else {
      this.roll -= 0.5;
    }
  }
}

/** DKship64: rides the route at the points' speeds, heading eases 20% a frame towards the route. */
export class Ship64Controller implements RoutedPose {
  readonly rail: RailInterpolator;
  pos: V3;
  basis: Basis;
  visible = true;
  private forward: V3;

  constructor(rail: Rail, settings: readonly number[]) {
    this.rail = createRailInterpolator(rail, s16(settings[0] ?? 0));
    this.rail.init(0, 0);
    this.forward = [...this.rail.curTangentDir];
    this.rail.setPerPointVelocities(true);
    this.pos = [...this.rail.curPos];
    this.basis = orthonormalBasis(this.forward);
    this.step();
  }

  step(): void {
    this.rail.calc();
    this.pos = [...this.rail.curPos];
    this.forward = v3.normalize(interpolate(0.2, this.forward, this.rail.curTangentDir));
    this.basis = orthonormalBasis(this.forward);
  }
}

// ---------------------------------------------------------------------------------------------

/**
 * Keeps a controller in step with the viewer clock. Steps forward one game frame at a time and
 * starts over when time goes backwards.
 */
export class FrameStepper<T extends MotionController> {
  private controller: T;
  private frame = 0;

  constructor(private readonly create: () => T, private readonly maxStepsPerCall = 3600) {
    this.controller = create();
  }

  get current(): T {
    return this.controller;
  }

  /** Frames stepped since the controller was created. */
  get frameIndex(): number {
    return this.frame;
  }

  reset(): void {
    this.controller = this.create();
    this.frame = 0;
  }

  advanceTo(frame: number, kart?: MotionKart): T {
    const target = Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0;
    if (target < this.frame)
      this.reset();
    // A long editor seek can take several draws. Never mark unprocessed frames as complete.
    const end = Math.min(target, this.frame + this.maxStepsPerCall);
    while (this.frame < end) {
      this.controller.step(kart);
      this.frame++;
    }
    return this.controller;
  }
}
