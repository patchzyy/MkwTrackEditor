import { mat4, vec3, type ReadonlyMat4 } from 'gl-matrix';
import ArrayBufferSlice from '../ArrayBufferSlice.js';
import { BTIData } from '../Common/JSYSTEM/JUTTexture.js';
import type { GfxDevice } from '../gfx/platform/GfxPlatform.js';
import { GfxRendererLayer, makeSortKey, type GfxRenderInstManager } from '../gfx/render/GfxRenderInstManager.js';
import { TDDraw } from '../gx/DDraw.js';
import * as GX from '../gx/gx_enum.js';
import { calcTextureSize } from '../gx/gx_texture.js';
import { GXMaterialBuilder } from '../gx/GXMaterialBuilder.js';
import { ColorKind, DrawParams, GXMaterialHelperGfx, MaterialParams } from '../gx/gx_render.js';
import { effectEnabled, flamePolePose, objectEffect, readEffectProject, readEffectTextures } from '../../../../src/lib/routeMotion/objectEffects.js';
import { ObjectParticles, particlePosition, type CourseParticle } from '../../../../src/lib/routeMotion/objectParticles.js';

type Emitter = import('../../../../src/lib/routeMotion/objectEffects.js').CourseEmitter;

function particleMaterial(e: Emitter) {
    const b = new GXMaterialBuilder('Course particles');
    const { stages, textures, flags, blend, alphaTest, zCompare, indirect } = e.draw;
    b.setUsePnMtxIdx(false);
    b.setChanCtrl(GX.ColorChannelID.COLOR0A0, false, GX.ColorSrc.REG, GX.ColorSrc.VTX, 0, GX.DiffuseFunction.NONE, GX.AttenuationFunction.NONE);
    textures.forEach((_, i) => b.setTexCoordGen(i, GX.TexGenType.MTX2x4, GX.TexGenSrc.TEX0 + i, GX.TexGenMatrix.IDENTITY));
    if (indirect >= 0)
        b.setIndTexOrder(0, indirect, indirect);
    stages.forEach((stage, i) => {
        const tex = stage.texture < 0 ? GX.TexMapID.TEXMAP_NULL : stage.texture;
        b.setTevOrder(i, tex, tex, GX.RasColorChannelID.COLOR0A0);
        b.setTevColorIn(i, ...stage.color);
        b.setTevAlphaIn(i, ...stage.alpha);
        b.setTevColorOp(i, ...stage.colorOp);
        b.setTevAlphaOp(i, ...stage.alphaOp);
        b.setTevKColorSel(i, stage.konst);
        b.setTevKAlphaSel(i, stage.konstAlpha);
        if (stage.indirect && indirect >= 0)
            b.setTevIndirect(i, 0, GX.IndTexFormat._8, GX.IndTexBiasSel.STU, GX.IndTexMtxID._0, 0, 0, false, false, 0);
    });
    b.setZMode(!!(flags & 1), zCompare, !!(flags & 2));
    b.setAlphaCompare(alphaTest[0], alphaTest[1] / 255, alphaTest[2], alphaTest[3], alphaTest[4] / 255);
    b.setBlendMode(blend[0], blend[1], blend[2], blend[3]);
    const animated = [...e.curves.keys()].some(target => target < 16);
    return { material: new GXMaterialHelperGfx(b.finish()), animated };
}

function particleChannel(e: Emitter, age: number, source: number, component: number): number {
    if (!source) return 0;
    const channel = (i: number) => e.curves.get(i + component)?.(age) ?? e.draw.colors[i + component];
    if (source < 5) return channel((source - 1) * 4);
    const start = source === 5 ? 0 : 8;
    return (channel(start) * channel(start + 4) + 128) >> 8;
}

function particleColors(params: MaterialParams, e: Emitter, age: number) {
    for (let i = 1; i < 8; i++) {
        const source = e.draw.sources[i];
        const c = params.u_Color[i < 4 ? ColorKind.C0 + i - 1 : ColorKind.K0 + i - 4];
        c.r = particleChannel(e, age, source.rgb, 0) / 255;
        c.g = particleChannel(e, age, source.rgb, 1) / 255;
        c.b = particleChannel(e, age, source.rgb, 2) / 255;
        c.a = particleChannel(e, age, source.alpha, 3) / 255;
    }
    const m = params.u_IndTexMtx[0], a = e.draw.indMatrix;
    m[0] = a[0]; m[4] = a[1]; m[8] = a[2];
    m[1] = a[3]; m[5] = a[4]; m[9] = a[5];
}

