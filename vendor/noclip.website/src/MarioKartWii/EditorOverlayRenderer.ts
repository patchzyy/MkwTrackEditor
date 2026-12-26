// Editor overlay primitives (local addition for the MKW track editor).
//
// Everything the level editor draws over the track that has to stay crisp -- route lines, the
// small type-coloured markers, wire boxes -- is built here in *screen space*: a line is a quad
// exactly N pixels wide, a marker is a polygon exactly N pixels across, whatever the camera
// distance. Each vertex still carries its NDC depth (`DebugDrawFlags.ScreenSpaceDepth`), so with
// `DepthTint` whatever the track hides is dimmed instead of vanishing or drawing over the road.

import { vec3, vec4, type ReadonlyMat4, type ReadonlyVec3 } from 'gl-matrix';
import { DebugDraw, DebugDrawFlags } from '../gfx/helpers/DebugDraw.js';

import type { OverlayMarkerShape, OverlayRgba } from './EditorOverlayStyle.js';

export type { OverlayMarkerShape, OverlayRgba };

const STRIDE = 7;
const NEAR_W = 1e-3;
const CULL_MARGIN = 48;
const HALO: OverlayRgba = [0.02, 0.02, 0.03, 0.62];
/** Route direction chevron, as two triangles sharing the tip. */
const ARROW_LEFT = [1.1, 0, -0.8, 0.85, -0.35, 0];
const ARROW_RIGHT = [1.1, 0, -0.35, 0, -0.8, -0.85];

/** Growable vertex staging buffer (x, y, z, r, g, b, a per vertex). */
class VertexBatch {
    public data = new Float32Array(STRIDE * 3 * 1024);
    public count = 0;

    public clear(): void {
        this.count = 0;
    }

    public reserve(extra: number): void {
        const needed = (this.count + extra) * STRIDE;
        if (needed <= this.data.length)
            return;
        let size = Math.max(this.data.length, STRIDE * 64);
        while (size < needed)
            size *= 2;
        const next = new Float32Array(size);
        next.set(this.data.subarray(0, this.count * STRIDE));
        this.data = next;
    }

    public vertex(x: number, y: number, z: number, c: OverlayRgba, alphaScale = 1): void {
        const o = this.count * STRIDE;
        const d = this.data;
        d[o] = x; d[o + 1] = y; d[o + 2] = z;
        d[o + 3] = c[0]; d[o + 4] = c[1]; d[o + 5] = c[2]; d[o + 6] = c[3] * alphaScale;
        this.count++;
    }
}

/** A point projected to the backbuffer: pixels (y down) plus NDC depth. */
export interface ProjectedPoint {
    x: number;
    y: number;
    z: number;
    /** Distance from the eye in scene units (orthographic: along the view axis). */
    distance: number;
}

export interface OverlayFrame {
    clipFromWorld: ReadonlyMat4;
    width: number;
    height: number;
    /** Device pixels per CSS pixel; every size below is in CSS pixels. */
    pixelRatio: number;
    /** Game units to scene units (the scene draws everything at 0.1). */
    worldScale: number;
    eye: ReadonlyVec3;
    orthographic: boolean;
}

/**
 * Collects one frame of screen-space overlay geometry in two layers -- depth-tinted (normal) and
 * on top (selection, gizmo-adjacent handles) -- and hands both to `DebugDraw` in `flush`.
 */
export class EditorOverlayRenderer {
    private tinted = new VertexBatch();
    private onTop = new VertexBatch();
    private frame: OverlayFrame | null = null;
    private clipA = vec4.create();
    private clipB = vec4.create();
    private scratch = vec3.create();
    private scratchB = vec3.create();
    private projA: ProjectedPoint = { x: 0, y: 0, z: 0, distance: 0 };
    private projB: ProjectedPoint = { x: 0, y: 0, z: 0, distance: 0 };
    private projC: ProjectedPoint = { x: 0, y: 0, z: 0, distance: 0 };
    public stats = { markers: 0, lines: 0, vertices: 0 };

