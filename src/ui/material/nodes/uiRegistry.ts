// The node registry, editor half: what a node is called, where the palette files it, what a new
// one starts as, and how big its card is. Plain data and pure functions, no React — the cards and
// Details panels are the third half, `NodeViewDef` in `viewTypes.ts`, so that the pure graph
// model (`graphModel.ts`, unit tested without a DOM) can read this without importing components.
//
// Each node area owns two files here, `<area>.ts` (this shape) and `<area>.views.tsx` (the
// views), plus the compiler half in `src/lib/gxMaterial/nodes/<area>.ts`. `index.ts` and
// `views.ts` concatenate every area's array and never need editing.

import type { GraphNode, GraphNodeOf, GraphNodeType, GxMaterialDoc, ShaderGraph } from '../../../lib/gxMaterial/types';

/** The colour of a card's header strip: what kind of thing the node is. */
export type NodeCategory =
  | 'source'
  | 'coordinate'
  | 'math'
  | 'output'
  | 'raw'
  | 'note'
  | 'organisation'
  | 'colour'
  | 'lighting'
  | 'texture'
  | 'time'
  | 'parameter';

/** The add-node menu's headings. Pre-seeded so no area has to add one. */
export type PaletteGroupId =
  | 'inputs'
  | 'parameters'
  | 'coordinates'
  | 'textures'
  | 'maths'
  | 'logic'
  | 'colour'
  | 'lighting'
  | 'time'
  | 'utility'
  | 'advanced'
  | 'notes';

/**
 * The headings in menu order. A heading with no node under it is not shown. **Advanced** is the
 * hardware showing through; everything an author needs for an ordinary material goes above it.
 */
export const PALETTE_GROUP_ORDER: ReadonlyArray<{ id: PaletteGroupId; title: string }> = [
  { id: 'inputs', title: 'Inputs' },
  { id: 'parameters', title: 'Parameters' },
  { id: 'coordinates', title: 'Coordinates' },
  { id: 'textures', title: 'Textures' },
  { id: 'maths', title: 'Maths' },
  { id: 'logic', title: 'Logic' },
  { id: 'colour', title: 'Colour' },
  { id: 'lighting', title: 'Lighting' },
  { id: 'time', title: 'Time' },
  { id: 'utility', title: 'Utility' },
  { id: 'advanced', title: 'Advanced' },
  { id: 'notes', title: 'Notes' },
];

/** Which area's files a node type is registered in. */
export type NodeArea = 'builtin' | 'math' | 'lighting' | 'texture' | 'organisation';

/**
 * Unreal-style "hold a key and click the grid" shortcuts, reserved per area up front so two areas
 * cannot pick the same key. A node claims its key with `NodeUiDef.hotkey`; the registry test checks
 * that the key is reserved for the area the node is registered in. `intent` says what the key is
 * meant for (Unreal's own meaning where it has one). F, Q, Home and Delete belong to the editor.
 */
export const RESERVED_HOTKEYS: Readonly<Record<string, { area: NodeArea | 'spare'; intent: string }>> = {
  A: { area: 'builtin', intent: 'Add' },
  M: { area: 'builtin', intent: 'Multiply' },
  L: { area: 'builtin', intent: 'Lerp' },
  T: { area: 'builtin', intent: 'Texture' },
  U: { area: 'builtin', intent: 'Texture coordinate' },
  P: { area: 'builtin', intent: 'Panner' },
  R: { area: 'builtin', intent: 'Rotator' },
  C: { area: 'builtin', intent: 'Comment (around the selection)' },
  1: { area: 'math', intent: 'Constant: a number' },
  3: { area: 'math', intent: 'Constant: a colour' },
  4: { area: 'math', intent: 'Constant: a colour with alpha' },
  O: { area: 'math', intent: 'One minus' },
  I: { area: 'math', intent: 'If (compare)' },
  E: { area: 'math', intent: 'Power / exponent-like operation' },
  N: { area: 'lighting', intent: 'Lighting / normals' },
  B: { area: 'texture', intent: 'Bump offset / distortion' },
  W: { area: 'texture', intent: 'Time / wave' },
  X: { area: 'math', intent: 'Channel mask / swizzle' },
  S: { area: 'organisation', intent: 'Scalar parameter' },
  V: { area: 'organisation', intent: 'Colour parameter' },
  2: { area: 'spare', intent: '' },
  D: { area: 'spare', intent: '' },
  G: { area: 'spare', intent: '' },
  H: { area: 'spare', intent: '' },
  J: { area: 'spare', intent: '' },
  K: { area: 'spare', intent: '' },
  Y: { area: 'spare', intent: '' },
};

/** What a new node can borrow its defaults from: the material, and the graph it joins. */
export interface CreateNodeContext {
  doc?: GxMaterialDoc | null;
  graph?: ShaderGraph | null;
}

