// What each area type means, in plain words, and the pickers its settings get. The fog and glow
// pickers are built from the track's own post-effect files.
import { GRAVITY_AREA_TYPE } from '../../lib/gravityField';
import type { RgbColor } from '../../lib/posteffects';
import type { TrackDocument } from '../../lib/track';
import { getTrackPostEffectResources, type AreaFogPreset } from '../inspector/postEffectResources';
import { formatDistance } from '../visual/environment';

export interface AreaInspectorOption {
  value: number;
  label: string;
}
export interface AreaBloomPreset {
  index: number;
  thresholdAmount: number;
  tintColor: RgbColor;
  blur0Radius: number;
  blur0Intensity: number;
  blur1Radius: number;
  blur1Intensity: number;
}

export interface AreaInspectorResources {
  fogPresets: AreaFogPreset[];
  bloomPresets: AreaBloomPreset[];
}

/** The fields one area type reads, each with the plain-language name it gets in Details. */
export interface AreaInspectorConfig {
  cameraLabel?: string;
  routeLabel?: string;
  enemyLabel?: string;
  setting1Label?: string;
  setting2Label?: string;
  setting1Options?: AreaInspectorOption[];
  setting2Unit?: string;
}

export interface AreaTypeInfo {
  value: number;
  /** Short name for the type picker and the Details header. */
  label: string;
  /** One sentence on what the area does in the game. */
  summary: string;
}

/** Every area type, in the order the picker lists them. */
export const AREA_TYPES: readonly AreaTypeInfo[] = [
  { value: 0, label: 'Camera trigger', summary: 'Switches to its camera while a driver is inside, for replays and the opening pan.' },
  { value: 2, label: 'Fog change', summary: 'Fades to another fog setting while the driver is inside.' },
  { value: 6, label: 'Glow change', summary: 'Fades to another glow (bloom) setting while the driver is inside.' },
  { value: 10, label: 'Fall boundary', summary: 'Drivers who enter it fall out and are put back on the road by Lakitu.' },
  { value: GRAVITY_AREA_TYPE, label: 'Gravity field', summary: 'Gives the space inside its own gravity, so karts drive on walls, ceilings or loops (Retro Rewind).' },
  { value: 3, label: 'Moving water', summary: 'Pushes drivers along a route, like the current in a river.' },
  { value: 4, label: 'CPU redirect', summary: 'Sends computer drivers who get lost here back to a chosen driver route point.' },
  { value: 8, label: 'Object group', summary: 'Marks the objects inside as one group that an unload area can switch off.' },
  { value: 9, label: 'Object unload', summary: 'Switches off an object group while a driver is inside, to save memory.' },
  { value: 7, label: 'Boo zone', summary: 'Where the flying Boos can appear.' },
  { value: 1, label: 'Falling leaves', summary: 'Changes the falling-leaves effect while a driver is inside.' },
  { value: 5, label: 'Minimap control', summary: 'Changes how the minimap is drawn while a driver is inside.' },
];

/** Picker entries for the area type, sorted the way {@link AREA_TYPES} lists them. */
export const areaTypePickerOptions: AreaInspectorOption[] = AREA_TYPES.map(({ value, label }) => ({ value, label }));

export function getAreaTypeInfo(type: number): AreaTypeInfo {
  return AREA_TYPES.find((info) => info.value === type) ?? { value: type, label: `Area type ${type}`, summary: 'An area type this editor does not know. Its settings are under Advanced.' };
}

export const emptyAreaInspectorResources: AreaInspectorResources = { fogPresets: [], bloomPresets: [] };
export function getAreaInspectorResources(track: TrackDocument | null): AreaInspectorResources {
  const resources = getTrackPostEffectResources(track);
  return {
    fogPresets: resources.fogPresets,
    bloomPresets: resources.bloomFiles.map((preset) => ({
      index: preset.index,
      thresholdAmount: preset.data.thresholdAmount,
      tintColor: preset.data.compositeColor.slice(0, 3) as RgbColor,
      blur0Radius: preset.data.blur0Radius,
      blur0Intensity: preset.data.blur0Intensity,
      blur1Radius: preset.data.blur1Radius,
      blur1Intensity: preset.data.blur1Intensity,
    })),
  };
}
export const areaEnvironmentEffectOptions = [
  { value: 0, label: 'Leaves' },
  { value: 1, label: 'Leaves blowing upwards' },
];
export const areaGroupIdOptions = Array.from({ length: 16 }, (_, value) => ({
  value,
  label: `Group ${value}`,
}));

/** "Fog 2, from 45k to 120k": what a fog preset looks like, not its raw bytes. */
export function fogPresetLabel(preset: Pick<AreaFogPreset, 'index' | 'startZ' | 'endZ'>): string {
  return `Fog ${preset.index}, from ${formatDistance(preset.startZ)} to ${formatDistance(preset.endZ)}`;
}

/** "Glow 1, 60% threshold". */
export function bloomPresetLabel(preset: Pick<AreaBloomPreset, 'index' | 'thresholdAmount'>): string {
  return `Glow ${preset.index}, ${Math.round(preset.thresholdAmount * 100)}% threshold`;
}

export function getAreaInspectorConfig(type: number, resources: AreaInspectorResources): AreaInspectorConfig {
  switch (type) {
    case 0:
      return { cameraLabel: 'Camera' };
    case 1:
      return { setting1Label: 'Effect', setting1Options: areaEnvironmentEffectOptions };
    case 2:
      return {
        setting1Label: 'Fog',
        setting1Options: resources.fogPresets.map((preset) => ({ value: preset.index, label: fogPresetLabel(preset) })),
      };
    case 3:
      return { routeLabel: 'Current route', setting1Label: 'Push strength', setting2Label: 'Water speed' };
    case 4:
      return { enemyLabel: 'Send CPUs to' };
    case 6:
      return {
        setting1Label: 'Glow',
        setting1Options: resources.bloomPresets.map((preset) => ({ value: preset.index, label: bloomPresetLabel(preset) })),
        setting2Label: 'Fade time',
        setting2Unit: 'frames',
      };
    case 8:
    case 9:
      return { setting1Label: 'Group', setting1Options: areaGroupIdOptions };
    case 10:
      return { setting1Label: 'First checkpoint', setting2Label: 'Last checkpoint' };
    default:
      return {};
  }
}