interface Project {
    emitters: ReturnType<typeof readEffectProject>;
    textures: ReturnType<typeof readEffectTextures>;
    uploaded: Map<string, BTIData>;
}

interface Binding {
    project: Project;
    name: string;
    root: string;
    ambient: boolean;
    ordinal: number;
    settings: number[];
    systems: Map<string, ObjectParticles>;
}

interface Batch {
    textures: BTIData[];
    material: GXMaterialHelperGfx;
    ambient: boolean;
    particles: CourseParticle[];
}

export class ObjectEffects {
    private readonly projects = new Map<string, Project | null>();
    private readonly bindings = new Map<number, Binding>();
    private readonly batches = new Map<string, Batch>();
    private readonly materials = new Map<Emitter, ReturnType<typeof particleMaterial> & { id: number }>();
    private readonly draw = new TDDraw('Course particles');
    private readonly drawParams = new DrawParams();
    private readonly materialParams = new MaterialParams();
    private readonly position = vec3.create();
    private readonly corner = vec3.create();
    private readonly cameraOffset = vec3.create();
    private readonly poleMatrix = mat4.create();
    private poleCount = 0;
    private frame = 0;
    private racing = false;
    private origin: number | null = null;
    private count = 0;
    private burstId = 0;

    constructor() {
        this.draw.setVtxDesc(GX.Attr.POS, true);
        this.draw.setVtxDesc(GX.Attr.CLR0, true);
        this.draw.setVtxDesc(GX.Attr.TEX0, true);
        this.draw.setVtxDesc(GX.Attr.TEX1, true);
        this.draw.setVtxDesc(GX.Attr.TEX2, true);
    }

    public register(index: number, name: string, settings: number[], find: (path: string) => ArrayBufferSlice | null): boolean {
        const spec = objectEffect(name, settings[0], settings[1]);
        if (!spec)
            return false;
        const usesBombEffect = name === 'HeyhoBallGBA' || spec.root === 'rk_K_bomb_car';
        if (!this.projects.has(spec.path)) {
            // Landing spray and fuses are course effects. Explosions come from Race/Common.
            const paths = usesBombEffect ? ['./Effect/RKRace', spec.path] : [spec.path];
            const project: Project = { emitters: new Map(), textures: new Map(), uploaded: new Map() };
            for (const path of paths) {
                const breff = find(path + '.breff'), breft = find(path + '.breft');
                if (!breff || !breft) continue;
                try {
                    const emitters = readEffectProject(breff.createDataView());
                    const textures = readEffectTextures(breft.createDataView());
                    for (const [key, emitter] of emitters) project.emitters.set(key, emitter);
                    for (const [key, texture] of textures) project.textures.set(key, texture);
                } catch (error) {
                    console.warn('Invalid course effect', path, error);
                }
            }
            this.projects.set(spec.path, project.emitters.size ? project : null);
        }
        const project = this.projects.get(spec.path);
        if (!project || (!project.emitters.has(spec.root) && !(usesBombEffect && project.emitters.has('rk_bombHei'))))
            return false;
        const ordinal = name === 'FlamePole' ? this.poleCount++ : 0;
        this.bindings.set(index, { project, name, root: spec.root, ambient: spec.ambient, ordinal, settings, systems: new Map() });
        return spec.placed;
    }

    public reset(index: number) {
        this.bindings.get(index)?.systems.clear();
    }

    public breakBox(index: number, frame: number, pose: ReadonlyMat4): void {
        const binding = this.bindings.get(index);
        if (!binding)
            return;
        const system = new ObjectParticles(binding.project.emitters, binding.root, index * 257 + frame + 1);
        system.sample(frame, pose, false);
        binding.systems.set('0/burst/' + this.burstId++, system);
    }

    public begin(time: number, raceFrame: number | null, camera: ReadonlyMat4) {
        this.count = 0;
        if (this.racing !== (raceFrame !== null)) {
            this.racing = raceFrame !== null;
            this.origin = null;
            for (const binding of this.bindings.values())
                binding.systems.clear();
        }
        if (this.origin === null || time < this.origin)
            this.origin = time;
        this.frame = Math.max(0, Math.floor(raceFrame ?? (time - this.origin)));
        mat4.getTranslation(this.cameraOffset, camera);
        for (const batch of this.batches.values())
            batch.particles.length = 0;
    }

