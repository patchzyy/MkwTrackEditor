// The game's object rails (POTI routes), ported from the retail code so the editor preview
// moves routed objects exactly like the game does. Units are game units, one step is one
// 60 Hz frame.
//
// Rail construction: Field::Rail::__ct 0x806EC9A4, RailLine 0x806EF9B4, RailSpline 0x806ED57C
// (invalidateTransitions 0x806EDA04, P1 0x806EE408, P2 0x806EE4B8, estimateLength 0x806EE56C).
// Interpolators: RouteLinearInterpolation (init 0x806EFEAC, calc 0x806F0050,
// nextSegment 0x806F0610) and RouteSmoothInterpolation (init 0x806EE924, calc 0x806EEBEC,
// calculateT 0x806EF0F8, nextSegment 0x806EF664). Shared: setVelocities 0x806ED34C,
// updateVel 0x806ED3E4, shouldChangeDirection 0x806F0814. Which one a route gets is decided in
// RouteManager::CreatePaths 0x806F0AD8: route setting 0 == 1 is smooth, anything else linear.

export type V3 = [number, number, number];

export interface RailPointInput {
  x: number;
  y: number;
  z: number;
  /** POTI point setting 1 (the game's `settings[0]`). */
  setting1: number;
  /** POTI point setting 2 (the game's `settings[1]`). */
  setting2: number;
}

export interface RailRouteInput {
  points: readonly RailPointInput[];
  /** POTI route setting 1 (the game's `settings[0]`): 1 = smooth (spline) motion. */
  setting1: number;
  /** POTI route setting 2 (the game's `settings[1]`): 1 = back and forth. */
  setting2: number;
}

export interface RailPoint {
  pos: V3;
  /** `settings[0]` and `settings[1]` as the game names them. */
  settings: [number, number];
}

export enum RailStatus {
  InProgress = 0,
  SegmentEnd = 1,
  ChangingDirection = 2,
}

interface LineTransition {
  dir: V3;
  length: number;
  lengthInv: number;
}

interface SplineTransition {
  p0: V3;
  p1: V3;
  p2: V3;
  p3: V3;
  length: number;
  lengthInv: number;
}

const ESTIMATOR_SAMPLES = 10;
const ESTIMATOR_STEP = 1 / ESTIMATOR_SAMPLES;
const CONTROL_POINT_SCALE = 0.1;