    public begin(frame: OverlayFrame): void {
        this.frame = frame;
        this.tinted.clear();
        this.onTop.clear();
        this.stats.markers = 0;
        this.stats.lines = 0;
    }

    /** CSS pixels to backbuffer pixels. */
    public px(css: number): number {
        return css * (this.frame?.pixelRatio ?? 1);
    }

    /**
     * Projects a game-space point. The depth is pulled a little towards the eye so a marker sitting
     * on the road is not dimmed by the road itself.
     */
    public project(dst: ProjectedPoint, p: { x: number; y: number; z: number }, depthBias = true): ProjectedPoint | null {
        const frame = this.frame;
        if (frame === null)
            return null;
        const s = frame.worldScale;
        const world = vec3.set(this.scratch, p.x * s, p.y * s, p.z * s);
        const toEye = vec3.sub(this.scratchB, frame.eye, world);
        const distance = vec3.length(toEye);
        if (depthBias && !frame.orthographic && distance > 1e-4) {
            const bias = Math.min(Math.max(distance * 0.02, 2), 60);
            vec3.scaleAndAdd(world, world, toEye, bias / distance);
        }
        const clip = vec4.set(this.clipA, world[0], world[1], world[2], 1);
        vec4.transformMat4(clip, clip, frame.clipFromWorld);
        if (clip[3] <= NEAR_W)
            return null;
        dst.x = (clip[0] / clip[3] * 0.5 + 0.5) * frame.width;
        dst.y = (0.5 - clip[1] / clip[3] * 0.5) * frame.height;
        dst.z = clip[2] / clip[3];
        dst.distance = distance;
        return dst;
    }

    public isOnScreen(p: ProjectedPoint, margin = CULL_MARGIN): boolean {
        const frame = this.frame!;
        return p.x >= -margin && p.y >= -margin && p.x <= frame.width + margin && p.y <= frame.height + margin;
    }

    private batch(top: boolean): VertexBatch {
        return top ? this.onTop : this.tinted;
    }

    private tri(b: VertexBatch, ax: number, ay: number, bx: number, by: number, cx: number, cy: number, z: number, c: OverlayRgba): void {
        b.vertex(ax, ay, z, c);
        b.vertex(bx, by, z, c);
        b.vertex(cx, cy, z, c);
    }

    /** Filled convex polygon (local pixel offsets), rotated by `angle` and centred on (x, y). */
    private polygon(b: VertexBatch, x: number, y: number, z: number, points: readonly number[], scale: number, angle: number, c: OverlayRgba): void {
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const n = points.length / 2;
        b.reserve((n - 2) * 3);
        const px = (i: number) => x + (points[i * 2] * cos - points[i * 2 + 1] * sin) * scale;
        const py = (i: number) => y + (points[i * 2] * sin + points[i * 2 + 1] * cos) * scale;
        for (let i = 1; i + 1 < n; i++)
            this.tri(b, px(0), py(0), px(i), py(i), px(i + 1), py(i + 1), z, c);
    }

    /** Ring between radius `r0` and `r1` (pixels). */
    private ring(b: VertexBatch, x: number, y: number, z: number, r0: number, r1: number, c: OverlayRgba, segments = 16): void {
        b.reserve(segments * 6);
        for (let i = 0; i < segments; i++) {
            const t0 = (i / segments) * Math.PI * 2, t1 = ((i + 1) / segments) * Math.PI * 2;
            const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
            this.tri(b, x + c0 * r0, y + s0 * r0, x + c0 * r1, y + s0 * r1, x + c1 * r1, y + s1 * r1, z, c);
            this.tri(b, x + c0 * r0, y + s0 * r0, x + c1 * r1, y + s1 * r1, x + c1 * r0, y + s1 * r0, z, c);
        }
    }

