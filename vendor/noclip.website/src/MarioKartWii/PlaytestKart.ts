// Editor extension: the animated player kart drawn during a playtest.
//
// One retail `Race/Kart/<vehicle>-<character>.szs` archive (driver_model.brres + kart_model.brres)
// rendered from a `PlaytestKartPose` that `src/lib/playtest/kartAnimation.ts` computes from the
// physics state every simulated frame: world matrices for the body, driver seat, each tire and
// each moving part, the driver CHR0 clip/frame (blended across clip changes), the kart body CHR0,
// the blink PAT0 and the drift/boost effects. This file only applies that pose; it owns no logic
// about when a clip plays.
//
// The kart has its own texture holder: retail kart archives reuse texture names across characters
// and vehicles, and the scene's shared holder keeps the first texture of a name it sees.

import { mat4, quat, vec3, type ReadonlyMat4 } from 'gl-matrix';
import * as BRRES from '../rres/brres.js';
import * as U8 from '../rres/u8.js';
import * as Yaz0 from '../Common/Compression/Yaz0.js';
import ArrayBufferSlice from '../ArrayBufferSlice.js';
import AnimationController from '../AnimationController.js';
import { MDL0Model, MDL0ModelInstance, RRESTextureHolder, type NodesAnimator } from '../rres/render.js';
import { GfxDevice } from '../gfx/platform/GfxPlatform.js';
import { GfxRenderCache } from '../gfx/render/GfxRenderCache.js';
import { GfxRendererLayer, GfxRenderInstManager } from '../gfx/render/GfxRenderInstManager.js';
import { GXMaterialHacks } from '../gx/gx_material.js';
import { DebugDraw } from '../gfx/helpers/DebugDraw.js';
import { createStudioLightSetting } from './StudioScene.js';
import { PlaytestEffects } from './PlaytestEffects.js';
import * as Viewer from '../viewer.js';
import type { PlaytestKartPose } from '../../../../src/lib/playtest/kartAnimation.js';

const KART_TIRE_NAMES = ['tire_fl', 'tire_fr', 'tire_rl', 'tire_rr'];
const BIKE_TIRE_NAMES = ['tire_f', 'tire_r'];
const SKIPPED_KART_MODELS = new Set(['body', 'shadow', ...KART_TIRE_NAMES, ...BIKE_TIRE_NAMES]);

const blendScratchA = mat4.create();
const blendScratchB = mat4.create();
const quatA = quat.create();
const quatB = quat.create();
const vecA = vec3.create();
const vecB = vec3.create();
const scaleA = vec3.create();
const scaleB = vec3.create();

/** Linear scale/translation and normalized-quaternion rotation between two rigid joint matrices. */
function blendJointMatrix(dst: mat4, from: ReadonlyMat4, to: ReadonlyMat4, t: number): void {
    mat4.getScaling(scaleA, from);
    mat4.getScaling(scaleB, to);
    if (scaleA[0] < 1e-6 || scaleA[1] < 1e-6 || scaleA[2] < 1e-6 || scaleB[0] < 1e-6 || scaleB[1] < 1e-6 || scaleB[2] < 1e-6) {
        for (let i = 0; i < 16; i++)
            dst[i] = from[i] + (to[i] - from[i]) * t;
        return;
    }
    mat4.getRotation(quatA, from);
    mat4.getRotation(quatB, to);
    quat.normalize(quatA, quatA);
    quat.normalize(quatB, quatB);
    if (quat.dot(quatA, quatB) < 0)
        quat.scale(quatB, quatB, -1);
    quat.lerp(quatA, quatA, quatB, t);
    quat.normalize(quatA, quatA);
    vec3.lerp(scaleA, scaleA, scaleB, t);
    vec3.lerp(vecA, mat4.getTranslation(vecA, from), mat4.getTranslation(vecB, to), t);
    mat4.fromRotationTranslationScale(dst, quatA, vecA, scaleA);
}

interface ClipSampler {
    controller: AnimationController;
    animator: BRRES.CHR0NodesAnimator;
}

/** Samples a clip at an explicit frame and crossfades from a frozen previous clip. */
class DriverBlendAnimator implements NodesAnimator {
    public current: ClipSampler | null = null;
    public currentFrame = 0;
    public from: ClipSampler | null = null;
    public fromFrame = 0;
    public weight = 1;

    constructor(private nodes: BRRES.MDL0_NodeEntry[]) {
    }

    private sample(dst: mat4, sampler: ClipSampler | null, frame: number, nodeId: number): void {
        if (sampler !== null) {
            sampler.controller.setTimeInFrames(frame);
            if (sampler.animator.calcModelMtx(dst, nodeId))
                return;
        }
        mat4.copy(dst, this.nodes[nodeId].modelMatrix);
    }

