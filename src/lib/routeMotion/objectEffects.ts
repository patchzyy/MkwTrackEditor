// PAL 806DE884, 806911AC, 806C4AF0, 8077DC38. The file, ObjFlow name and root
// emitter can all differ. Child names come from the effect itself.
interface EffectSpec {
  file: string;
  root?: string;
  folder?: string;
  placed?: boolean;
  ambient?: boolean;
}

const effects: Record<string, EffectSpec> = {
  taimatsu: { file: 'taimatsu', placed: true },
  EnvFire: { file: 'EnvFire', placed: true, ambient: true },
  EnvSnow: { file: 'EnvSnow', root: 'snow', placed: true, ambient: true },
  EnvKareha: { file: 'EnvKareha', placed: true, ambient: true },
  EnvKarehaUp: { file: 'EnvKarehaUp', placed: true },
  FallBsA: { file: 'fallbasin', root: 'fallbasinA', placed: true },
  FallBsB: { file: 'fallbasin', root: 'fallbasinB', placed: true },
  FallBsC: { file: 'fallbasin', root: 'fallbasinC', placed: true },
  Fall_MH: { file: 'ridgeFall', placed: true },
  Fall_Y: { file: 'yoshiFalls', placed: true },
  DKfalls: { file: '64DKfalls', placed: true },
  volfall: { file: 'volfall', placed: true },
  volsmk: { file: 'volsmk', root: 'volsmkPre', placed: true },
  Flash_L: { file: 'flashBeginner', placed: true },
  Flash_M: { file: 'flash64mario', placed: true },
  Flash_B: { file: 'flashBCross', placed: true },
  Flash_W: { file: 'flashWaluigi', placed: true },
  Flash_S: { file: 'flashSkate', placed: true },
  Steam: { file: 'steam', placed: true },
  Alarm: { file: 'alarm', placed: true },
  Hanabi: { file: 'stHanabi', placed: true },
  Kamifubuki: { file: 'kamifubuki', placed: true },
  truckChimSmk: { file: 'truckChimSmk', root: 'truckChimSmkB' },
  truckChimSmkW: { file: 'truckChimSmkW', root: 'truckChimSmkW_A' },
  PeachHunsuiGC: { file: 'hunsui' },
  dc_sandcone: { file: 'dc_sandcone' },
  K_bomb_car: { file: 'K_bomb_car' },
  K_bomb_car1: { file: 'K_bomb_car' },
  woodbox: { file: 'woodbox' },
  w_woodbox: { file: 'woodbox', folder: 'woodbox' },
  DKship64: { file: 'DKship64', root: 'DKshipSplash' },
  HeyhoBallGBA: { file: 'HeyhoBallGBA' },
  cruiser: { file: 'cruiser' },
  cruiserR: { file: 'cruiser', folder: 'cruiser', root: 'cruiserSail' },
  crab: { file: 'crab' },
  penguin_s: { file: 'penguin_s', root: 'pgnSlider_s' },
  dossunc: { file: 'dossun', folder: 'dossun' },
  choropu: { file: 'choropuMoko', root: 'choropuMoko0' },
  choropu2: { file: 'choropuMoko', folder: 'choropu', root: 'choropuMoko0' },
  hanachan: { file: 'hana', root: 'hanaBlow' },
  Epropeller: { file: 'epropeller' },
  KoopaFigure64: { file: 'koopaFire' },
  VolcanoBall1: { file: 'volc', root: 'volcTail' },
  koopaBall: { file: 'koopaBall' },
  boble: { file: 'boble' },
  sanbo: { file: 'sanbo' },
  coin: { file: 'coin', root: 'coinShine' },
  FlamePole: { file: 'flamePole' },
  FlamePole_v: { file: 'flamePole' },
  FlamePole_v_big: { file: 'flamePoleL' },
  FireSnake: { file: 'fireSnake' },
  FireSnake_v: { file: 'fireSnake', folder: 'FireSnake' },
};

export function objectEffect(name: string, setting: number, variant = 0) {
  if (name === 'itembox' || name === 'f_itembox' || name === 'sin_itembox' ||
      name === 'w_itembox' || name === 'w_itemboxline' || (name === 'Hwanwan' && (variant & 255)))
    return { path: './Effect/RKRace', root: 'rk_itemBox', placed: false, ambient: false };
  const spec = effects[name];
  if (!spec || !spec.file) return null;
  // The zero variants use the chimney BRRES alone (806DEBD8, 806DF848).
  if ((name === 'truckChimSmk' || name === 'truckChimSmkW') && !variant) return null;
  let root = spec.root ?? spec.file;
  if (name === 'Fall_Y') root += 'ABC'[setting] ?? 'A';
  if (name === 'Flash_W' || name === 'Flash_S') root += '_' + ('ABC'[setting] ?? 'A');
  if (name === 'truckChimSmk') {
    if (variant === 1 || variant === 3) root = 'truckChimSmkWCalc';
    if (variant === 2 || variant === 4) root = variant === 2 ? 'truckChimSmkW_A' : 'truckChimSmkW_B';
  }
  if (name === 'truckChimSmkW' && variant === 2) root = 'truckChimSmkW_B';
  return { path: `./effect/${spec.folder ?? name}/rk_${spec.file}`, root: 'rk_' + root,
    placed: !!spec.placed, ambient: !!spec.ambient };
}

