/**
 * Playtest kart particles: drift sparks and smoke, boost flames, speed lines, road dust and
 * landing puffs. The rules for when each one runs live in `src/lib/playtest/kartEffects.ts`; this
 * file only spawns, moves and draws them.
 *
 * One fixed pool, struct-of-arrays, and one preallocated vertex buffer handed to the debug draw as
 * a single triangle batch: nothing is allocated per frame. Particles live in game units and step
 * once per simulated frame, so they freeze with the race when it is paused.
 */

import { vec3, type ReadonlyMat4 } from 'gl-matrix';
import { DebugDraw, DebugDrawFlags } from '../gfx/helpers/DebugDraw.js';
import type { PlaytestKartEffects, PlaytestKartPose } from '../../../../src/lib/playtest/kartAnimation.js';
import { PlaytestBoostKind, PlaytestRoadEffect } from '../../../../src/lib/playtest/kartEffects.js';

const enum Kind {
    /** Streak along its velocity, bright head fading to the tail. */
    Streak,
    /** Soft round puff that grows and fades. */
    Puff,
    /** Small falling chip (sparks, grass, stones, petals). */
    Chip,
}

const MAX_PARTICLES = 640;
const PUFF_SIDES = 6;
const FLOATS_PER_VERTEX = 7;
const MAX_VERTICES = MAX_PARTICLES * PUFF_SIDES * 3 + 4 * 2 * (PUFF_SIDES + 1) * 3;

type RGBA = readonly [number, number, number, number];

const SPARK_BLUE: RGBA = [0.45, 0.75, 1.0, 1.0];
const SPARK_BLUE_HOT: RGBA = [0.88, 0.96, 1.0, 1.0];
const SPARK_ORANGE: RGBA = [1.0, 0.58, 0.16, 1.0];
const SPARK_ORANGE_HOT: RGBA = [1.0, 0.93, 0.6, 1.0];
const DRIFT_SMOKE: RGBA = [0.95, 0.95, 0.95, 0.55];
const BRAKE_SMOKE: RGBA = [0.78, 0.78, 0.78, 0.35];
const EXHAUST_SMOKE: RGBA = [0.55, 0.55, 0.58, 0.16];
const FLAME_HOT: RGBA = [1.0, 0.9, 0.5, 0.95];
const FLAME: RGBA = [1.0, 0.45, 0.1, 0.85];
const FLAME_MUSHROOM: RGBA = [1.0, 0.32, 0.08, 0.9];
const SPEED_LINE_ALPHA = 0.35;
const SPEED_LINE_TAIL: RGBA = [1.0, 1.0, 1.0, 0.0];
/** Rewritten in place each frame with the current fade. */
const speedLineColor: [number, number, number, number] = [1.0, 1.0, 1.0, SPEED_LINE_ALPHA];
const LANDING_DUST: RGBA = [0.86, 0.82, 0.74, 0.5];

/** Puff and chip colours per road effect, indexed by {@link PlaytestRoadEffect}. */
const ROAD_PUFF: readonly (RGBA | null)[] = [
    null,
    [0.74, 0.62, 0.45, 0.45], // dust
    [0.8, 0.9, 0.64, 0.5],   // grass
    [0.85, 0.93, 1.0, 0.45],  // water
    [0.42, 0.32, 0.22, 0.5],  // mud
    [0.62, 0.78, 0.45, 0.25], // flowers
    [0.62, 0.6, 0.56, 0.4],   // stones
    [0.96, 0.97, 1.0, 0.55],  // snow
];
const ROAD_CHIP: readonly (RGBA | null)[] = [
    null,
    null,
    [0.62, 0.86, 0.34, 1.0],
    [0.8, 0.92, 1.0, 0.85],
    [0.32, 0.23, 0.15, 1.0],
    [1.0, 0.62, 0.78, 1.0],
    [0.5, 0.48, 0.45, 1.0],
    [1.0, 1.0, 1.0, 0.9],
];

const sv0 = vec3.create();
const sv1 = vec3.create();
const sv2 = vec3.create();
const sSide = vec3.create();
const sRight = vec3.create();
const sUp = vec3.create();
const sView = vec3.create();
const sOrigin = vec3.create();
const sAxisZ = vec3.create();
const sTip = vec3.create();