    public calcModelMtx(dst: mat4, nodeId: number): boolean {
        if (this.current === null)
            return false;
        this.sample(blendScratchA, this.current, this.currentFrame, nodeId);
        if (this.from !== null && this.weight < 1) {
            this.sample(blendScratchB, this.from, this.fromFrame, nodeId);
            blendJointMatrix(dst, blendScratchB, blendScratchA, this.weight);
        } else {
            mat4.copy(dst, blendScratchA);
        }
        return true;
    }
}

/** A kart MDL0 drawn once per matrix the pose gives it. */
class PartModel {
    public instances: MDL0ModelInstance[] = [];

    constructor(private textureHolder: RRESTextureHolder, public model: MDL0Model, public name: string) {
    }

    public instance(i: number): MDL0ModelInstance {
        while (this.instances.length <= i) {
            const instance = new MDL0ModelInstance(this.textureHolder, this.model, this.name);
            instance.setSortKeyLayer(GfxRendererLayer.OPAQUE + 1);
            this.instances.push(instance);
        }
        return this.instances[i];
    }
}

export interface PlaytestKartRendererContext {
    device: GfxDevice;
    cache: GfxRenderCache;
    materialHacks?: GXMaterialHacks;
}

export class PlaytestKartRenderer {
    public visible = false;
    public modelMatrix = mat4.create();

    private textureHolder = new RRESTextureHolder();
    private models: MDL0Model[] = [];
    private driverRRES: BRRES.RRES;
    private kartRRES: BRRES.RRES;
    private driver: MDL0ModelInstance;
    private driverAnimator: DriverBlendAnimator;
    private clipSamplers = new Map<string, ClipSampler>();
    private body: MDL0ModelInstance | null = null;
    private bodyController = new AnimationController(60);
    private boundBodyClip: string | null = null;
    private handleController = new AnimationController(60);
    private handleDrive: BRRES.CHR0 | null = null;
    private tires = new Map<string, PartModel>();
    private parts: PartModel[] = [];
    private faceController = new AnimationController(60);
    private boundFace: string | null = null;
    private pose: PlaytestKartPose | null = null;
    private bike: boolean;

    private effects = new PlaytestEffects();

    constructor(context: PlaytestKartRendererContext, archive: ArrayBufferSlice) {
        const data = readString4(archive) === 'Yaz0' ? Yaz0.decompress(archive) : archive;
        const arc = U8.parse(data);
        const driverFile = findArchiveFile(arc, 'driver_model.brres');
        const kartFile = findArchiveFile(arc, 'kart_model.brres');
        if (driverFile === null || kartFile === null)
            throw new Error('Kart archive has no driver_model.brres / kart_model.brres');

        this.driverRRES = BRRES.parse(driverFile);
        this.kartRRES = BRRES.parse(kartFile);
        this.textureHolder.addRRESTextures(context.device, this.driverRRES);
        this.textureHolder.addRRESTextures(context.device, this.kartRRES);

        const makeModel = (mdl0: BRRES.MDL0) => {
            const model = new MDL0Model(context.device, context.cache, mdl0, context.materialHacks);
            this.models.push(model);
            return model;
        };

        const driverMdl0 = this.driverRRES.mdl0.find((mdl0) => mdl0.name === 'model') ?? this.driverRRES.mdl0[0];
        if (driverMdl0 === undefined)
            throw new Error('Kart archive has no driver model');
        this.driver = new MDL0ModelInstance(this.textureHolder, makeModel(driverMdl0), driverMdl0.name);
        this.driver.setSortKeyLayer(GfxRendererLayer.OPAQUE + 1);
        this.driverAnimator = new DriverBlendAnimator(driverMdl0.nodes);
        this.driver.setNodesAnimator(this.driverAnimator);
        for (const chr0 of this.driverRRES.chr0) {
            const controller = new AnimationController(60);
            const animator = BRRES.bindCHR0Animator(controller, chr0, driverMdl0.nodes);
            if (animator !== null)
                this.clipSamplers.set(chr0.name, { controller, animator });
        }

        this.bike = this.kartRRES.mdl0.some((mdl0) => mdl0.name === 'tire_f' || mdl0.name === 'swingarm');
        for (const mdl0 of this.kartRRES.mdl0) {
            if (mdl0.name === 'shadow')
                continue;
            const model = makeModel(mdl0);
            if (mdl0.name === 'body') {
                this.body = new MDL0ModelInstance(this.textureHolder, model, mdl0.name);
                this.body.setSortKeyLayer(GfxRendererLayer.OPAQUE + 1);
            } else if (KART_TIRE_NAMES.includes(mdl0.name) || BIKE_TIRE_NAMES.includes(mdl0.name)) {
                this.tires.set(mdl0.name, new PartModel(this.textureHolder, model, mdl0.name));
            } else if (!SKIPPED_KART_MODELS.has(mdl0.name)) {
                this.parts.push(new PartModel(this.textureHolder, model, mdl0.name));
            }
        }

        const handle = this.parts.find((part) => part.name === 'handle');
        const handleDrive = this.kartRRES.chr0.find((chr0) => chr0.name === 'handle_drive') ?? null;
        if (handle !== undefined && handleDrive !== null) {
            this.handleDrive = handleDrive;
            handle.instance(0).bindCHR0(this.handleController, handleDrive);
        }
    }

