import { describe, expect, it } from 'vitest';
import type { GxArchiveMaterials } from '../../lib/gxMaterial';
import { materialRefKey } from '../material/materialOutlinerModel';
import {
  activeStudioAnimations,
  animationKindLabel,
  buildStudioAnimationGroups,
  buildStudioMaterialGroups,
  buildStudioTextureList,
  findStudioMaterial,
  firstVisibleStudioMaterial,
  friendlyArchiveName,
  isHelperModelName,
  studioMaterialId,
  studioMaterialRefEquals,
  studioTimelineDuration,
  type StudioArchiveSummary,
} from './studioOutlinerModel';

function materials(archivePath: string): GxArchiveMaterials {
  return {
    archivePath,
    models: [
      {
        modelName: 'model',
        materials: [
          {
            archivePath,
            modelName: 'model',
            materialName: 'funky_all_tx',
            index: 0,
            translucent: false,
            textures: ['funky_all', 'lm_0'],
            stageCount: 3,
            sharedShaderWith: [],
            meshes: ['polygon0'],
          },
          {
            archivePath,
            modelName: 'model',
            materialName: 'eye_tx',
            index: 1,
            translucent: true,
            textures: ['eye'],
            stageCount: 1,
            sharedShaderWith: [],
            meshes: ['polygon1'],
          },
        ],
      },
    ],
    textures: [
      { name: 'funky_all', width: 256, height: 128, format: 14 as never, mipCount: 1, usedBy: ['funky_all_tx'] },
      { name: 'eye', width: 32, height: 32, format: 14 as never, mipCount: 1, usedBy: ['eye_tx'] },
    ],
  };
}

const driver: StudioArchiveSummary = {
  archivePath: 'Preview/fk_lb_driver_model.brres',
  label: 'fk_lb_driver_model',
  visible: true,
  models: [{ modelName: 'model', visible: true, materialCount: 2, shapeCount: 2, nodeCount: 40 }],
  materials: materials('Preview/fk_lb_driver_model.brres'),
  animations: [
    { kind: 'chr0', name: 'wait', duration: 90, enabled: true, supported: true },
    { kind: 'chr0', name: 'run', duration: 40, enabled: false, supported: true },
    { kind: 'scn0', name: 'lights', duration: 10, enabled: false, supported: false },
  ],
};

const kart: StudioArchiveSummary = {
  archivePath: 'Preview/fk_lb_kart_model.brres',
  label: 'fk_lb_kart_model',
  visible: true,
  models: [
    { modelName: 'body', visible: true, materialCount: 1, shapeCount: 1, nodeCount: 4 },
    { modelName: 'shadow', visible: false, materialCount: 1, shapeCount: 1, nodeCount: 1 },
  ],
  materials: {
    archivePath: 'Preview/fk_lb_kart_model.brres',
    models: [
      {
        modelName: 'body',
        materials: [
          { archivePath: 'Preview/fk_lb_kart_model.brres', modelName: 'body', materialName: 'kart_body', index: 0, translucent: false, textures: ['kart'], stageCount: 1, sharedShaderWith: [], meshes: ['p0'], animated: { uv: true, flipbook: false, color: false } },
        ],
      },
      {
        modelName: 'shadow',
        materials: [
          { archivePath: 'Preview/fk_lb_kart_model.brres', modelName: 'shadow', materialName: 'shadow_mat', index: 0, translucent: true, textures: ['shadow'], stageCount: 1, sharedShaderWith: [], meshes: ['p0'] },
        ],
      },
    ],
    textures: [
      { name: 'kart', width: 64, height: 64, format: 14 as never, mipCount: 1, usedBy: ['kart_body'] },
      { name: 'shadow', width: 16, height: 16, format: 14 as never, mipCount: 1, usedBy: ['shadow_mat'] },
    ],
  },
  animations: [{ kind: 'srt0', name: 'body', duration: 31, enabled: true, supported: true }],
};