    public has(index: number) {
        return this.bindings.has(index);
    }

    public getDrawCounts(): Record<string, number> {
        const counts: Record<string, number> = {};
        for (const [key, batch] of this.batches) {
            if (!batch.particles.length) continue;
            const name = key.split('/')[0];
            counts[name] = (counts[name] ?? 0) + batch.particles.length;
        }
        return counts;
    }

    public update(manager: GfxRenderInstManager, index: number, pose: ReadonlyMat4 | null, part: number, state?: string) {
        const binding = this.bindings.get(index)!;
        const { name, project, settings, ambient } = binding;
        if (pose && name.startsWith('FlamePole') && part === 0) {
            const pole = flamePolePose(name, this.frame, settings, binding.ordinal);
            if (name === 'FlamePole')
                this.update(manager, index, pole ? pose : null, 1, 'rk_flamePoleFoot');
            if (pole) {
                mat4.translate(this.poleMatrix, pose, [0, pole.y, 0]);
                pose = mat4.scale(this.poleMatrix, this.poleMatrix, [pole.scale, pole.scale, pole.scale]);
            } else {
                pose = null;
            }
        }
        const burst = binding.root === 'rk_itemBox' || binding.root === 'rk_woodbox';
        const enabled = !burst && state !== 'off' && effectEnabled(name, this.frame, settings, this.racing);
        const finalSmoke = name === 'volsmk' && this.frame >= (settings[1] + settings[2]) * 60;
        const root = finalSmoke ? 'rk_volsmk1T' : state?.startsWith('rk_') ? state : binding.root;
        const id = part + '/' + root;
        if (pose && enabled && !binding.systems.has(id))
            binding.systems.set(id, new ObjectParticles(project.emitters, root, index * 257 + part + 1));
        for (const [key, system] of binding.systems) {
            if (!key.startsWith(part + '/'))
                continue;
            system.sample(this.frame, enabled && key === id ? pose : null, ambient || name === 'taimatsu' || name.startsWith('truckChimSmk'));
            if (burst && !system.particles.length)
                binding.systems.delete(key);
            for (const particle of system.particles) {
                if (this.count >= 16383)
                    return;
                const e = particle.emitter, age = this.frame - particle.birth;
                let texture = e.texture;
                for (const key of e.textureKeys) {
                    if (age < key.frame)
                        break;
                    texture = key.name;
                }
                if (!e.draw.stages.length) continue;
                let shader = this.materials.get(e);
                if (!shader) {
                    shader = { ...particleMaterial(e), id: this.materials.size };
                    this.materials.set(e, shader);
                }
                const batchKey = name + '/' + shader.id + '/' + texture + '/' + (shader.animated ? age : 0);
                let batch = this.batches.get(batchKey);
                if (!batch) {
                    const textures: BTIData[] = [];
                    for (const layer of e.draw.textures) {
                        const key = layer.index ? layer.name : texture;
                        const image = project.textures.get(key);
                        if (!image || !(image.format <= GX.TexFormat.RGBA8 || image.format === GX.TexFormat.CMPR || image.palette))
                            break;
                        if (image.data.length < calcTextureSize(image.format, image.width, image.height))
                            break;
                        const textureKey = key + '/' + layer.wrapS + '/' + layer.wrapT;
                        let uploaded = project.uploaded.get(textureKey);
                        if (!uploaded) {
                            const cache = manager.gfxRenderCache;
                            uploaded = new BTIData(cache.device, cache, {
                                name: key, ...image, data: ArrayBufferSlice.fromView(image.data),
                                wrapS: Math.min(layer.wrapS, 2), wrapT: Math.min(layer.wrapT, 2),
                                minFilter: GX.TexFilter.LINEAR, magFilter: GX.TexFilter.LINEAR,
                                minLOD: 0, maxLOD: 0, mipCount: 1, lodBias: 0, maxAnisotropy: GX.Anisotropy._1,
                                paletteFormat: image.paletteFormat, paletteData: image.palette ? ArrayBufferSlice.fromView(image.palette) : null,
                            });
                            project.uploaded.set(textureKey, uploaded);
                        }
                        textures.push(uploaded);
                    }
                    if (textures.length !== e.draw.textures.length) continue;
                    batch = { textures, material: shader.material, ambient, particles: [] };
                    this.batches.set(batchKey, batch);
                }
                batch.particles.push(particle);
                this.count++;
            }
        }
    }