    /** Frame counts of the driver clips (and the `wink` PAT0), for the animation state machine. */
    public getClipDurations(): Record<string, number> {
        const durations: Record<string, number> = {};
        for (const chr0 of this.driverRRES.chr0)
            durations[chr0.name] = chr0.duration;
        const wink = this.driverRRES.pat0.find((pat0) => pat0.name === 'wink');
        if (wink !== undefined)
            durations.wink = wink.duration;
        return durations;
    }

    public setPose(pose: PlaytestKartPose): void {
        this.pose = pose;
    }

    public setVertexColorsEnabled(v: boolean): void {
        for (const instance of this.allInstances())
            instance.setVertexColorsEnabled(v);
    }

    public setTexturesEnabled(v: boolean): void {
        for (const instance of this.allInstances())
            instance.setTexturesEnabled(v);
    }

    private kartLightSource: BRRES.LightSetting | null = null;
    private kartLightSetting: BRRES.LightSetting | null = null;

    /**
     * Driver and kart materials light channel 0 from light set 0. The scene builds one light set per
     * enabled course light, so set 0 is the course's first light; a course without lights would
     * leave the kart a flat ambient silhouette, so it gets a neutral three-point rig instead.
     */
    public bindLightSetting(lightSetting: BRRES.LightSetting): void {
        if (lightSetting !== this.kartLightSource) {
            this.kartLightSource = lightSetting;
            this.kartLightSetting = deriveKartLightSetting(lightSetting);
        }
        for (const instance of this.allInstances())
            instance.bindLightSetting(this.kartLightSetting!);
    }

    /** Every model instance this kart draws (the scene's material/fog passes walk these). */
    public getModelInstances(): MDL0ModelInstance[] {
        return [...this.allInstances()];
    }

    private *allInstances(): Iterable<MDL0ModelInstance> {
        yield this.driver;
        if (this.body !== null)
            yield this.body;
        for (const tire of this.tires.values())
            yield* tire.instances;
        for (const part of this.parts)
            yield* part.instances;
    }

    private tireModel(slot: number): PartModel | null {
        if (this.bike)
            return this.tires.get(BIKE_TIRE_NAMES[slot] ?? 'tire_f') ?? null;
        const name = KART_TIRE_NAMES[slot] ?? 'tire_fl';
        const fallbackSide = (slot & 1) !== 0 ? 'tire_fr' : 'tire_fl';
        const otherSide = (slot & 1) !== 0 ? 'tire_fl' : 'tire_fr';
        return this.tires.get(name) ?? this.tires.get(fallbackSide) ?? this.tires.get(otherSide) ?? null;
    }

    private applyDriverPose(pose: PlaytestKartPose): void {
        const driverPose = pose.driver;
        const current = this.clipSamplers.get(driverPose.clip) ?? this.clipSamplers.get('drive') ?? this.clipSamplers.get('wait') ?? null;
        this.driverAnimator.current = current;
        this.driverAnimator.currentFrame = driverPose.frame;
        this.driverAnimator.from = driverPose.fromClip !== null ? (this.clipSamplers.get(driverPose.fromClip) ?? null) : null;
        this.driverAnimator.fromFrame = driverPose.fromFrame;
        this.driverAnimator.weight = driverPose.weight;

        // Face: a PAT0 named after the clip (1st, damage, tricks) wins; otherwise the blink.
        const clipFace = this.driverRRES.pat0.find((pat0) => pat0.name === driverPose.clip);
        let face: string | null = null;
        let faceFrame = 0;
        if (clipFace !== undefined) {
            face = clipFace.name;
            faceFrame = driverPose.frame;
        } else if (driverPose.blinkFrame >= 0) {
            face = 'wink';
            faceFrame = driverPose.blinkFrame;
        }
        if (face !== this.boundFace) {
            const pat0 = face !== null ? this.driverRRES.pat0.find((candidate) => candidate.name === face) ?? null : null;
            this.driver.bindPAT0(pat0 !== null ? this.faceController : null, pat0);
            this.boundFace = pat0 !== null ? face : null;
        }
        this.faceController.setTimeInFrames(faceFrame);
    }