describe('studio materials tab', () => {
  it('distinguishes shared lightmaps before filtering and keeps the original material references', () => {
    const listing = materials(driver.archivePath);
    listing.models[0].materials.forEach((material, index) => {
      material.materialName = `Material.00${index + 1}`;
      material.textures = ['lightmap'];
    });
    const archives = [{ ...driver, materials: listing }];
    const rows = (query = '') => buildStudioMaterialGroups(archives, query).groups[0].materials;
    expect(rows().map((row) => row.label)).toEqual(['Lightmap', 'Lightmap (2)']);
    expect(rows('Material.002')[0].label).toBe('Lightmap (2)');
    expect(rows('Lightmap (2)')[0].ref.materialName).toBe('Material.002');
  });

  it('groups materials under their model, two levels, with no folder in between', () => {
    const { groups } = buildStudioMaterialGroups([driver, kart]);
    expect(groups.map((group) => group.label)).toEqual(['Driver', 'Vehicle']);
    expect(groups[0].materials.map((material) => material.label)).toEqual(['Funky all', 'Eye']);
    expect(groups[0].materials.map((material) => material.ref.materialName)).toEqual(['funky_all_tx', 'eye_tx']);
    expect(groups.flatMap((group) => group.materials).some((material) => /Materials \(/.test(material.label))).toBe(false);
  });

  it('puts shadow and LOD helpers in the hidden parts, not in the main list', () => {
    const { groups, hidden } = buildStudioMaterialGroups([driver, kart]);
    expect(hidden.map((group) => group.modelName)).toEqual(['shadow']);
    expect(groups.some((group) => group.modelName === 'shadow')).toBe(false);
    expect(isHelperModelName('model_lod')).toBe(true);
    expect(isHelperModelName('Shadow')).toBe(true);
    expect(isHelperModelName('body')).toBe(false);
  });

  it('gives each material a swatch texture and the look worked out for it', () => {
    const funkyRef = driver.materials!.models[0].materials[0];
    const badges = { [materialRefKey(funkyRef)]: 'Glass' };
    const { groups } = buildStudioMaterialGroups([driver, kart], '', badges);
    const funky = groups[0].materials[0];
    expect(funky.swatchTexture).toBe('funky_all');
    expect(funky.badge).toBe('Glass');
    // Not worked out yet: no word rather than a guess.
    expect(groups[0].materials[1].badge).toBe('');
  });

  it('searches by material, texture or mesh, and a model name keeps all its materials', () => {
    expect(buildStudioMaterialGroups([driver, kart], 'lm_0').groups.flatMap((group) => group.materials.map((material) => material.label))).toEqual(['Funky all']);
    expect(buildStudioMaterialGroups([driver, kart], 'funky all').groups[0].materials[0].ref.materialName).toBe('funky_all_tx');
    expect(buildStudioMaterialGroups([driver, kart], 'polygon1').groups.flatMap((group) => group.materials.map((material) => material.label))).toEqual(['Eye']);
    expect(buildStudioMaterialGroups([driver, kart], 'driver').groups[0].materials).toHaveLength(2);
    expect(buildStudioMaterialGroups([driver, kart], 'nothing-matches').groups).toEqual([]);
  });

  it('picks the first material on a drawn model, and finds a track material by name', () => {
    expect(firstVisibleStudioMaterial([driver, kart])?.materialName).toBe('funky_all_tx');
    const hiddenDriver = { ...driver, models: [{ ...driver.models[0], visible: false }] };
    expect(firstVisibleStudioMaterial([hiddenDriver, kart])?.materialName).toBe('kart_body');
    expect(findStudioMaterial([driver, kart], { materialName: 'eye_tx' })).toEqual({ archivePath: driver.archivePath, modelName: 'model', materialName: 'eye_tx' });
    expect(findStudioMaterial([driver, kart], { modelName: 'other', materialName: 'kart_body' })?.modelName).toBe('body');
    expect(findStudioMaterial([driver], { materialName: 'missing' })).toBeNull();
    expect(firstVisibleStudioMaterial([])).toBeNull();
  });

  it('names files in words', () => {
    expect(friendlyArchiveName('fk_lb_driver_model')).toBe('Driver');
    expect(friendlyArchiveName('course_model')).toBe('Course');
    expect(friendlyArchiveName('kuribo')).toBe('kuribo');
  });
});

describe('studio textures tab', () => {
  it('shows searchable short names for generated textures without renumbering search results', () => {
    const listing = materials(driver.archivePath);
    listing.textures[0].name = 'AnyConv.com__tex1_256x256_m_a2bc86a259d8bbb5_14';
    listing.textures[1].name = 'AnyConv.com__tex1_256x256_m_020168990e325f96_14';
    const archives = [{ ...driver, materials: listing }];
    expect(buildStudioTextureList(archives).map((entry) => entry.label)).toEqual(['Texture 1', 'Texture 2']);
    expect(buildStudioTextureList(archives, '02016899')[0].label).toBe('Texture 2');
    expect(buildStudioTextureList(archives, 'texture 2')[0].texture.name).toBe(listing.textures[1].name);
  });

  it('lists every texture with the materials that use it', () => {
    const list = buildStudioTextureList([driver, kart]);
    expect(list.map((entry) => entry.texture.name)).toEqual(['funky_all', 'eye', 'kart', 'shadow']);
    expect(list[0].usedBy).toEqual([{ archivePath: driver.archivePath, modelName: 'model', materialName: 'funky_all_tx' }]);
    expect(buildStudioTextureList([driver, kart], 'eye_tx').map((entry) => entry.texture.name)).toEqual(['eye']);
  });
});

describe('studio animations tab', () => {
  it('splits skeletal clips from the other kinds, which are toggles', () => {
    const { clips, toggles } = buildStudioAnimationGroups([driver, kart]);
    expect(clips.map((clip) => clip.name)).toEqual(['wait', 'run']);
    expect(clips[0]).toMatchObject({ label: 'Wait', enabled: true, archiveLabel: 'Driver' });
    expect(toggles.map((entry) => entry.kind)).toEqual(['scn0', 'srt0']);
    expect(toggles[0].supported).toBe(false);
  });

  it('names an animation kind in words, never as a section code', () => {
    expect(animationKindLabel('chr0')).toBe('Skeletal');
    expect(animationKindLabel('srt0')).toBe('Texture motion');
    expect(animationKindLabel('vis0')).toBe('Visibility');
    expect(animationKindLabel('shp0')).toBe('Shape morph');
    expect(animationKindLabel('scn0')).toBe('Scene lighting');
  });

  it('reports what is playing and how long the timeline is', () => {
    expect(activeStudioAnimations([driver, kart]).map((entry) => entry.name)).toEqual(['wait', 'body']);
    expect(studioTimelineDuration([driver, kart])).toBe(90);
    expect(studioTimelineDuration([{ ...driver, animations: [] }])).toBe(0);
  });
});

describe('studio references', () => {
  it('compares material references by value', () => {
    const ref = { archivePath: 'a.brres', modelName: 'model', materialName: 'm' };
    expect(studioMaterialRefEquals(ref, { ...ref })).toBe(true);
    expect(studioMaterialRefEquals(ref, { ...ref, materialName: 'other' })).toBe(false);
    expect(studioMaterialRefEquals(null, null)).toBe(true);
    expect(studioMaterialRefEquals(ref, null)).toBe(false);
    expect(studioMaterialId(ref)).toBe('material:a.brres:model:m');
  });
});