export class PlaytestEffects {
    private count = 0;
    private readonly px = new Float32Array(MAX_PARTICLES);
    private readonly py = new Float32Array(MAX_PARTICLES);
    private readonly pz = new Float32Array(MAX_PARTICLES);
    private readonly vx = new Float32Array(MAX_PARTICLES);
    private readonly vy = new Float32Array(MAX_PARTICLES);
    private readonly vz = new Float32Array(MAX_PARTICLES);
    private readonly age = new Float32Array(MAX_PARTICLES);
    private readonly life = new Float32Array(MAX_PARTICLES);
    private readonly size0 = new Float32Array(MAX_PARTICLES);
    private readonly size1 = new Float32Array(MAX_PARTICLES);
    private readonly gravity = new Float32Array(MAX_PARTICLES);
    private readonly drag = new Float32Array(MAX_PARTICLES);
    private readonly color = new Float32Array(MAX_PARTICLES * 4);
    private readonly tail = new Float32Array(MAX_PARTICLES * 4);
    private readonly kind = new Uint8Array(MAX_PARTICLES);
    private readonly vertices = new Float32Array(MAX_VERTICES * FLOATS_PER_VERTEX);
    private vertexCount = 0;

    private lastTick = 0;
    private random = 0x2545f491;
    private lastSparkLevel = 0;
    private readonly up = vec3.create();
    private readonly velocity = vec3.create();

    public clear(): void {
        this.count = 0;
        this.lastTick = 0;
        this.random = 0x2545f491;
        this.lastSparkLevel = 0;
    }

    private rand(): number {
        // xorshift32: deterministic and allocation-free.
        let x = this.random;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        this.random = x >>> 0;
        return this.random / 0x100000000;
    }

    private spawn(kind: Kind, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size0: number, size1: number, gravity: number, drag: number, color: RGBA, tail: RGBA = color): void {
        if (this.count >= MAX_PARTICLES)
            return;
        const i = this.count++;
        this.kind[i] = kind;
        this.px[i] = x; this.py[i] = y; this.pz[i] = z;
        this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
        this.age[i] = 0;
        this.life[i] = life;
        this.size0[i] = size0;
        this.size1[i] = size1;
        this.gravity[i] = gravity;
        this.drag[i] = drag;
        const c = i * 4;
        this.color[c] = color[0]; this.color[c + 1] = color[1]; this.color[c + 2] = color[2]; this.color[c + 3] = color[3];
        this.tail[c] = tail[0]; this.tail[c + 1] = tail[1]; this.tail[c + 2] = tail[2]; this.tail[c + 3] = tail[3];
    }

    /** A puff at `p` drifting along `dir` (game units per frame) plus a share of the kart's motion. */
    private puff(p: vec3, dir: vec3, speed: number, inherit: number, life: number, size0: number, size1: number, color: RGBA): void {
        const v = this.velocity, j = 0.6;
        this.spawn(Kind.Puff,
            p[0] + (this.rand() - 0.5) * 4, p[1] + (this.rand() - 0.5) * 4, p[2] + (this.rand() - 0.5) * 4,
            dir[0] * speed + v[0] * inherit + (this.rand() - 0.5) * j, dir[1] * speed + v[1] * inherit + (this.rand() - 0.5) * j, dir[2] * speed + v[2] * inherit + (this.rand() - 0.5) * j,
            life * (0.8 + 0.4 * this.rand()), size0, size1, -0.01, 0.06, color);
    }

    /** A chip thrown up and back from `p`. */
    private chip(p: vec3, back: vec3, color: RGBA, size: number, up: number, out: number, life: number, inherit: number): void {
        const v = this.velocity, u = this.up;
        const sx = this.rand() - 0.5, sz = this.rand() - 0.5;
        const b = out * (0.5 + this.rand()), h = up * (0.6 + 0.8 * this.rand());
        this.spawn(Kind.Chip, p[0], p[1], p[2],
            back[0] * b + u[0] * h + sx * out + v[0] * inherit, back[1] * b + u[1] * h + v[1] * inherit, back[2] * b + u[2] * h + sz * out + v[2] * inherit,
            life * (0.7 + 0.6 * this.rand()), size, size * 0.6, 0.55, 0.02, color);
    }

