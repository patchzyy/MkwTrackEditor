export const MAT_STRUCT_SIZE = 0x418;
export const MAT_LAYER_SIZE = 0x34;
export const TEV_BLOCK_SIZE = 0x200;

const MAT = {
  size: 0x00,
  mdl0Offset: 0x04,
  nameOffset: 0x08,
  index: 0x0c,
  flags: 0x10,
  numTexGens: 0x14,
  numChans: 0x15,
  numTevStages: 0x16,
  numIndStages: 0x17,
  cullMode: 0x18,
  zCompLoc: 0x1c,
  lightSet: 0x1d,
  fogSet: 0x1e,
  indirectMethod: 0x20,
  normalMapRef: 0x24,
  tevOffset: 0x28,
  numLayers: 0x2c,
  layerOffset: 0x30,
  furOffset: 0x34,
  userDataOffset: 0x38,
  dlOffset: 0x3c,
  srtFlags: 0x1a8,
  texMatrixMode: 0x1ac,
  texSrtTable: 0x1b0,
  texMtxTable: 0x250,
  chanTable: 0x3f0,
  layerTable: 0x418,
} as const;

// Versions 8 and 9 omit the fur pointer. Every subsequent field moves up one word.
const LEGACY_MAT = {
  ...MAT,
  userDataOffset: 0x34,
  dlOffset: 0x38,
  srtFlags: 0x1a4,
  texMatrixMode: 0x1a8,
  texSrtTable: 0x1ac,
  texMtxTable: 0x24c,
  chanTable: 0x3ec,
  layerTable: 0x414,
} as const;

export function materialFields(version: number) {
  return version >= 10 ? MAT : LEGACY_MAT;
}

export { MAT as MATERIAL_FIELDS };
