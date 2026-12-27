import {
  BRRES_MODELS_GROUP,
  BRRES_TEXTURES_GROUP,
  writeBrres,
  type BrresGroupRaw,
  type BrresRaw,
  type BrresStringRef,
  type BrresSubFileRaw,
} from '../brres/brresRaw';
import { createStringPool, internString } from '../brres/stringPool';


export interface NewSubFile {
  name: string;
  magic: string;
  data: Uint8Array;
  stringRefs: BrresStringRef[];
}

export interface PackInput {
  models: NewSubFile[];
  textures: NewSubFile[];
}

export function packBrres(input: PackInput): Uint8Array {
  const pool = createStringPool();
  const layout: BrresSubFileRaw[] = [];
  const groups: BrresGroupRaw[] = [];

  const addGroup = (name: string, files: NewSubFile[]): void => {
    if (files.length === 0) return;
    internString(pool, name);
    const entries: BrresSubFileRaw[] = files.map((file) => {
      internString(pool, file.name);
      for (const ref of file.stringRefs) internString(pool, ref.value);
      const subFile: BrresSubFileRaw = {
        name: file.name,
        magic: file.magic,
        data: file.data,
        sourceOffset: -1,
        stringRefs: file.stringRefs,
      };
      layout.push(subFile);
      return subFile;
    });
    groups.push({ name, entries });
  };

  addGroup(BRRES_MODELS_GROUP, input.models);
  addGroup(BRRES_TEXTURES_GROUP, input.textures);

  // retail archives end on a 32-byte boundary.
  const padded = new Uint8Array(Math.ceil(pool.bytes.length / 0x20) * 0x20);
  padded.set(pool.bytes);
  pool.bytes = padded;

  const raw: BrresRaw = {
    version: 0,
    sourceFile: new Uint8Array(0),
    groups,
    layout,
    padBefore: new Map(),
    pool,
    poolSourceOffset: 0,
  };
  return writeBrres(raw);
}