    private emit(effects: PlaytestKartEffects): void {
        const state = effects.state;
        const back = effects.back, up = this.up;

        // Drift sparks per grounded rear tire; chips ride along.
        if (state.sparkLevel > 0) {
            const color = state.sparkLevel === 2 ? SPARK_ORANGE : SPARK_BLUE;
            const hot = state.sparkLevel === 2 ? SPARK_ORANGE_HOT : SPARK_BLUE_HOT;
            for (let w = 0; w < effects.sparkPointCount; w++) {
                if (!state.rearGrounded[w])
                    continue;
                const p = effects.sparkPoints[w];
                // A short glow that rides with the wheel, so the charge colour reads at a glance.
                this.puff(p, up, 0, 1, 4, 18, 12, color);
                this.puff(p, up, 0, 1, 3, 10, 7, hot);
                for (let n = 0; n < 3; n++) {
                    const sx = this.rand() - 0.5, sz = this.rand() - 0.5;
                    const b = 3 + 5 * this.rand(), h = 3 + 6 * this.rand();
                    this.spawn(Kind.Streak, p[0], p[1], p[2],
                        back[0] * b + up[0] * h + sx * 7 + this.velocity[0] * 0.8,
                        back[1] * b + up[1] * h + this.velocity[1] * 0.8,
                        back[2] * b + up[2] * h + sz * 7 + this.velocity[2] * 0.8,
                        7 + 6 * this.rand(), 3.2, 1.0, 0.7, 0.04, n === 0 ? hot : color, color);
                }
                this.chip(p, back, hot, 1.1, 5, 3, 10, 0.8);
            }
        }

        if (state.driftSmoke || state.brakeSmoke) {
            const color = state.driftSmoke ? DRIFT_SMOKE : BRAKE_SMOKE;
            for (let w = 0; w < effects.sparkPointCount; w++) {
                if (state.rearGrounded[w] && this.rand() < 0.8)
                    this.puff(effects.sparkPoints[w], up, 0.5, 0.6, 26, 7, 22, color);
            }
        }

        // Road dust and debris per tire.
        const speedScale = Math.min(1, Math.abs(state.speed) / 60);
        for (let t = 0; t < effects.tirePointCount; t++) {
            const road = state.road[t];
            if (road === PlaytestRoadEffect.None)
                continue;
            const p = effects.tirePoints[t];
            const puffColor = ROAD_PUFF[road];
            if (puffColor !== null && this.rand() < 0.35 + 0.4 * speedScale)
                this.puff(p, up, 1.2, 0.35, 22, 7, 20 + 8 * speedScale, puffColor);
            const chipColor = ROAD_CHIP[road];
            if (chipColor !== null && this.rand() < 0.5 * speedScale + 0.2)
                this.chip(p, back, chipColor, road === PlaytestRoadEffect.Water ? 1.8 : 1.6, road === PlaytestRoadEffect.Water ? 8 : 7, 3, 18, 0.5);
        }

        // Exhaust: light puffs while accelerating, flames and a burst on boosts.
        for (let e = 0; e < effects.exhaustCount; e++) {
            const frame = effects.exhausts[e];
            vec3.set(sOrigin, frame[12], frame[13], frame[14]);
            vec3.set(sAxisZ, frame[8], frame[9], frame[10]);
            vec3.normalize(sAxisZ, sAxisZ);
            vec3.negate(sv1, sAxisZ);
            if (state.boostKind !== PlaytestBoostKind.None) {
                const color = state.boostKind === PlaytestBoostKind.Mushroom ? FLAME_MUSHROOM : FLAME;
                this.puff(sOrigin, sv1, 2.5, 0.9, 6, 7, 3, color);
                if (state.boostStarted) {
                    const burst = state.boostKind === PlaytestBoostKind.MiniTurbo ? (this.lastSparkLevel === 2 ? SPARK_ORANGE_HOT : SPARK_BLUE_HOT) : FLAME_HOT;
                    for (let n = 0; n < 10; n++)
                        this.puff(sOrigin, sv1, 2 + 3 * this.rand(), 0.7, 14, 9, 3, n < 4 ? burst : color);
                }
            } else if (state.exhaustSmoke && this.rand() < 0.18) {
                this.puff(sOrigin, sv1, 1.2, 0.6, 18, 2.5, 7, EXHAUST_SMOKE);
            }
        }
        this.lastSparkLevel = state.sparkLevel;

        // Landing puffs ringed around the tires.
        if (state.landing > 0) {
            const per = state.landing === 2 ? 5 : 2;
            for (let t = 0; t < effects.tirePointCount; t++) {
                for (let n = 0; n < per; n++) {
                    const a = this.rand() * Math.PI * 2;
                    vec3.set(sv2, Math.cos(a), 0.15, Math.sin(a));
                    this.puff(effects.tirePoints[t], sv2, state.landing === 2 ? 3.2 : 2, 0.65, 24, 12, state.landing === 2 ? 32 : 21, LANDING_DUST);
                }
            }
        }

        // Speed lines: world-fixed streaks around and ahead of the kart that it rushes past.
        if (state.speedLines > 0.01) {
            const speed = vec3.length(this.velocity);
            if (speed > 1) {
                vec3.scale(sv1, this.velocity, 1 / speed);
                speedLineColor[3] = SPEED_LINE_ALPHA * state.speedLines;
                const p = effects.sparkPointCount > 0 ? effects.sparkPoints[0] : effects.tirePoints[0];
                for (let n = 0; n < 2; n++) {
                    // Random point on a ring around the travel direction.
                    vec3.set(sv2, this.rand() - 0.5, this.rand() - 0.5, this.rand() - 0.5);
                    vec3.scaleAndAdd(sv2, sv2, sv1, -vec3.dot(sv2, sv1));
                    const len = vec3.length(sv2);
                    if (len < 1e-4)
                        continue;
                    vec3.scale(sv2, sv2, (70 + 90 * this.rand()) / len);
                    const ahead = speed * (3 + 5 * this.rand());
                    this.spawn(Kind.Streak,
                        p[0] + sv2[0] + sv1[0] * ahead + up[0] * 40, p[1] + sv2[1] + sv1[1] * ahead + up[1] * 40, p[2] + sv2[2] + sv1[2] * ahead + up[2] * 40,
                        0, 0, 0, 12, 0.6, 0.3, 0, 0, speedLineColor, SPEED_LINE_TAIL);
                }
            }
        }
    }