// ObjSteam::Update (8077D700) changes state after decrementing below zero.
export function effectEnabled(name: string, frame: number, settings: readonly number[], racing: boolean): boolean {
  const [period, delay, off, on] = settings;
  if (name === 'Steam') {
    const t = frame - (delay || off) - 1;
    return t >= 0 && (!off || t % (on + off + 2) <= on);
  }
  if (name === 'Hanabi') return !racing && frame >= period;
  if (name === 'truckChimSmk' && (delay === 2 || delay === 4)) return frame >= period * 60;
  if (name === 'volsmk') return frame >= delay * 60 && frame < (delay + off) * 60 + 10;
  return true;
}

// ObjFlamePoleFoot::Setup / CalcStates (8067EF00, 8067F710) and ObjFlamePoleV (806C4160).
export function flamePolePose(name: string, frame: number, settings: readonly number[], ordinal: number) {
  const [period, delay, size, idle] = settings;
  const foot = name === 'FlamePole', large = name === 'FlamePole_v_big';
  const scale = size || (foot ? 3 + ordinal % 3 : 5);
  const height = 384 * scale * (large ? 14 : 1);
  const rise = foot ? 46 : 60, fall = foot ? 92 : 180;
  const hold = foot ? 77 : Math.max(0, period - 490 - idle);
  const cycle = foot ? period + 540 : 50 + rise + hold + fall + 200 + idle;
  const t = (frame - delay) % cycle - (foot ? 138 : 50);
  if (frame < delay || t < 0 || t >= rise + hold + fall) return null;
  let y: number;
  if (t < rise) y = -height * (1 - t / rise) ** 2;
  else if (t < rise + hold) y = Math.sin((t - rise) * Math.PI / 15) * 50;
  else y = -(height + (foot ? 300 : 0)) * (t - rise - hold) / fall;
  return { scale: large ? 14 : scale, y };
}

const decoder = new TextDecoder();
function nameAt(v: DataView, offset: number): string {
  const length = v.getUint16(offset);
  if (!length || length > 256 || v.getUint8(offset + 1 + length) !== 0) throw new RangeError('Invalid effect name');
  return decoder.decode(new Uint8Array(v.buffer, v.byteOffset + offset + 2, length - 1));
}

function slice(v: DataView, start: number, size: number) {
  if (start + size > v.byteLength) throw new RangeError('Truncated effect data');
  return new DataView(v.buffer, v.byteOffset + start, size);
}

function resources(v: DataView, magic: number) {
  const result = new Map<string, DataView>();
  const version = v.getUint32(4);
  const supported = version === 0xfeff0009 || (magic === 0x52454654 && version === 0xfeff0007);
  if (v.getUint32(0) !== magic || !supported || v.getUint32(16) !== magic)
    throw new Error('Unsupported effect project');
  const base = 24 + v.getUint32(24);
  const count = v.getUint16(base + 4);
  let pos = base + 8;
  for (let i = 0; i < count; i++) {
    const name = nameAt(v, pos);
    pos += 2 + v.getUint16(pos);
    const offset = base + v.getUint32(pos);
    const size = v.getUint32(pos + 4);
    // REFT reports image bytes separately from the texture header.
    if (magic === 0x52454654) {
      const paletteSize = v.getUint32(offset + 16);
      const imageSize = v.getUint32(offset + 8);
      result.set(name, slice(v, offset, 32 + Math.max(size, imageSize + paletteSize)));
    } else result.set(name, slice(v, offset, size));
    pos += 8;
  }
  return result;
}

export function readEffectTextures(v: DataView) {
  const textures = new Map<string, { width: number; height: number; format: number; data: Uint8Array; paletteFormat: number; palette: Uint8Array | null }>();
  for (const [name, t] of resources(v, 0x52454654)) {
    const width = t.getUint16(4), height = t.getUint16(6), format = t.getUint8(12);
    const size = t.getUint32(8);
    if (!width || !height || width > 1024 || height > 1024 || size > t.byteLength - 32) continue;
    const paletteFormat = t.getUint8(13), colors = t.getUint16(14);
    const indexed = format >= 8 && format <= 10;
    if (indexed && (!colors || paletteFormat > 2 || colors * 2 > t.getUint32(16))) continue;
    const palette = indexed ? new Uint8Array(t.buffer, t.byteOffset + 32 + size, colors * 2) : null;
    textures.set(name, { width, height, format, data: new Uint8Array(t.buffer, t.byteOffset + 32, size), paletteFormat, palette });
  }
  return textures;
}