    private disc(b: VertexBatch, x: number, y: number, z: number, r: number, c: OverlayRgba, segments = 14): void {
        b.reserve(segments * 3);
        for (let i = 0; i < segments; i++) {
            const t0 = (i / segments) * Math.PI * 2, t1 = ((i + 1) / segments) * Math.PI * 2;
            this.tri(b, x, y, x + Math.cos(t0) * r, y + Math.sin(t0) * r, x + Math.cos(t1) * r, y + Math.sin(t1) * r, z, c);
        }
    }

    /** Axis-aligned or rotated quad outline of thickness `t` around a half-size `h`. */
    private squareOutline(b: VertexBatch, x: number, y: number, z: number, h: number, t: number, angle: number, c: OverlayRgba): void {
        const outer = [-h, -h, h, -h, h, h, -h, h];
        const inner = [-(h - t), -(h - t), h - t, -(h - t), h - t, h - t, -(h - t), h - t];
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const X = (pts: number[], i: number) => x + pts[i * 2] * cos - pts[i * 2 + 1] * sin;
        const Y = (pts: number[], i: number) => y + pts[i * 2] * sin + pts[i * 2 + 1] * cos;
        b.reserve(24);
        for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            this.tri(b, X(outer, i), Y(outer, i), X(outer, j), Y(outer, j), X(inner, j), Y(inner, j), z, c);
            this.tri(b, X(outer, i), Y(outer, i), X(inner, j), Y(inner, j), X(inner, i), Y(inner, i), z, c);
        }
    }

    /**
     * One marker. `size` is the CSS-pixel half extent. `angle` (radians, screen space, 0 = +x)
     * orients the directional shapes. The dark halo underneath keeps it readable on snow and asphalt.
     */
    public marker(p: ProjectedPoint, shape: OverlayMarkerShape, size: number, fill: OverlayRgba, options: { angle?: number; onTop?: boolean; ring?: OverlayRgba | null } = {}): void {
        const b = this.batch(options.onTop === true);
        const s = this.px(size);
        const halo = this.px(1.35);
        const a = options.angle ?? 0;
        const z = p.z;
        this.stats.markers++;
        switch (shape) {
        case 'diamond': {
            const pts = [0, -1, 1, 0, 0, 1, -1, 0];
            this.polygon(b, p.x, p.y, z, pts, s + halo * 1.4, 0, HALO);
            this.polygon(b, p.x, p.y, z, pts, s, 0, fill);
            break;
        }
        case 'diamondHollow': {
            const t = this.px(2);
            this.squareOutline(b, p.x, p.y, z, s * 0.78 + halo, t + halo * 2, Math.PI / 4, HALO);
            this.squareOutline(b, p.x, p.y, z, s * 0.78, t, Math.PI / 4, fill);
            break;
        }
        case 'square': {
            const pts = [-0.8, -0.8, 0.8, -0.8, 0.8, 0.8, -0.8, 0.8];
            this.polygon(b, p.x, p.y, z, pts, s + halo * 1.25, 0, HALO);
            this.polygon(b, p.x, p.y, z, pts, s, 0, fill);
            break;
        }
        case 'squareHollow': {
            const t = this.px(2);
            this.squareOutline(b, p.x, p.y, z, s * 0.85 + halo, t + halo * 2, 0, HALO);
            this.squareOutline(b, p.x, p.y, z, s * 0.85, t, 0, fill);
            break;
        }
        case 'triangle': {
            const pts = [1.15, 0, -0.75, 0.8, -0.75, -0.8];
            this.polygon(b, p.x, p.y, z, pts, s + halo * 1.6, a, HALO);
            this.polygon(b, p.x, p.y, z, pts, s, a, fill);
            break;
        }
        case 'chevron': {
            // Concave: two triangles sharing the tip.
            const left = [1.15, 0, -0.7, 0.9, -0.25, 0];
            const right = [1.15, 0, -0.25, 0, -0.7, -0.9];
            this.polygon(b, p.x, p.y, z, left, s + halo * 1.6, a, HALO);
            this.polygon(b, p.x, p.y, z, right, s + halo * 1.6, a, HALO);
            this.polygon(b, p.x, p.y, z, left, s, a, fill);
            this.polygon(b, p.x, p.y, z, right, s, a, fill);
            break;
        }
        case 'dot':
            this.disc(b, p.x, p.y, z, s + halo, HALO, 12);
            this.disc(b, p.x, p.y, z, s, fill, 12);
            break;
        case 'crosshair': {
            const t = this.px(1.6);
            this.ring(b, p.x, p.y, z, s * 0.62 - halo, s * 0.62 + t + halo, HALO, 18);
            this.ring(b, p.x, p.y, z, s * 0.62, s * 0.62 + t, fill, 18);
            for (let i = 0; i < 4; i++) {
                const ang = i * Math.PI / 2;
                const dx = Math.cos(ang), dy = Math.sin(ang);
                this.strokePx(b, p.x + dx * s * 0.25, p.y + dy * s * 0.25, p.x + dx * s * 1.15, p.y + dy * s * 1.15, z, t + halo * 2, HALO);
                this.strokePx(b, p.x + dx * s * 0.25, p.y + dy * s * 0.25, p.x + dx * s * 1.15, p.y + dy * s * 1.15, z, t, fill);
            }
            break;
        }
        case 'camera': {
            // Body plus a lens cone pointing where the camera looks.
            const body = [-1.0, -0.58, 0.25, -0.58, 0.25, 0.58, -1.0, 0.58];
            const lens = [0.2, 0, 1.0, -0.62, 1.0, 0.62];
            this.polygon(b, p.x, p.y, z, body, s + halo * 1.3, a, HALO);
            this.polygon(b, p.x, p.y, z, lens, s + halo * 1.3, a, HALO);
            this.polygon(b, p.x, p.y, z, body, s, a, fill);
            this.polygon(b, p.x, p.y, z, lens, s, a, fill);
            break;
        }
        case 'cube': {
            // Billboard for an object with no model: a tile with a box glyph.
            const tile = [-1, -1, 1, -1, 1, 1, -1, 1];
            this.polygon(b, p.x, p.y, z, tile, s + halo * 1.2, 0, HALO);
            this.polygon(b, p.x, p.y, z, tile, s, 0, fill);
            const glyph: OverlayRgba = [0.12, 0.12, 0.13, 0.9];
            this.squareOutline(b, p.x, p.y + s * 0.12, z, s * 0.42, this.px(1.4), 0, glyph);
            this.strokePx(b, p.x - s * 0.42, p.y - s * 0.3, p.x - s * 0.18, p.y - s * 0.56, z, this.px(1.4), glyph);
            this.strokePx(b, p.x + s * 0.42, p.y - s * 0.3, p.x + s * 0.66, p.y - s * 0.56, z, this.px(1.4), glyph);
            this.strokePx(b, p.x - s * 0.18, p.y - s * 0.56, p.x + s * 0.66, p.y - s * 0.56, z, this.px(1.4), glyph);
            break;
        }
        case 'flag': {
            const t = this.px(1.8);
            this.strokePx(b, p.x - s * 0.55, p.y + s, p.x - s * 0.55, p.y - s, z, t + halo * 2, HALO);
            const cloth = [-0.55, -1, 0.95, -0.62, -0.55, -0.2];
            this.polygon(b, p.x, p.y, z, cloth, s + halo, 0, HALO);
            this.strokePx(b, p.x - s * 0.55, p.y + s, p.x - s * 0.55, p.y - s, z, t, fill);
            this.polygon(b, p.x, p.y, z, cloth, s, 0, fill);
            break;
        }
        }
        if (options.ring) {
            const r = s * 1.25 + this.px(3);
            this.ring(b, p.x, p.y, z, r, r + this.px(1.6), options.ring, 20);
        }
    }

    /** Screen-space stroke between two pixel positions at one depth. */
    private strokePx(b: VertexBatch, ax: number, ay: number, bx: number, by: number, z: number, width: number, c: OverlayRgba): void {
        let dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 1e-3)
            return;
        dx /= len; dy /= len;
        const nx = -dy * width * 0.5, ny = dx * width * 0.5;
        b.reserve(6);
        this.tri(b, ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, z, c);
        this.tri(b, ax + nx, ay + ny, bx - nx, by - ny, ax - nx, ay - ny, z, c);
    }

    /**
     * A game-space line drawn `width` CSS pixels wide. `arrow` adds a small chevron at the middle of the
     * on-screen part, pointing from a to b. `dash` (CSS px) draws it dashed.
     */
    public line(a: { x: number; y: number; z: number }, bp: { x: number; y: number; z: number }, color: OverlayRgba, width: number, options: { arrow?: boolean | 'curve'; onTop?: boolean; dash?: number } = {}): void {
        const s = this.frame?.worldScale ?? 1;
        this.lineScene(a.x * s, a.y * s, a.z * s, bp.x * s, bp.y * s, bp.z * s, color, width, options);
    }

    /** `line` for points already in scene units. */
    public lineScene(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: OverlayRgba, width: number, options: { arrow?: boolean | 'curve'; onTop?: boolean; dash?: number } = {}): void {
        const frame = this.frame;
        if (frame === null)
            return;
        const A = this.clipPoint(this.clipA, x0, y0, z0);
        const B = this.clipPoint(this.clipB, x1, y1, z1);
        // Near-plane clipping in homogeneous space.
        if (A[3] <= NEAR_W && B[3] <= NEAR_W)
            return;
        if (A[3] <= NEAR_W)
            vec4.lerp(A, A, B, (NEAR_W - A[3]) / (B[3] - A[3]));
        else if (B[3] <= NEAR_W)
            vec4.lerp(B, B, A, (NEAR_W - B[3]) / (A[3] - B[3]));
        let ax = (A[0] / A[3] * 0.5 + 0.5) * frame.width, ay = (0.5 - A[1] / A[3] * 0.5) * frame.height, az = A[2] / A[3];
        let bx = (B[0] / B[3] * 0.5 + 0.5) * frame.width, by = (0.5 - B[1] / B[3] * 0.5) * frame.height, bz = B[2] / B[3];
        if (!Number.isFinite(ax + ay + az + bx + by + bz))
            return;
        // Clip to the screen (plus a margin) so a segment that passes close to the camera, which
        // can project millions of pixels long, costs no more than one that spans the view.
        const clip = clipSegmentToRect(ax, ay, bx, by, -CULL_MARGIN, -CULL_MARGIN, frame.width + CULL_MARGIN, frame.height + CULL_MARGIN);
        if (clip === null)
            return;
        const [t0, t1] = clip;
        if (t0 > 0 || t1 < 1) {
            const dx = bx - ax, dy = by - ay, dz = bz - az;
            bx = ax + dx * t1; by = ay + dy * t1; bz = az + dz * t1;
            ax = ax + dx * t0; ay = ay + dy * t0; az = az + dz * t0;
        }
        const b = this.batch(options.onTop === true);
        const w = this.px(width);
        this.stats.lines++;
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 0.5)
            return;
        if (options.dash !== undefined && options.dash > 0) {
            const on = this.px(options.dash), period = on * 1.8;
            for (let t0 = 0; t0 < len; t0 += period) {
                const t1 = Math.min(len, t0 + on);
                const f0 = t0 / len, f1 = t1 / len;
                this.segment(b, ax + (bx - ax) * f0, ay + (by - ay) * f0, az + (bz - az) * f0, ax + (bx - ax) * f1, ay + (by - ay) * f1, az + (bz - az) * f1, w, color);
            }
        } else {
            this.segment(b, ax, ay, az, bx, by, bz, w, color);
        }
        if (options.arrow && len > this.px(options.arrow === 'curve' ? 3 : 34)) {
            const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
            const angle = Math.atan2(by - ay, bx - ax);
            const size = this.px(Math.min(5.5, 2.5 + width * 1.6));
            this.polygon(b, mx, my, mz, ARROW_LEFT, size, angle, color);
            this.polygon(b, mx, my, mz, ARROW_RIGHT, size, angle, color);
        }
    }

    private segment(b: VertexBatch, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, c: OverlayRgba): void {
        let dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 1e-3)
            return;
        dx /= len; dy /= len;
        const nx = -dy * w * 0.5, ny = dx * w * 0.5;
        b.reserve(6);
        b.vertex(ax + nx, ay + ny, az, c);
        b.vertex(bx + nx, by + ny, bz, c);
        b.vertex(bx - nx, by - ny, bz, c);
        b.vertex(ax + nx, ay + ny, az, c);
        b.vertex(bx - nx, by - ny, bz, c);
        b.vertex(ax - nx, ay - ny, az, c);
    }

    private clipPoint(dst: vec4, x: number, y: number, z: number): vec4 {
        const frame = this.frame!;
        // Pull towards the eye like `project`, so lines on the road do not dim themselves.
        if (!frame.orthographic) {
            const dx = frame.eye[0] - x, dy = frame.eye[1] - y, dz = frame.eye[2] - z;
            const distance = Math.hypot(dx, dy, dz);
            if (distance > 1e-4) {
                const bias = Math.min(Math.max(distance * 0.02, 2), 60) / distance;
                x += dx * bias; y += dy * bias; z += dz * bias;
            }
        }
        vec4.set(dst, x, y, z, 1);
        return vec4.transformMat4(dst, dst, frame.clipFromWorld);
    }

    /** Screen angle (radians) of a world direction leaving `p`, or null when it points at the eye. */
    public screenAngle(p: { x: number; y: number; z: number }, direction: { x: number; y: number; z: number }, length = 300): number | null {
        const a = this.project(this.projB, p, false);
        const b = this.project(this.projC, { x: p.x + direction.x * length, y: p.y + direction.y * length, z: p.z + direction.z * length }, false);
        if (a === null || b === null)
            return null;
        const dx = b.x - a.x, dy = b.y - a.y;
        if (Math.hypot(dx, dy) < this.px(1.5))
            return null;
        return Math.atan2(dy, dx);
    }

    public projectScratch(p: { x: number; y: number; z: number }): ProjectedPoint | null {
        return this.project(this.projA, p);
    }

    public flush(debugDraw: DebugDraw): void {
        const base = DebugDrawFlags.ScreenSpace | DebugDrawFlags.ScreenSpaceDepth;
        if (this.tinted.count > 0)
            debugDraw.drawTrianglesPC(this.tinted.data, this.tinted.count, { flags: base | DebugDrawFlags.DepthTint });
        if (this.onTop.count > 0)
            debugDraw.drawTrianglesPC(this.onTop.data, this.onTop.count, { flags: base | DebugDrawFlags.NoDepthTest });
        this.stats.vertices = this.tinted.count + this.onTop.count;
    }
}

/** Liang-Barsky: the [t0, t1] part of a->b inside the rectangle, or null when none of it is. */
function clipSegmentToRect(ax: number, ay: number, bx: number, by: number, minX: number, minY: number, maxX: number, maxY: number): [number, number] | null {
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [ax - minX, maxX - ax, ay - minY, maxY - ay];
    for (let i = 0; i < 4; i++) {
        if (p[i] === 0) {
            if (q[i] < 0)
                return null;
            continue;
        }
        const r = q[i] / p[i];
        if (p[i] < 0) {
            if (r > t1)
                return null;
            if (r > t0)
                t0 = r;
        } else {
            if (r < t0)
                return null;
            if (r < t1)
                t1 = r;
        }
    }
    return [t0, t1];
}