    private simulate(): void {
        const up = this.up;
        for (let i = 0; i < this.count;) {
            this.age[i] += 1;
            if (this.age[i] >= this.life[i]) {
                this.remove(i);
                continue;
            }
            const keep = 1 - this.drag[i], g = this.gravity[i];
            this.vx[i] = this.vx[i] * keep - up[0] * g;
            this.vy[i] = this.vy[i] * keep - up[1] * g;
            this.vz[i] = this.vz[i] * keep - up[2] * g;
            this.px[i] += this.vx[i];
            this.py[i] += this.vy[i];
            this.pz[i] += this.vz[i];
            i++;
        }
    }

    private remove(i: number): void {
        const last = --this.count;
        if (i === last)
            return;
        this.kind[i] = this.kind[last];
        this.px[i] = this.px[last]; this.py[i] = this.py[last]; this.pz[i] = this.pz[last];
        this.vx[i] = this.vx[last]; this.vy[i] = this.vy[last]; this.vz[i] = this.vz[last];
        this.age[i] = this.age[last];
        this.life[i] = this.life[last];
        this.size0[i] = this.size0[last];
        this.size1[i] = this.size1[last];
        this.gravity[i] = this.gravity[last];
        this.drag[i] = this.drag[last];
        this.color.copyWithin(i * 4, last * 4, last * 4 + 4);
        this.tail.copyWithin(i * 4, last * 4, last * 4 + 4);
    }

