// The material / shader editor's library half.
//
// `src/ui/material/` talks to this module and nothing below it: it never touches MDL0 bytes and
// never implements TEV semantics. See `docs/MATERIALS.md` for the format notes and the compiler's
// lowering rules, and `./types.ts` for the contract the two halves share.

export {
  listArchiveMaterials,
  decodeMaterial,
  paletteForTexture,
  applyMaterial,
  addTexture,
  removeTexture,
  renameTexture,
} from './archive';

export {
  decodeMaterialAnimations,
  applyMaterialAnimations,
  describeAnimationTimebase,
  createEmptyMaterialAnimDoc,
  renameMaterialAnimations,
} from './materialAnim';

export {
  createDefaultMaterialDoc,
  createDefaultSampler,
  createDefaultTexSrt,
  createDefaultTexGen,
  createDefaultChannel,
  createDefaultStage,
  createPassThroughStage,
  DEFAULT_SWAP_TABLES,
} from './defaults';

export { compileShaderGraph, lowerShaderGraph } from './shaderGraph';
export { COMPILE_PASSES, createCompilePassContext, originOf, edgeOriginOf } from './compilePipeline';
export type { CompilePass, CompilePassContext, CompilePassState, CompileFinisher } from './compilePipeline';
export { flattenGraph, flattenReroutes, expandMacros, needsFlatten } from './graphFlatten';
export type { FlattenResult } from './graphFlatten';
export { previewGraph, renderNodePreview, renderMaterialPreview } from './nodePreview';
export { packColor, unpackColor } from './graphAnimation';
export type { NodePreview, NodePreviewOptions, PreviewImage } from './nodePreview';
export { allNodeCores, nodeCore, graphNodeSpec, isPolymorphicNodeType, nodeTypeEmitsStage, defineNodeCore, ROUTE_NODE_TYPES, UNKNOWN_NODE_SPEC } from './nodes';
export type { NodeCoreDef, GraphExpansion, ExpandContext, NodeLowerApi, NodeOperand, NodeStageOptions } from './nodes';
export { decompileShader, decompileShaderReport, animationMismatches } from './decompile';
export type { DecompileReport, RawStageCause } from './decompile';
export type { AnimationDecompileStats } from './decompileAnimation';
export {
  bakeColorAnimation,
  sampleColorKeys,
  classifyTexGen,
  sourceTexGen,
  sourceMapMode,
  offsetQuantum,
  LOOP_SPEED_TOLERANCE,
  LOOP_SPEED_LIMIT,
  PANNER_TANGENT_TOLERANCE,
} from './graphAnimation';
export { acceptsInlineValue, foldLiteralNodes, inlineInputValue, withInlineValue } from './graphLiterals';
export {
  layoutShaderGraph,
  defaultGraphNodeSize,
  GRAPH_LAYOUT_NODE_WIDTH,
  GRAPH_LAYOUT_HEADER_HEIGHT,
  GRAPH_LAYOUT_PIN_ROW_HEIGHT,
  GRAPH_LAYOUT_COLUMN_GAP,
  GRAPH_LAYOUT_ROW_GAP,
  GRAPH_LAYOUT_BAND_GAP,
} from './graphLayout';
export type { GraphNodeSize, MeasureGraphNode } from './graphLayout';
export { SHADER_GRAPH_PRESETS, PRESET_WANTS_LIGHTING } from './presets';
export { BUNDLED_REFLECTION_MAPS, drawReflectionMap, encodeReflectionMap, looksLikeReflectionMap } from './reflectionMaps';
export type { BundledReflectionMap } from './reflectionMaps';

export { GX_LIMITS, collectMaterialIssues, validateMaterialDoc } from './materialCodec';
export type { MaterialIssue } from './materialCodec';

export { GxMaterialError, GRAPH_NODE_SOCKETS, withCompiledShader } from './types';
export type * from './types';