    public submit(manager: GfxRenderInstManager, view: ReadonlyMat4) {
        if (!this.count)
            return;
        const draw = this.draw;
        draw.beginDraw(manager.gfxRenderCache);
        draw.allocPrimitives(GX.Command.DRAW_QUADS, this.count * 4);
        for (const batch of this.batches.values()) {
            if (!batch.particles.length)
                continue;
            draw.begin(GX.Command.DRAW_QUADS);
            for (const particle of batch.particles) {
                const e = particle.emitter, age = this.frame - particle.birth;
                const p = particlePosition(this.position, particle, age);
                if (batch.ambient)
                    vec3.add(p, p, this.cameraOffset);
                if (!particle.plane)
                    vec3.transformMat4(p, p, view);
                const c = e.curves;
                const w = particle.width * (c.get(16)?.(age) ?? e.width) * (c.get(24)?.(age) ?? e.scaleX) * 0.5;
                const h = particle.height * (c.get(20)?.(age) ?? e.height) * (c.get(28)?.(age) ?? e.scaleY) * 0.5;
                const roll = c.get(40)?.(age) ?? particle.angle;
                const cs = Math.cos(roll), sn = Math.sin(roll);
                const { rgb, alpha } = e.draw.sources[0];
                const r = particleChannel(e, age, rgb, 0), g = particleChannel(e, age, rgb, 1);
                const b = particleChannel(e, age, rgb, 2), a = particleChannel(e, age, alpha, 3);
                const uv = (index: number) => c.get(44 + index * 4)?.(age) ?? e.draw.uv[index];
                for (let i = 0; i < 4; i++) {
                    const u = i === 1 || i === 2 ? 1 : 0, v = i >= 2 ? 1 : 0;
                    const x = (2 * u - 1) * w, y = (1 - 2 * v + e.pivot) * h;
                    const dx = x * cs - y * sn, dy = x * sn + y * cs;
                    if (particle.plane) {
                        vec3.scaleAndAdd(this.corner, p, particle.plane[0], dx);
                        vec3.scaleAndAdd(this.corner, this.corner, particle.plane[1], dy);
                        draw.position3vec3(vec3.transformMat4(this.corner, this.corner, view));
                    } else {
                        draw.position3f32(p[0] + dx, p[1] + dy, p[2]);
                    }
                    draw.color4rgba8(GX.Attr.CLR0, r, g, b, a);
                    for (let layer = 0; layer < e.draw.textures.length; layer++) {
                        const slot = e.draw.textures[layer].index;
                        const angle = uv(6 + slot), cos = Math.cos(angle), sin = Math.sin(angle);
                        const s = (u - 0.5) * uv(slot * 2), t = (v - 0.5) * uv(slot * 2 + 1);
                        draw.texCoord2f32(GX.Attr.TEX0 + layer,
                            s * cos - t * sin + 0.5 + uv(9 + slot * 2),
                            s * sin + t * cos + 0.5 + uv(10 + slot * 2));
                    }
                }
            }
            draw.end();
            const inst = draw.makeRenderInst(manager);
            inst.sortKey = makeSortKey(GfxRendererLayer.TRANSLUCENT + 1);
            const first = batch.particles[0];
            particleColors(this.materialParams, first.emitter, this.frame - first.birth);
            batch.textures.forEach((tex, i) => tex.fillTextureMapping(this.materialParams.m_TextureMapping[i]));
            batch.material.setOnRenderInst(manager.gfxRenderCache, inst);
            batch.material.allocateMaterialParamsDataOnInst(inst, this.materialParams);
            batch.material.allocateDrawParamsDataOnInst(inst, this.drawParams);
            inst.setSamplerBindingsFromTextureMappings(this.materialParams.m_TextureMapping);
            manager.submitRenderInst(inst);
        }
        draw.endDraw(manager);
    }

    public clear(device: GfxDevice) {
        for (const project of this.projects.values()) {
            if (project)
                for (const texture of project.uploaded.values())
                    texture.destroy(device);
        }
        this.projects.clear();
        this.materials.clear();
        this.bindings.clear();
        this.batches.clear();
        this.origin = null;
        this.poleCount = 0;
    }

    public destroy(device: GfxDevice) {
        this.clear(device);
        this.draw.destroy(device);
    }
}