    private vertex(p: vec3, r: number, g: number, b: number, a: number): void {
        if (this.vertexCount >= MAX_VERTICES)
            return;
        const o = this.vertexCount++ * FLOATS_PER_VERTEX;
        const d = this.vertices;
        d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2];
        d[o + 3] = r; d[o + 4] = g; d[o + 5] = b; d[o + 6] = Math.min(1, Math.max(0, a));
    }

    /**
     * Advances the particles to `effects.state.tick` and draws them. `toScene` maps game units to
     * the scene; `cameraWorld` is the camera's world matrix in scene space.
     */
    public draw(debugDraw: Pick<DebugDraw, 'drawTrianglesPC'>, pose: PlaytestKartPose, kartScale: number, toScene: ReadonlyMat4, cameraWorld: ReadonlyMat4): void {
        const { effects, effectFrames } = pose;
        const tick = effects.state.tick;
        if (tick < this.lastTick)
            this.clear();
        const first = Math.max(this.lastTick, tick - effectFrames.length);
        for (let i = first; i < tick; i++) {
            const frame = effectFrames[i % effectFrames.length];
            vec3.copy(this.up, frame.up);
            vec3.copy(this.velocity, frame.velocity);
            this.simulate();
            this.emit(frame);
        }
        this.lastTick = tick;

        const sceneScale = Math.hypot(toScene[0], toScene[1], toScene[2]);
        vec3.set(sRight, cameraWorld[0], cameraWorld[1], cameraWorld[2]);
        vec3.set(sUp, cameraWorld[4], cameraWorld[5], cameraWorld[6]);
        vec3.set(sView, cameraWorld[8], cameraWorld[9], cameraWorld[10]);
        this.vertexCount = 0;

        for (let i = 0; i < this.count; i++) {
            const t = this.age[i] / this.life[i];
            const size = (this.size0[i] + (this.size1[i] - this.size0[i]) * t) * sceneScale;
            const c = i * 4;
            vec3.transformMat4(sv0, vec3.set(sv0, this.px[i], this.py[i], this.pz[i]), toScene);
            const fade = 1 - t;
            if (this.kind[i] === Kind.Puff) {
                // Soft disc: opaque-ish centre, transparent rim.
                const r = this.color[c], g = this.color[c + 1], b = this.color[c + 2];
                const a = this.color[c + 3] * fade * Math.min(1, this.age[i] / 3 + 0.35);
                for (let s = 0; s < PUFF_SIDES; s++) {
                    const a0 = (s / PUFF_SIDES) * Math.PI * 2, a1 = ((s + 1) / PUFF_SIDES) * Math.PI * 2;
                    vec3.scaleAndAdd(sv1, sv0, sRight, Math.cos(a0) * size);
                    vec3.scaleAndAdd(sv1, sv1, sUp, Math.sin(a0) * size);
                    vec3.scaleAndAdd(sv2, sv0, sRight, Math.cos(a1) * size);
                    vec3.scaleAndAdd(sv2, sv2, sUp, Math.sin(a1) * size);
                    this.vertex(sv0, r, g, b, a);
                    this.vertex(sv1, r, g, b, 0);
                    this.vertex(sv2, r, g, b, 0);
                }
            } else if (this.kind[i] === Kind.Chip) {
                const a = this.color[c + 3] * Math.min(1, fade * 2);
                vec3.scaleAndAdd(sv1, sv0, sRight, size);
                vec3.scaleAndAdd(sv2, sv0, sUp, size);
                vec3.scaleAndAdd(sTip, sv0, sRight, -size * 0.5);
                vec3.scaleAndAdd(sTip, sTip, sUp, -size * 0.5);
                this.vertex(sTip, this.color[c], this.color[c + 1], this.color[c + 2], a);
                this.vertex(sv1, this.color[c], this.color[c + 1], this.color[c + 2], a);
                this.vertex(sv2, this.color[c], this.color[c + 1], this.color[c + 2], a);
            } else {
                // Streak: the head is the particle, the tail trails back along its motion relative to the kart.
                const kv = this.velocity;
                vec3.set(sTip, this.px[i] - (this.vx[i] - kv[0]) * 1.2, this.py[i] - (this.vy[i] - kv[1]) * 1.2, this.pz[i] - (this.vz[i] - kv[2]) * 1.2);
                vec3.transformMat4(sTip, sTip, toScene);
                vec3.sub(sSide, sTip, sv0);
                vec3.cross(sSide, sSide, sView);
                const length = vec3.length(sSide);
                if (length < 1e-6)
                    continue;
                vec3.scale(sSide, sSide, size / length);
                vec3.add(sv1, sv0, sSide);
                vec3.sub(sv2, sv0, sSide);
                const a = this.color[c + 3] * Math.min(1, fade * 1.5);
                this.vertex(sv1, this.color[c], this.color[c + 1], this.color[c + 2], a);
                this.vertex(sv2, this.color[c], this.color[c + 1], this.color[c + 2], a);
                this.vertex(sTip, this.tail[c], this.tail[c + 1], this.tail[c + 2], this.tail[c + 3] * fade * 0.5);
            }
        }

        // Boost flames: a flickering soft cone out of each pipe.
        const state = effects.state;
        if (state.boostKind !== PlaytestBoostKind.None) {
            for (let e = 0; e < effects.exhaustCount; e++) {
                const frame = effects.exhausts[e];
                vec3.set(sOrigin, frame[12], frame[13], frame[14]);
                vec3.set(sAxisZ, frame[8], frame[9], frame[10]);
                vec3.normalize(sAxisZ, sAxisZ);
                const flicker = 1 + 0.25 * Math.sin(tick * 2.4 + e);
                const outer = state.boostKind === PlaytestBoostKind.Mushroom ? FLAME_MUSHROOM : FLAME;
                const k = Math.max(0.2, kartScale);
                this.flame(toScene, 17 * k, 115 * k * flicker, outer, sceneScale);
                this.flame(toScene, 9 * k, 72 * k * flicker, FLAME_HOT, sceneScale);
            }
        }

        if (this.vertexCount > 0)
            debugDraw.drawTrianglesPC(this.vertices, this.vertexCount, { flags: DebugDrawFlags.WorldSpace });
    }

    /** A camera-facing flame from `sOrigin` along -`sAxisZ`, plus a round glow so it still reads end-on. */
    private flame(toScene: ReadonlyMat4, radius: number, length: number, color: RGBA, sceneScale: number): void {
        vec3.scaleAndAdd(sTip, sOrigin, sAxisZ, -length);
        vec3.transformMat4(sTip, sTip, toScene);
        vec3.transformMat4(sv0, sOrigin, toScene);
        const r = radius * sceneScale;
        vec3.sub(sSide, sTip, sv0);
        vec3.cross(sSide, sSide, sView);
        const len = vec3.length(sSide);
        if (len > 1e-6) {
            vec3.scale(sSide, sSide, r / len);
            vec3.add(sv1, sv0, sSide);
            vec3.sub(sv2, sv0, sSide);
            this.vertex(sv1, color[0], color[1], color[2], color[3]);
            this.vertex(sv2, color[0], color[1], color[2], color[3]);
            this.vertex(sTip, color[0], color[1], color[2], 0);
        }
        // Keep the end-on glow outside the exhaust mesh, even at a shallow chase angle.
        vec3.lerp(sv0, sv0, sTip, 0.28);
        for (let s = 0; s < PUFF_SIDES; s++) {
            const a0 = (s / PUFF_SIDES) * Math.PI * 2, a1 = ((s + 1) / PUFF_SIDES) * Math.PI * 2;
            vec3.scaleAndAdd(sv1, sv0, sRight, Math.cos(a0) * r * 1.3);
            vec3.scaleAndAdd(sv1, sv1, sUp, Math.sin(a0) * r * 1.3);
            vec3.scaleAndAdd(sv2, sv0, sRight, Math.cos(a1) * r * 1.3);
            vec3.scaleAndAdd(sv2, sv2, sUp, Math.sin(a1) * r * 1.3);
            this.vertex(sv0, color[0], color[1], color[2], color[3]);
            this.vertex(sv1, color[0], color[1], color[2], 0);
            this.vertex(sv2, color[0], color[1], color[2], 0);
        }
    }
}
