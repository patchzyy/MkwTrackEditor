import type AnimationController from '../AnimationController.js';
import * as BRRES from '../rres/brres.js';
import type { MDL0ModelInstance } from '../rres/render.js';

type Kind = 'shp0' | 'scn0';

function playableLights(clip: BRRES.SCN0): boolean {
    const valid = (index: number) => Number.isInteger(index) && index >= 0 && index < 128;
    return clip.lights.every(light => valid(light.refNumber)) && clip.ambLights.every(light => valid(light.refNumber))
        && clip.lightSets.every(set => valid(set.refNumber) && set.lightIds.length <= 8
            && set.lightIds.every(i => i === -1 || !!clip.lights[i])
            && (set.ambLightId === -1 || !!clip.ambLights[set.ambLightId]))
        && clip.lightSets.some(set => set.ambLightId >= 0 || set.lightIds.some(i => i >= 0));
}

// one morph controller per model and one lighting rig per archive
export class ArchivePlayback {
    private readonly shapes: BRRES.SHP0[];
    private readonly scenes: BRRES.SCN0[];
    private readonly active = new Set<BRRES.SHP0>();
    private lights: { animator: BRRES.SCN0Animator, setting: BRRES.LightSetting } | null = null;

    constructor(private controller: AnimationController, private rres: BRRES.RRES, previous?: ArchivePlayback) {
        this.shapes = (rres.shp0 ?? []).filter(clip => rres.mdl0.some(model => model.shapes.some(shape => shape.morphs?.has(clip))));
        this.scenes = (rres.scn0 ?? []).filter(playableLights);
        if (previous) {
            for (const clip of this.shapes)
                if (previous.enabled('shp0', clip.name))
                    this.set('shp0', clip.name, true);
            const scene = this.scenes.find(clip => previous.enabled('scn0', clip.name));
            if (scene)
                this.set('scn0', scene.name, true);
        } else {
            for (const clip of this.shapes)
                if (!this.shapes.some(other => this.active.has(other) && this.overlap(other, clip)))
                    this.active.add(clip);
            if (this.scenes.length)
                this.set('scn0', this.scenes[0].name, true);
        }
    }

    private overlap(a: BRRES.SHP0, b: BRRES.SHP0): boolean {
        return this.rres.mdl0.some(model => model.shapes.some(shape => shape.morphs?.has(a))
            && model.shapes.some(shape => shape.morphs?.has(b)));
    }

    private enabled(kind: Kind, name: string): boolean {
        return kind === 'scn0' ? this.lights?.animator.scn0.name === name : this.shapes.some(clip => clip.name === name && this.active.has(clip));
    }

    public list() {
        const entries = (kind: Kind, all: (BRRES.SCN0 | BRRES.SHP0)[], supported: (BRRES.SCN0 | BRRES.SHP0)[]) =>
            all.map(clip => ({
                kind, name: clip.name, duration: clip.duration, loopMode: clip.loopMode,
                supported: supported.includes(clip), enabled: this.enabled(kind, clip.name),
            }));
        return [...entries('shp0', this.rres.shp0 ?? [], this.shapes), ...entries('scn0', this.rres.scn0 ?? [], this.scenes)];
    }

    public set(kind: Kind, name: string, enabled: boolean): boolean {
        if (kind === 'shp0') {
            const clip = this.shapes.find(item => item.name === name);
            if (!clip)
                return false;
            if (enabled) {
                for (const other of this.active)
                    if (this.overlap(other, clip))
                        this.active.delete(other);
                this.active.add(clip);
            } else {
                this.active.delete(clip);
            }
        } else {
            const clip = this.scenes.find(item => item.name === name);
            if (!clip)
                return false;
            if (enabled)
                this.lights = { animator: new BRRES.SCN0Animator(this.controller, clip), setting: new BRRES.LightSetting() };
            else if (this.lights?.animator.scn0 === clip)
                this.lights = null;
        }
        return true;
    }

    public bindShapes(instance: Pick<MDL0ModelInstance, 'bindSHP0'>): void {
        for (const clip of this.active)
            instance.bindSHP0(this.controller, clip);
    }

    public updateLights(): BRRES.LightSetting | null {
        if (!this.lights)
            return null;
        this.lights.animator.calcLightSetting(this.lights.setting);
        return this.lights.setting;
    }
}