export const v3 = {
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  length: (a: V3): number => Math.hypot(a[0], a[1], a[2]),
  /** EGG::Vector3f::normalise2: leaves a zero vector alone. */
  normalize: (a: V3): V3 => {
    const len = Math.hypot(a[0], a[1], a[2]);
    return len > 0 ? [a[0] / len, a[1] / len, a[2] / len] : [a[0], a[1], a[2]];
  },
  lerp: (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

function safeInv(length: number): number {
  return length > 1e-6 ? 1 / length : 1e6;
}

export function cubicBezier(t: number, tr: SplineTransition): V3 {
  const dt = 1 - t;
  const a = dt * dt * dt;
  const b = 3 * t * dt * dt;
  const c = 3 * t * t * dt;
  const d = t * t * t;
  return [
    tr.p0[0] * a + tr.p1[0] * b + tr.p2[0] * c + tr.p3[0] * d,
    tr.p0[1] * a + tr.p1[1] * b + tr.p2[1] * c + tr.p3[1] * d,
    tr.p0[2] * a + tr.p1[2] * b + tr.p2[2] * c + tr.p3[2] * d,
  ];
}

export class Rail {
  readonly points: RailPoint[];
  readonly pointCount: number;
  readonly isOscillating: boolean;
  readonly isSmooth: boolean;
  readonly lineTransitions: LineTransition[] = [];
  readonly splineTransitions: SplineTransition[] = [];
  readonly pathPercentages: number[] = [];
  readonly pathLength: number;

  constructor(route: RailRouteInput) {
    this.points = route.points.map((p) => ({ pos: [p.x, p.y, p.z] as V3, settings: [p.setting1, p.setting2] as [number, number] }));
    this.pointCount = this.points.length;
    this.isOscillating = route.setting2 === 1;
    this.isSmooth = route.setting1 === 1;
    this.buildLine();
    if (this.isSmooth)
      this.buildSpline();
    const transitions = this.isSmooth ? this.splineTransitions : this.lineTransitions;
    this.pathLength = transitions.reduce((sum, tr) => sum + tr.length, 0);
  }

  /** Index into the point list. The game reads past the ends of short routes; this wraps loops and clamps the rest. */
  private p(i: number): V3 {
    const n = this.pointCount;
    if (this.isOscillating)
      return this.points[Math.max(0, Math.min(n - 1, i))].pos;
    return this.points[((i % n) + n) % n].pos;
  }

  private buildLine(): void {
    const n = this.pointCount;
    const count = this.isOscillating ? n - 1 : n;
    for (let i = 0; i < count; i++) {
      const from = this.points[i].pos;
      const to = this.points[(i + 1) % n].pos;
      const delta = v3.sub(to, from);
      const length = v3.length(delta);
      this.lineTransitions.push({ dir: v3.normalize(delta), length, lengthInv: safeInv(length) });
    }
  }

  private controlP1(p0: V3, p1: V3, p2: V3): V3 {
    const d = v3.sub(p2, p0);
    return v3.add(p1, v3.scale(v3.normalize(d), v3.length(d) * CONTROL_POINT_SCALE));
  }

  private controlP2(p0: V3, p1: V3, p2: V3): V3 {
    const d = v3.sub(p0, p2);
    return v3.add(p1, v3.scale(v3.normalize(d), v3.length(d) * CONTROL_POINT_SCALE));
  }

  private buildSpline(): void {
    const n = this.pointCount;
    const count = this.isOscillating ? n - 1 : n;
    const transitions: SplineTransition[] = [];
    const make = (p0: V3, p1: V3, p2: V3, p3: V3): SplineTransition => ({ p0, p1, p2, p3, length: 0, lengthInv: 0 });

    if (this.isOscillating) {
      transitions.push(make(this.p(0), v3.add(v3.scale(v3.sub(this.p(1), this.p(0)), 0.25), this.p(0)), this.controlP2(this.p(0), this.p(1), this.p(2)), this.p(1)));
      for (let i = 1; i < count - 1; i++)
        transitions.push(make(this.p(i), this.controlP1(this.p(i - 1), this.p(i), this.p(i + 1)), this.controlP2(this.p(i), this.p(i + 1), this.p(i + 2)), this.p(i + 1)));
      const last = count - 1;
      const lastTransition = make(
        this.p(last),
        this.controlP1(this.p(last - 1), this.p(last), this.p(count)),
        v3.add(v3.scale(v3.sub(this.p(last), this.p(count)), 0.25), this.p(count)),
        this.p(count),
      );
      if (count === 1)
        transitions[0] = lastTransition;
      else
        transitions.push(lastTransition);
    } else {
      transitions.push(make(this.p(0), this.controlP1(this.p(count - 1), this.p(0), this.p(1)), this.controlP2(this.p(0), this.p(1), this.p(2)), this.p(1)));
      for (let i = 1; i < count - 1; i++)
        transitions.push(make(this.p(i), this.controlP1(this.p(i - 1), this.p(i), this.p(i + 1)), this.controlP2(this.p(i), this.p(i + 1), this.p(i + 2)), this.p(i + 1)));
      const last = count - 1;
      transitions.push(make(this.p(last), this.controlP1(this.p(last - 1), this.p(last), this.p(0)), this.controlP2(this.p(last), this.p(0), this.p(1)), this.p(0)));
    }

    for (const tr of transitions) {
      const waypoints: V3[] = [];
      for (let i = 0; i <= ESTIMATOR_SAMPLES; i++)
        waypoints.push(cubicBezier(ESTIMATOR_STEP * i, tr));
      const start = this.pathPercentages.length;
      let length = 0;
      for (let i = 0; i < ESTIMATOR_SAMPLES; i++) {
        this.pathPercentages.push(length);
        length += v3.length(v3.sub(waypoints[i], waypoints[i + 1]));
      }
      for (let i = start; i < start + ESTIMATOR_SAMPLES; i++)
        this.pathPercentages[i] = length > 0 ? this.pathPercentages[i] / length : 0;
      tr.length = length;
      tr.lengthInv = safeInv(length);
      this.splineTransitions.push(tr);
    }
  }
}

/** Builds the game's rail for a route, or null when it has too few points to move along. */
export function buildRail(route: RailRouteInput): Rail | null {
  if (route.points.length < 2)
    return null;
  return new Rail(route);
}

export abstract class RailInterpolator {
  readonly rail: Rail;
  readonly pointCount: number;
  readonly isOscillating: boolean;
  /** Base speed: the object's GOBJ setting 0 for every routed object (GeoObject::LoadRoute 0x80820980). */
  speed: number;
  usePerPointVelocities = false;
  curPos: V3 = [0, 0, 0];
  curTangentDir: V3 = [0, 0, 1];
  currVel = 0;
  prevPointVel = 0;
  nextPointVel = 0;
  currSegmentVel = 0;
  segmentT = 0;
  movementDirectionForward = true;
  currPointIdx = 0;
  nextPointIdx = 1;

  constructor(rail: Rail, speed: number) {
    this.rail = rail;
    this.pointCount = rail.pointCount;
    this.isOscillating = rail.isOscillating;
    this.speed = speed;
  }

  abstract init(t: number, idx: number): void;
  abstract calc(): RailStatus;
  abstract setCurrVel(vel: number): void;
  /** Finds the point `t` units behind the current position along the path (cars use it). */
  abstract evalOnPathBehind(t: number): { pos: V3; tangent: V3 };

  locationBehind(t: number): { idx: number; len: number } {
    return this.getPathLocation(t, this.rail.isSmooth ? this.rail.splineTransitions : this.rail.lineTransitions);
  }

  get curPoint(): RailPoint {
    return this.rail.points[this.clampIdx(this.currPointIdx)];
  }

  get nextPoint(): RailPoint {
    return this.rail.points[this.clampIdx(this.nextPointIdx)];
  }

  protected clampIdx(i: number): number {
    return Math.max(0, Math.min(this.pointCount - 1, i));
  }

  shouldChangeDirection(): boolean {
    if (!this.isOscillating)
      return this.nextPointIdx === this.pointCount;
    return this.movementDirectionForward ? this.nextPointIdx === this.pointCount : this.nextPointIdx === -1;
  }

  setPerPointVelocities(on: boolean): void {
    this.usePerPointVelocities = on;
  }

  /** Reverses in place (Route::RouteInterpolation::switchDirectionMaybe, used by chasing Thwomps). */
  reverseDirection(): void {
    this.movementDirectionForward = !this.movementDirectionForward;
    const curr = this.currPointIdx;
    this.currPointIdx = this.nextPointIdx;
    this.nextPointIdx = curr;
    this.segmentT = 1 - this.segmentT;
  }

  protected updateVel(): void {
    const t = this.segmentT;
    this.setCurrVel((1 - t) * this.prevPointVel + t * this.nextPointVel);
  }

  protected calcVelocities(): void {
    this.prevPointVel = this.curPoint.settings[0];
    this.nextPointVel = this.shouldChangeDirection() ? 0 : this.rail.points[this.clampIdx(this.nextPointIdx)].settings[0];
    if (this.prevPointVel === 0)
      this.prevPointVel = this.speed;
    if (this.nextPointVel === 0)
      this.nextPointVel = this.speed;
  }

  protected calcDirectionChange(): void {
    if (!this.isOscillating)
      return;
    this.nextPointIdx += this.movementDirectionForward ? -2 : 2;
    this.movementDirectionForward = !this.movementDirectionForward;
  }

  protected calcNextIndices(): void {
    const step = this.movementDirectionForward ? 1 : -1;
    this.currPointIdx += step;
    this.nextPointIdx += step;
    if (!this.isOscillating) {
      if (this.nextPointIdx === this.pointCount)
        this.nextPointIdx = 0;
      if (this.currPointIdx === this.pointCount)
        this.currPointIdx = 0;
    }
  }

  /** Walks back `t` units from the current position (getPathLocation 0x806F041C / 0x806EEFA0). */
  protected getPathLocation(t: number, transitions: { length: number; lengthInv: number }[]): { idx: number; len: number } {
    if (!this.movementDirectionForward)
      return { idx: 0, len: 0 };
    let dist = this.segmentT * transitions[this.currPointIdx].length;
    if (t <= dist)
      return { idx: this.currPointIdx, len: (dist - t) * transitions[this.currPointIdx].lengthInv };
    for (let i = 0; i < this.pointCount; i++) {
      let idx = this.currPointIdx - 1;
      if (idx === -1)
        idx = this.pointCount - 1;
      idx -= i;
      if (idx < 0)
        idx += this.pointCount;
      const tr = transitions[idx];
      if (tr === undefined)
        continue;
      dist += tr.length;
      if (t <= dist)
        return { idx, len: (dist - t) * tr.lengthInv };
    }
    return { idx: 0, len: 0 };
  }
}

export class RailLinearInterpolator extends RailInterpolator {
  private currentDirection: V3 = [0, 0, 1];

  constructor(rail: Rail, speed: number) {
    super(rail, speed);
    this.init(0, 0);
  }

  private pointPos(i: number): V3 {
    return this.rail.points[this.clampIdx(i)].pos;
  }

  init(t: number, idx: number): void {
    this.segmentT = t;
    this.currPointIdx = idx;
    if (idx === this.pointCount - 1) {
      this.nextPointIdx = idx - 1;
      this.movementDirectionForward = !this.isOscillating;
    } else {
      this.nextPointIdx = idx + 1;
      this.movementDirectionForward = true;
    }
    this.curPos = [...this.pointPos(this.currPointIdx)];
    this.currentDirection = v3.sub(this.pointPos(this.nextPointIdx), this.curPos);
    this.curTangentDir = v3.normalize(this.currentDirection);
    this.currVel = this.speed;
    this.prevPointVel = this.speed;
    this.nextPointVel = this.speed;
    this.usePerPointVelocities = false;
    this.currSegmentVel = this.speed * safeInv(v3.length(this.currentDirection));
  }

  calc(): RailStatus {
    if (this.usePerPointVelocities)
      this.updateVel();

    this.segmentT += this.currSegmentVel;
    this.curPos = v3.lerp(this.pointPos(this.currPointIdx), this.pointPos(this.nextPointIdx), this.segmentT);
    if (this.segmentT <= 1)
      return RailStatus.InProgress;

    let status = RailStatus.SegmentEnd;
    this.calcNextSegment();
    if (this.shouldChangeDirection()) {
      status = RailStatus.ChangingDirection;
      this.calcDirectionChange();
    }

    this.currentDirection = v3.sub(this.pointPos(this.nextPointIdx), this.pointPos(this.currPointIdx));
    this.curTangentDir = v3.normalize(this.currentDirection);
    this.currSegmentVel = this.currVel * safeInv(v3.length(this.currentDirection));
    return status;
  }

  private calcNextSegment(): void {
    const prevLength = v3.length(this.currentDirection);
    const overshoot = (this.segmentT - 1) * prevLength;
    this.calcNextIndices();
    if (this.shouldChangeDirection()) {
      this.segmentT = 0;
    } else {
      this.currentDirection = v3.sub(this.pointPos(this.nextPointIdx), this.pointPos(this.currPointIdx));
      this.segmentT = overshoot * safeInv(v3.length(this.currentDirection));
      if (this.segmentT > 1)
        this.segmentT = 0.99;
    }
    if (this.usePerPointVelocities)
      this.calcVelocities();
  }

  setCurrVel(vel: number): void {
    this.currVel = vel;
    this.currSegmentVel = vel * safeInv(v3.length(this.currentDirection));
  }

  evalOnPathBehind(t: number): { pos: V3; tangent: V3 } {
    const { idx, len } = this.locationBehind(t);
    const next = idx + 1 === this.pointCount ? 0 : idx + 1;
    return {
      pos: v3.lerp(this.pointPos(idx), this.pointPos(next), len),
      tangent: [...(this.rail.lineTransitions[idx]?.dir ?? this.curTangentDir)],
    };
  }
}

export class RailSmoothInterpolator extends RailInterpolator {
  prevPos: V3 = [0, 0, 0];
  /** Distance moved on the last step. */
  velocity = 0;

  constructor(rail: Rail, speed: number) {
    super(rail, speed);
    this.init(0, 0);
  }

  private transition(i: number): SplineTransition {
    const list = this.rail.splineTransitions;
    return list[Math.max(0, Math.min(list.length - 1, i))];
  }

  init(t: number, idx: number): void {
    this.segmentT = t;
    this.currPointIdx = idx;
    // The segment speed uses the velocity from before this call, as in the game.
    if (idx === this.pointCount - 1 && this.isOscillating) {
      this.nextPointIdx = idx - 1;
      this.movementDirectionForward = false;
      this.curTangentDir = this.tangentAt(t, this.transition(idx - 1));
      this.currSegmentVel = this.currVel * this.transition(this.nextPointIdx).lengthInv;
    } else {
      this.nextPointIdx = idx + 1 === this.pointCount ? 0 : idx + 1;
      this.movementDirectionForward = true;
      this.curTangentDir = this.tangentAt(t, this.transition(idx));
      this.currSegmentVel = this.currVel * this.transition(this.currPointIdx).lengthInv;
    }
    const pos = this.rail.points[this.clampIdx(idx)].pos;
    this.curPos = [...pos];
    this.prevPos = [...pos];
    this.currVel = this.speed;
    this.prevPointVel = this.speed;
    this.nextPointVel = this.speed;
    this.velocity = 0;
    this.usePerPointVelocities = false;
  }

  calc(): RailStatus {
    if (this.usePerPointVelocities)
      this.updateVel();

    this.prevPos = this.curPos;
    const t = this.movementDirectionForward ? this.calcT(this.segmentT) : this.calcT(1 - this.segmentT);
    const tr = this.movementDirectionForward ? this.transition(this.currPointIdx) : this.transition(this.nextPointIdx);
    this.curPos = cubicBezier(t, tr);
    this.curTangentDir = this.tangentAt(t, tr);
    this.velocity = v3.length(v3.sub(this.curPos, this.prevPos));
    this.segmentT += this.currSegmentVel;
    if (this.segmentT <= 1)
      return RailStatus.InProgress;

    let status = RailStatus.SegmentEnd;
    this.calcNextSegment();
    if (this.shouldChangeDirection()) {
      status = RailStatus.ChangingDirection;
      this.calcDirectionChange();
    }
    this.currSegmentVel = this.currVel * (this.movementDirectionForward ? this.transition(this.currPointIdx) : this.transition(this.nextPointIdx)).lengthInv;
    return status;
  }

  setCurrVel(vel: number): void {
    this.currVel = vel;
    this.currSegmentVel = vel * (this.movementDirectionForward ? this.transition(this.currPointIdx) : this.transition(this.nextPointIdx)).lengthInv;
  }

  evalOnPathBehind(t: number): { pos: V3; tangent: V3 } {
    const { idx, len } = this.locationBehind(t);
    const next = idx + 1 === this.pointCount ? 0 : idx + 1;
    // As in the game, the arc-length table of the current segment is used here.
    const s = this.movementDirectionForward ? this.calcT(len) : this.calcT(1 - len);
    const tr = this.movementDirectionForward ? this.transition(idx) : this.transition(next);
    return { pos: cubicBezier(s, tr), tangent: this.tangentAt(s, tr) };
  }

  private tangentAt(t: number, tr: SplineTransition): V3 {
    const c1 = v3.add(v3.sub(v3.add(v3.scale(tr.p0, -1), v3.scale(tr.p1, 3)), v3.scale(tr.p2, 3)), tr.p3);
    const c2 = v3.add(v3.sub(v3.scale(tr.p0, 3), v3.scale(tr.p1, 6)), v3.scale(tr.p2, 3));
    const c3 = v3.add(v3.scale(tr.p0, -3), v3.scale(tr.p1, 3));
    const dir = v3.normalize(v3.add(v3.add(v3.scale(c1, 3 * t * t), v3.scale(c2, 2 * t)), c3));
    return this.movementDirectionForward ? dir : v3.scale(dir, -1);
  }

  private calcT(t: number): number {
    return this.calcTFor(t, this.movementDirectionForward ? this.currPointIdx : this.nextPointIdx);
  }

  /** Arc-length reparametrisation from the per-transition length table. */
  private calcTFor(t: number, transitionIdx: number): number {
    const clamped = Math.max(0, Math.min(this.rail.splineTransitions.length - 1, transitionIdx));
    const base = clamped * ESTIMATOR_SAMPLES;
    const pct = this.rail.pathPercentages;
    let delta = 0;
    let idx = 0;
    for (let i = 0; i < ESTIMATOR_SAMPLES - 1; i++) {
      const curr = pct[base + i];
      const next = pct[base + i + 1];
      if (curr <= t && next > t) {
        delta = (t - curr) / (next - curr);
        idx = i;
      }
    }
    const last = pct[base + ESTIMATOR_SAMPLES - 1];
    if (last <= t && t <= 1) {
      idx = ESTIMATOR_SAMPLES - 1;
      delta = (t - last) / (1 - last);
    }
    return ESTIMATOR_STEP * idx + ESTIMATOR_STEP * delta;
  }

  private calcNextSegment(): void {
    const overshoot = this.segmentT - 1;
    if (this.isOscillating) {
      if (this.nextPointIdx === 0 || this.nextPointIdx === this.pointCount - 1) {
        this.segmentT = 0;
      } else if (this.movementDirectionForward) {
        this.segmentT = overshoot * this.transition(this.currPointIdx).length * this.transition(this.nextPointIdx).lengthInv;
      } else {
        this.segmentT = overshoot * this.transition(this.currPointIdx - 1).length * this.transition(this.nextPointIdx - 1).lengthInv;
      }
    } else {
      this.segmentT = overshoot * this.transition(this.currPointIdx).length * this.transition(this.nextPointIdx).lengthInv;
    }
    if (this.segmentT > 1)
      this.segmentT = 0.99;
    this.calcNextIndices();
    if (this.usePerPointVelocities)
      this.calcVelocities();
  }
}

/**
 * Creates the interpolator the game would give this route. Like the game's constructor, it
 * starts with a zero velocity and runs `init(0, 0)` once; objects then call `init` themselves.
 */
export function createRailInterpolator(rail: Rail, speed: number): RailInterpolator {
  return rail.isSmooth ? new RailSmoothInterpolator(rail, speed) : new RailLinearInterpolator(rail, speed);
}

/** The game reads GOBJ settings as s16 (`lha`). */
export function s16(value: number): number {
  return (value << 16) >> 16;
}