function trackNames(t: DataView) {
  const names: string[] = [];
  if (!t.getUint32(24)) return names;
  const base = 32 + t.getUint32(12) + t.getUint32(16) + t.getUint32(20);
  const count = t.getUint16(base);
  let offset = base + 4 + count * 4;
  for (let i = 0; i < count; i++) {
    names.push(nameAt(t, offset));
    offset += 2 + t.getUint16(offset);
  }
  return names;
}

type Curve = (age: number) => number;

function readCurves(t: DataView, curves: Map<number, Curve>, life: number) {
  const target = t.getUint8(1), kind = t.getUint8(2), mask = t.getUint8(3);
  if (kind !== 0 && kind !== 3 && kind !== 6) return;
  const packed = t.getUint8(0) === 0xab;
  const channels = Array.from({ length: 8 }, (_, i) => i).filter(i => mask & (1 << i));
  const width = kind === 0 ? 1 : 4;
  const count = packed ? t.getUint16(8) : t.getUint16(32);
  if (!channels.length || !count || count > 4096) return;
  const stride = packed ? channels.length * width : 12 + Math.ceil(channels.length * width / 2) * 2;
  const relative = !!(t.getUint8(4) & 0x80);
  if ((packed ? 32 : 36) + count * stride > t.byteLength) return;
  channels.forEach((channel, i) => {
    const values: number[] = [], times: number[] = [];
    for (let k = 0; k < count; k++) {
      const key = 36 + k * stride;
      if (!packed && t.getUint8(key + 2) !== 0) return;
      const offset = (packed ? 32 + k * stride : key + 12) + i * width;
      const value = width === 1 ? t.getUint8(offset) : t.getFloat32(offset);
      if (!Number.isFinite(value)) return;
      times.push(packed ? k : t.getUint16(key));
      values.push(value);
    }
    const end = times[count - 1];
    curves.set(target + channel * width, age => {
      if (relative && life > 1) age = age * end / (life - 1);
      if (age >= end) return values[count - 1];
      if (packed) return values[Math.floor(age)];
      let k = 0;
      while (k < count - 1 && times[k + 1] <= age) k++;
      if (age <= times[k]) return values[k];
      const f = (age - times[k]) / (times[k + 1] - times[k]);
      return values[k] + (values[k + 1] - values[k]) * f;
    });
  });
}

// nw4r::ef::DrawStrategyImpl::_InitTev and _SetupTevReg
function readDrawSettings(v: DataView, p: number, end: number) {
  const d = 0x9c;
  const byte = (i: number) => v.getUint8(d + i);
  const flags = v.getUint16(d);
  const wrap = v.getUint16(p + 116);
  const textures: { name: string; index: number; wrapS: number; wrapT: number }[] = [];
  let pos = p + 136;
  for (let i = 0; i < 3 && pos + 2 <= end; i++) {
    const length = v.getUint16(pos);
    if (!length || pos + length + 2 > end) throw new RangeError('Invalid effect texture');
    const name = nameAt(v, pos);
    pos += 2 + length;
    if (!name || (i && !(flags & (16 << i)))) continue;
    textures.push({ name, index: i, wrapS: (wrap >> (4 * i)) & 3, wrapT: (wrap >> (4 * i + 2)) & 3 });
  }
  const inputs = (offset: number, max: number) => {
    const values: [number, number, number, number] = [byte(offset), byte(offset + 1), byte(offset + 2), byte(offset + 3)];
    if (values.some(n => n > max)) throw new RangeError('Invalid particle color input');
    return values;
  };
  const operation = (offset: number): [number, number, number, boolean, number] => {
    const op = byte(offset);
    if (op > 15 || (op > 1 && op < 8) || byte(offset + 1) > 3 || byte(offset + 2) > 3 || byte(offset + 4) > 3)
      throw new RangeError('Invalid particle color operation');
    return [op, byte(offset + 1), byte(offset + 2), !!byte(offset + 3), byte(offset + 4)];
  };
  if (byte(5) > 4) throw new RangeError('Too many particle stages');
  const stages = Array.from({ length: byte(5) }, (_, i) => ({
    texture: textures.findIndex(t => t.index === byte(8 + i)),
    color: inputs(12 + i * 4, 15), alpha: inputs(48 + i * 4, 7),
    colorOp: operation(28 + i * 5), alphaOp: operation(64 + i * 5),
    konst: byte(84 + i), konstAlpha: byte(88 + i), indirect: !!(byte(7) & (1 << i)),
  }));
  const indirect = textures.findIndex(t => t.index === 2);
  const indMatrix = Array.from({ length: 6 }, (_, i) => v.getFloat32(d + 144 + i * 4) * 2 ** v.getInt8(d + 168));
  if (indirect !== -1 && !indMatrix.every(Number.isFinite)) throw new RangeError('Invalid indirect texture matrix');
  return {
    textures, stages, indirect, indMatrix, flags, zCompare: byte(112) & 7,
    alphaTest: [byte(2) & 7, v.getUint8(p + 119), byte(4) & 3, byte(3) & 7, v.getUint8(p + 120)],
    blend: [byte(92) & 3, byte(93) & 7, byte(94) & 7, byte(95) & 15],
    sources: Array.from({ length: 8 }, (_, i) => ({ rgb: byte(96 + i), alpha: byte(104 + i) })),
    colors: Array.from({ length: 16 }, (_, i) => v.getUint8(p + i)),
    uv: Array.from({ length: 15 }, (_, i) => v.getFloat32(p + 44 + i * 4)),
  };
}