/** The id and position every new node starts with; `create` adds the type and its fields. */
export interface NodeBase {
  id: string;
  x: number;
  y: number;
}

export interface NodeUiDef<T extends GraphNodeType = GraphNodeType> {
  type: T;
  /** The generic name, as the palette lists it: "Colour", "Texture coordinate". Plain words, no GX. */
  title: string;
  /** One line: what it does. Palette, tooltips, the Details header. Plain words, no GX. */
  summary: string;
  /** A longer explanation for help surfaces. Optional. */
  description?: string;
  /** Extra search words: Unreal's names, symbols ("1-x"), synonyms. */
  keywords?: readonly string[];
  category: NodeCategory;
  /** Where the add-node menu lists it. Leave out for a node that cannot be added by hand. */
  palette?: { group: PaletteGroupId; order: number };
  /** A key from `RESERVED_HOTKEYS` reserved for this node's area. */
  hotkey?: string;
  /** How the canvas draws it: a card (default), a reroute dot, or a resizable frame (comments). */
  shape?: 'card' | 'dot' | 'frame';
  /** The card's title for this particular node: "Texture 2", "Colour 3". Default: `title`. */
  nodeTitle?(node: GraphNodeOf<T>, graph?: ShaderGraph | null, doc?: GxMaterialDoc | null): string;
  /** The dimmed half after the title: "road_tex", "×2", "2 s". */
  caption?(node: GraphNodeOf<T>, doc: GxMaterialDoc | null): string | null;
  /**
   * Socket names as the card shows them, where the shared wording (`socketLabel`) does not fit.
   * A function when the labels follow the node's settings or the material (the output's pins
   * follow its blend mode).
   */
  socketLabels?: Readonly<Record<string, string>> | ((node: GraphNodeOf<T>, doc: GxMaterialDoc | null) => Readonly<Record<string, string>>);
  /**
   * A pin that does nothing right now (an output pin the current blend mode ignores): the card
   * draws it dimmed. It can still be wired.
   */
  socketDimmed?(node: GraphNodeOf<T>, doc: GxMaterialDoc | null, socket: string): boolean;
  /** A new node at `base`. Leave out for a node only the decompiler makes (the raw stage). */
  create?(base: NodeBase, context: CreateNodeContext): GraphNodeOf<T>;
  /** Height of what the card draws under its pin rows (`NodeViewDef.Card`). Default 0. */
  bodyHeight?(node: GraphNodeOf<T>): number;
  /** It becomes a step of its own, so Details offers "Store result in". */
  stepResult?: boolean;
  /**
   * The value an author can expose as a named parameter (a colour, a texture, a speed): how to read
   * and write it. Nodes without one cannot be exposed.
   */
  parameter?: ParameterBinding<T>;
  /**
   * Further values of the same node that can be exposed on their own, by `GraphParameterInfo.field`:
   * a colour slot's alpha alone ("Opacity"), or one grey amount ("Shine strength").
   */
  parameterFields?: Readonly<Record<string, ParameterBinding<T>>>;
}

// ---------------------------------------------------------------------------------- parameters

export type ParameterKind = 'colour' | 'texture' | 'scalar' | 'vector2' | 'choice' | 'colourPair';

type ParameterColor = { r: number; g: number; b: number; a: number };

/** A parameter's value. Colours are 0..1 per channel. */
export type ParameterValue =
  | { kind: 'colour'; color: ParameterColor }
  | { kind: 'texture'; texture: string }
  | { kind: 'scalar'; value: number }
  | { kind: 'vector2'; x: number; y: number }
  | { kind: 'choice'; value: number }
  | { kind: 'colourPair'; first: ParameterColor; second: ParameterColor };

export interface ParameterBinding<T extends GraphNodeType = GraphNodeType> {
  kind: ParameterKind;
  /**
   * What the value is, stable across a fresh read of the material (`konst:1`, `sampler:0`,
   * `panner@sampler:0`). Names are re-attached to nodes by it when a graph is rebuilt.
   */
  identity(node: GraphNodeOf<T>, graph: ShaderGraph): string;
  read(node: GraphNodeOf<T>, doc: GxMaterialDoc): ParameterValue | null;
  /** The edit: a replacement node, a replacement material, or both. */
  write(node: GraphNodeOf<T>, doc: GxMaterialDoc, value: ParameterValue): { node?: GraphNodeOf<T>; doc?: GxMaterialDoc };
  /** Number fields: unit suffix, step, range. */
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  /** Vector fields: what the two numbers are called ("Across", "Down"). */
  axes?: [string, string];
  /** Colour fields: whether the alpha is part of the value. Default true. */
  alpha?: boolean;
  /** Choice fields: the values on offer. */
  options?: ReadonlyArray<{ value: number; label: string }>;
  /** Scalar fields: drawn as a 0..1 slider. */
  slider?: boolean;
}