    private applyBodyClip(pose: PlaytestKartPose): void {
        if (this.body === null)
            return;
        const chr0 = this.kartRRES.chr0.find((candidate) => candidate.name === pose.bodyClip)
            ?? this.kartRRES.chr0.find((candidate) => candidate.name === 'shake') ?? null;
        const name = chr0?.name ?? null;
        if (name !== this.boundBodyClip) {
            this.boundBodyClip = name;
            if (chr0 !== null)
                this.body.bindCHR0(this.bodyController, chr0);
        }
        this.bodyController.setTimeInFrames(pose.bodyClipFrame);
    }

    public prepareToRender(device: GfxDevice, renderInstManager: GfxRenderInstManager, viewerInput: Viewer.ViewerRenderInput): void {
        const pose = this.pose;
        if (!this.visible || pose === null || !pose.valid)
            return;

        // Courses without a light file never bind one; light the kart with the neutral rig.
        if (this.kartLightSetting === null)
            this.bindLightSetting(fallbackLightSource);

        // `modelMatrix` is the scene's game-units-to-scene transform (the 0.1 scale).
        const toScene = this.modelMatrix;
        const draw = (instance: MDL0ModelInstance, world: ReadonlyMat4) => {
            mat4.mul(instance.modelMatrix, toScene, world);
            instance.prepareToRender(device, renderInstManager, viewerInput);
        };

        if (this.body !== null) {
            this.applyBodyClip(pose);
            draw(this.body, pose.body);
        }

        for (let i = 0; i < pose.tireCount; i++) {
            const model = this.tireModel(pose.tireSlots[i]);
            if (model !== null)
                draw(model.instance(i), pose.tires[i]);
        }

        for (const part of this.parts) {
            if (part.name === 'handle') {
                if (this.handleDrive !== null) {
                    // The clip carries the steering itself, so the bars sit on the unsteered base.
                    this.handleController.setTimeInFrames(pose.handleFrame * (this.handleDrive.duration - 1) / 30);
                    draw(part.instance(0), pose.handleBase);
                } else {
                    draw(part.instance(0), pose.handle);
                }
                continue;
            }
            const matrices = pose.parts.get(part.name);
            if (matrices === undefined || matrices.length === 0) {
                draw(part.instance(0), pose.body);
                continue;
            }
            for (let i = 0; i < matrices.length; i++)
                draw(part.instance(i), matrices[i]);
        }

        this.applyDriverPose(pose);
        draw(this.driver, pose.seat);
    }

    /**
     * Drift sparks, smoke, boost flames, speed lines and road dust (`PlaytestEffects.ts`), drawn
     * with the scene's debug draw since the vendored renderer has no BREFF particle system.
     * `cameraWorld` is the camera's world matrix (scene space).
     */
    public drawEffects(debugDraw: DebugDraw, timeMs: number, cameraWorld: ReadonlyMat4): void {
        const pose = this.pose;
        if (!this.visible || pose === null || !pose.valid) {
            this.effects.clear();
            return;
        }
        const kartScale = Math.hypot(pose.body[4], pose.body[5], pose.body[6]);
        this.effects.draw(debugDraw, pose, kartScale, this.modelMatrix, cameraWorld);
    }

    public destroy(device: GfxDevice): void {
        for (const model of this.models)
            model.destroy(device);
        this.models.length = 0;
        this.textureHolder.destroy(device);
    }
}

/** Light source with nothing enabled, so {@link deriveKartLightSetting} falls back to the studio rig. */
const fallbackLightSource = new BRRES.LightSetting(1, 1);

function readString4(buffer: ArrayBufferSlice): string {
    if (buffer.byteLength < 4)
        return '';
    const bytes = buffer.createTypedArray(Uint8Array, 0, 4);
    return String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
}

function findArchiveFile(arc: U8.U8Archive, name: string): ArrayBufferSlice | null {
    for (const candidate of [`./${name}`, name, `/${name}`]) {
        const file = arc.findFile(candidate);
        if (file !== null)
            return file.buffer;
    }
    return null;
}

/** Light set 0 for every light set; a neutral rig when the course has no usable light. */
function deriveKartLightSetting(course: BRRES.LightSetting): BRRES.LightSetting {
    const firstLit = course.lightSet.find((set) => set.lightObjIndexes.some((index) => index >= 0 && course.lightObj[index]?.isEnabled()));
    if (firstLit === undefined)
        return createStudioLightSetting();
    const setting = new BRRES.LightSetting(course.lightObj.length, 128);
    setting.lightObj = course.lightObj;
    setting.ambLightObj = course.ambLightObj;
    for (const set of setting.lightSet) {
        for (let i = 0; i < set.lightObjIndexes.length; i++)
            set.lightObjIndexes[i] = firstLit.lightObjIndexes[i];
        set.ambLightObjIndex = firstLit.ambLightObjIndex;
    }
    return setting;
}