// nw4r::ef::Emitter::InitializeDatas (80027F90).
function readEmitter(v: DataView) {
  const p = 12 + v.getUint32(4);
  const f = (offset: number) => {
    const value = v.getFloat32(offset);
    if (!Number.isFinite(value)) throw new RangeError('Invalid effect parameter');
    return value;
  };
  const curves = new Map<number, Curve>();
  const children: string[] = [];
  const textureKeys: { frame: number; name: string }[] = [];
  let drag = 1, force = 0, acceleration = 0, sway = 0;
  let offset = p + v.getUint32(p - 4);
  const sizes: number[] = [];
  for (let i = 0; i < 2; i++) {
    const count = v.getUint16(offset);
    offset += 4 + 4 * count;
    for (let j = 0; j < count; j++, offset += 4) sizes.push(v.getUint32(offset));
  }
  for (const size of sizes) {
    const t = slice(v, offset, size);
    offset += size;
    const target = t.getUint8(1), type = t.getUint8(2);
    if (type === 5) children.push(...trackNames(t));
    else if (type === 4 && target === 0x68) {
      const names = trackNames(t);
      for (let i = 0, key = 36; i < t.getUint16(32) && key + 16 <= size; i++, key += 16) {
        const name = names[t.getUint16(key + 14)];
        if (name) textureKeys.push({ frame: t.getUint16(key), name });
      }
    } else if (type === 7 && t.getUint32(28) >= 8) {
      const params = size - t.getUint32(28);
      const strength = t.getFloat32(params + 4);
      if (!Number.isFinite(strength)) continue;
      if (target === 1) drag = strength;
      if (target === 7) sway = strength;
      if (target === 0 && t.getUint32(28) >= 20) {
        const vertical = strength * Math.cos(t.getFloat32(params + 8));
        if (t.getUint16(params) === 1) force = vertical;
        else acceleration = vertical;
      }
    } else readCurves(t, curves, v.getUint16(0x12));
  }
  const texture = nameAt(v, p + 136);
  return {
    draw: readDrawSettings(v, p, p + v.getUint32(p - 4)),
    form: v.getUint8(15), life: v.getUint16(0x12), span: v.getUint16(0x10),
    interval: v.getUint16(0x20) + 1, delay: v.getUint16(0x1c), rate: f(0x18),
    divisions: (v.getUint32(12) & 0x20000) ? v.getUint16(0x3c) : 0,
    extentX: f(0x24), extentY: f(0x38), extentZ: f(0x34), boxY: f(0x28), boxZ: f(0x2c),
    inner: Math.max(0, Math.min(1, f(0x28) / 100)),
    radial: f(0x40), horizontal: f(0x44), random: f(0x48), speed: f(0x54),
    spread: f(0x58), pitch: f(0x5c), yaw: f(0x60), speedRandom: v.getInt8(0x3e) / 100,
    scale: [f(0x68), f(0x6c), f(0x70)], rotation: [f(0x74), f(0x78), f(0x7c)],
    translation: [f(0x80), f(0x84), f(0x88)], additive: v.getUint8(0xfa) === 1,
    color: [v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3)],
    width: f(p + 16), height: f(p + 20), scaleX: f(p + 24), scaleY: f(p + 28),
    roll: f(p + 40), pivot: v.getInt8(0x146) / 100,
    groundPlane: v.getUint8(0x148) === 5 || (v.getUint8(0x148) === 4 && v.getUint8(0x14d) === 1),
    texture, textureKeys, children, curves, drag, force, acceleration, sway,
  };
}

export type CourseEmitter = ReturnType<typeof readEmitter>;

export function readEffectProject(v: DataView) {
  const project = new Map<string, CourseEmitter>();
  for (const [name, emitter] of resources(v, 0x52454646)) project.set(name, readEmitter(emitter));
  return project;
}
