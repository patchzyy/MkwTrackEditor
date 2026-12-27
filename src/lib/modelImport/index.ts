import { LoadingManager, type Object3D } from 'three';
import { importGeometry } from './geometry';
import type { ImportedModel } from './types';

export type { ImportedModel, ImportedMaterial, ImportedMesh } from './types';
export { buildImportedModel } from './writer';

export function isImportModelFile(name: string): boolean {
  return /\.(glb|gltf|fbx|obj)$/i.test(name);
}

function normalized(path: string) {
  try {
    path = decodeURIComponent(path);
  } catch {
    // filenames can contain a literal percent sign
  }
  return path.replace(/\\/g, '/').replace(/^(\.\/)+/, '').toLowerCase();
}

function lookupFile(files: File[], path: string): File | undefined {
  const clean = normalized(path);
  const name = clean.split('/').pop();
  const matches = files.filter(f => normalized(f.name) === name);
  if (matches.length <= 1) return matches[0];
  const exact = matches.filter(f => f.webkitRelativePath && normalized(f.webkitRelativePath).endsWith('/' + clean));
  if (exact.length === 1) return exact[0];
  throw new Error('Several files are named ' + name + '. Choose just the file used by this model.');
}

async function parseObj(manager: LoadingManager, file: File, files: File[], warnings: Set<string>) {
  const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
  const obj = new OBJLoader(manager);
  const text = await file.text();
  const libraries = new Set<File>();
  for (const match of text.matchAll(/^\s*mtllib[ \t]+(.+)$/gmi)) {
    const path = match[1].trim().replace(/^"|"$/g, '');
    const found = lookupFile(files, path);
    if (found) libraries.add(found);
    else {
      for (const name of path.split(/\s+/)) {
        const part = lookupFile(files, name);
        if (part) libraries.add(part);
        else warnings.add('Missing ' + path + '. Include the MTL and texture files with the OBJ.');
      }
    }
  }
  if (libraries.size) {
    const { MTLLoader } = await import('three/examples/jsm/loaders/MTLLoader.js');
    const materialText = await Promise.all([...libraries].map(f => f.text()));
    obj.setMaterials(new MTLLoader(manager).parse(materialText.join('\n'), ''));
  }
  return obj.parse(text);
}

export async function importModelFiles(files: File[]): Promise<ImportedModel> {
  const models = files.filter(file => isImportModelFile(file.name));
  if (models.length !== 1) throw new Error('Select one GLB, glTF, FBX or OBJ together with any texture, MTL and BIN files.');
  const source = models[0];
  const warnings = new Set<string>();
  const urls = new Map<File, string>();
  const embedded = new Set<string>();
  const manager = new LoadingManager();
  if (/\.fbx$/i.test(source.name) || files.some(file => /\.tga$/i.test(file.name))) {
    const { TGALoader } = await import('three/examples/jsm/loaders/TGALoader.js');
    manager.addHandler(/\.tga$/i, new TGALoader(manager));
  }
  manager.setURLModifier(path => {
    if (/^data:/i.test(path)) return path;
    if (path.startsWith('blob:')) {
      if (/\.fbx$/i.test(source.name)) embedded.add(path);
      return path;
    }
    const file = lookupFile(files, path);
    if (!file) {
      if (!/\.(?:png|webp|jpe?g|avif|gif|bmp|tga|tiff?|dds|ktx2)$/i.test(path)) {
        throw new Error('Missing local file ' + path + '. Include all companion files in the same selection.');
      }
      warnings.add('Missing ' + path + '. Include texture files with the model.');
      return 'data:image/png;base64,';
    }
    const existing = urls.get(file);
    if (existing) return existing;
    const url = URL.createObjectURL(file);
    urls.set(file, url);
    return url;
  });
  manager.onError = () => warnings.add('An image could not be decoded. Use PNG or JPEG textures.');
  const loaded = new Promise<void>(resolve => { manager.onLoad = resolve; });
  // fbx and obj parse synchronously but their image requests finish later
  manager.itemStart(source.name);
  let root: Object3D;
  try {
    if (/\.obj$/i.test(source.name)) {
      root = await parseObj(manager, source, files, warnings);
    } else if (/\.fbx$/i.test(source.name)) {
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
      root = new FBXLoader(manager).parse(await source.arrayBuffer(), '');
    } else {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader(manager).parseAsync(await source.arrayBuffer(), '');
      root = gltf.scene;
      if (gltf.animations.length) warnings.add('Animation clips stay in the source file. Importing the initial pose.');
    }
    manager.itemEnd(source.name);
    await loaded;
    return importGeometry(root, source.name.replace(/\.[^.]+$/, ''), warnings);
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    for (const url of embedded) URL.revokeObjectURL(url);
  }
}