/** Erases the node type, so entries of different types fit in one array. */
export function defineNodeUi<T extends GraphNodeType>(def: NodeUiDef<T>): NodeUiDef {
  return def as unknown as NodeUiDef;
}

// ---------------------------------------------------------------------------------- socket types

export interface SocketTypeStyle {
  /** What the type is called, for tooltips: "Colour". */
  name: string;
  /** "a colour", "an alpha": how a sentence says it ("gives a colour"). */
  words: string;
  /** Pin and wire colour, any CSS colour (the built-ins point at the canvas's custom properties). */
  colour: string;
  /** How strongly a wire shows its colour, in percent; the rest is transparent. */
  wireMix: number;
}

/**
 * Pin and wire colour per socket type. Pins and wires read this table, so a new socket type gets
 * its colour by adding a row here. `curve` (a value over time) is reserved for the time nodes.
 */
export const SOCKET_TYPE_STYLES: Readonly<Record<string, SocketTypeStyle>> = {
  rgb: { name: 'Colour', words: 'a colour', colour: 'var(--graph-pin-colour)', wireMix: 70 },
  alpha: { name: 'Alpha', words: 'an alpha', colour: 'var(--graph-pin-alpha)', wireMix: 55 },
  uv: { name: 'Coordinate', words: 'a texture coordinate', colour: 'var(--graph-pin-uv)', wireMix: 70 },
  curve: { name: 'Curve', words: 'a value over time', colour: 'var(--warning-text)', wireMix: 70 },
};

/** The style of a socket type; an unknown one draws like a colour. */
export function socketTypeStyle(type: string): SocketTypeStyle {
  return SOCKET_TYPE_STYLES[type] ?? SOCKET_TYPE_STYLES.rgb;
}

// ---------------------------------------------------------------------------------- recipes

/** A node or wire end inside a recipe, by the recipe's own local id. */
export interface RecipeSocket {
  node: string;
  socket: string;
}

/**
 * What a recipe inserts: nodes with local ids and positions relative to where the palette was
 * opened, and the wires between them. `insertRecipe` (graphModel.ts) gives everything fresh ids.
 */
export interface RecipeBuild {
  nodes: GraphNode[];
  edges: Array<{ from: RecipeSocket; to: RecipeSocket }>;
  /**
   * Where a wire dragged off a pin connects, when the palette was opened that way: `input` takes
   * a wire dragged from an output, `output` feeds a wire dragged from an input.
   */
  entry?: { input?: RecipeSocket; output?: RecipeSocket };
  /** Which local nodes end up selected. Default: all of them. */
  select?: string[];
}

/**
 * A palette entry that inserts a *set* of nodes, already wired and set up: "Rim light", "Detail
 * texturing". Listed under its group next to the node types, and found by the same search.
 */
export interface NodeRecipe {
  /** Unique across all areas, e.g. `lighting.rimLight`. */
  id: string;
  title: string;
  summary: string;
  description?: string;
  keywords?: readonly string[];
  palette: { group: PaletteGroupId; order: number };
  /** A key from `RESERVED_HOTKEYS` reserved for the recipe's area (hold it and click the grid). */
  hotkey?: string;
  /**
   * Images the recipe generates (a rim-light gradient, a matcap), added to the archive before the
   * nodes go in, through the same import the Textures section uses. Each is encoded at its own size
   * (a power of two, at most 1024) in `format` (a GX texture format; default RGB5A3). A name the
   * archive already has gets a numbered suffix; `build` and `prepareDoc` receive the names used.
   */
  textures?(context: CreateNodeContext): RecipeTexture[];
  /** Builds the nodes. `base(local, x, y)` is the id-and-position every node starts from. */
  build(base: (local: string, x: number, y: number) => NodeBase, context: RecipeContext): RecipeBuild;
  /**
   * Material changes the recipe needs (a texture layer for a generated image, say), applied in the
   * same edit. Return the document unchanged when none are needed.
   */
  prepareDoc?(doc: GxMaterialDoc, context: RecipeContext): GxMaterialDoc;
}

/** A generated image a recipe adds to the archive. */
export interface RecipeTexture {
  /** The name it should have; letters, digits and `_`. */
  name: string;
  width: number;
  height: number;
  /** Straight RGBA8, 4 bytes per pixel, row-major from the top left. */
  pixels: Uint8Array | Uint8ClampedArray;
  /** GX texture format number (`GX.TexFormat`); default RGB5A3 (soft alpha, half the size of RGBA8). */
  format?: number;
}

/** What a recipe's `build` and `prepareDoc` are told. */
export interface RecipeContext extends CreateNodeContext {
  /**
   * Requested texture name -> the name it was added under (with a suffix when the archive had
   * that name already). Empty when the recipe adds no textures, or the host cannot add any.
   */
  textures: Readonly<Record<string, string>>;
}

/** Typing helper for a recipe entry. */
export function defineRecipe(recipe: NodeRecipe): NodeRecipe {
  return recipe;
}
