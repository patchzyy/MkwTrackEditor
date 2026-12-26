import { isMoonviewVehicle } from '../../../lib/kmp';
import {
  audienceFlashSkateOptions,
  audienceFlashWaluigiOptions,
  beltCurveStartSideOptions,
  carBodyColorOptions,
  cataquackColorOptions,
  chairliftModelOptions,
  coinModeOptions,
  crabDirectionOptions,
  directItemOptions,
  driveableRingIdOptions,
  epropellerDirectionOptions,
  itemBoxSettingOptions,
  itemBoxTimingOptions,
  kartTruckTextureOptions,
  miiSpectatorInteractionOptions,
  pylonColorOptions,
  shyGuyColorOptions,
  thwompBehaviorOptions,
  topmanBehaviorOptions,
  truckWagonCollisionOptions,
  twanwanStartModeOptions,
} from '../../objects/objectOptionTables';

/** One per-object setting slot, described by what it means rather than by its slot number. */
export type ObjectSettingField = {
  /** Which of the eight setting slots this reads and writes. */
  index: number;
  label: string;
  unit?: string;
  help?: string;
  /** Technical (ids, overrides): listed under Advanced instead of up front. */
  advanced?: boolean;
} & (
  | { kind: 'number'; signed?: boolean; min?: number }
  | { kind: 'choice'; options: ReadonlyArray<{ value: number; label: string }> }
  /** Checked when the slot holds `on` (default 1); unchecking writes `off` (default 0). */
  | { kind: 'toggle'; on?: number; off?: number }
  /** Fire bars pack a spin direction and speed into one slot. */
  | { kind: 'spinDirection' }
  | { kind: 'spinSpeed' }
);

export interface ObjectSettingBlock {
  /** The object profile title the block belongs to (see objectProfiles). */
  title: string;
  /** Narrows the block to some variants of that object. */
  when?: (id: number) => boolean;
  fields: readonly ObjectSettingField[];
}

/**
 * Every object setting the editor understands, keyed by object profile. Slots no block names
 * are only reachable as raw numbers under Advanced.
 */
export const OBJECT_SETTING_BLOCKS: readonly ObjectSettingBlock[] = [
  ...['Bouncy mushroom', 'Green mushroom'].map((title): ObjectSettingBlock => ({
    title,
    fields: [
      { index: 0, label: 'Appearance', kind: 'choice', options: [{ value: 0, label: 'Light' }, { value: 1, label: 'Dark' }] },
    ],
  })),
  {
    title: 'Bouncy mushroom',
    when: (id) => id === 0x1f5,
    fields: [{ index: 1, label: 'Vertical travel', kind: 'number', signed: true, help: 'Distance the cap travels up from its base. Negative values move it down.' }],
  },
  {
    title: 'Bouncy mushroom',
    when: (id) => id === 0x1f6,
    fields: [{ index: 1, label: 'Maximum tilt', kind: 'number', unit: '°', signed: true }],
  },
  {
    title: 'Bouncy mushroom',
    fields: [
      { index: 2, label: 'Period', kind: 'number', unit: 'frames', help: '60 frames per second. The game uses a minimum of two frames.' },
      { index: 3, label: 'Starting frame', kind: 'number' },
    ],
  },
  {
    title: 'Bouncy mushroom',
    when: (id) => id === 0x1f5,
    fields: [{ index: 4, label: 'Pause at base', kind: 'number', unit: 'frames' }],
  },
  {
    title: 'Rising Water',
    fields: [
      { index: 0, label: 'Rising speed (odd stages)', kind: 'number', signed: true },
      { index: 1, label: 'Stage 5 target height', kind: 'number', signed: true },
      { index: 2, label: 'Stage 1 target height', kind: 'number', signed: true },
      { index: 3, label: 'Stage 2 frame count', kind: 'number' },
      { index: 4, label: 'Stage 3 target height', kind: 'number', signed: true },
      { index: 5, label: 'Stage 4 frame count', kind: 'number' },
      { index: 6, label: 'Rising speed (even stages)', kind: 'number', signed: true },
    ],
  },
  {
    title: 'Splash Trigger',
    fields: [
      { index: 0, label: 'Collision group', kind: 'number', help: 'The collision group whose surface triggers the splash.' },
    ],
  },
  {
    title: 'Enemy Route Controller',
    fields: [
      { index: 0, label: 'Enter', kind: 'toggle' },
      { index: 1, label: 'Time to next controller', kind: 'number' },
      { index: 2, label: 'Controller ID', kind: 'number', advanced: true },
      { index: 3, label: 'Next controller ID', kind: 'number', advanced: true },
      { index: 7, label: 'Enemy route group override', kind: 'number', signed: true, advanced: true },
    ],
  },
  {
    title: 'Topman Manager',
    fields: [
      { index: 0, label: 'Manager ID', kind: 'number', advanced: true },
      { index: 1, label: 'Topmen controlled', kind: 'number', advanced: true },
      { index: 2, label: 'First Topman ID', kind: 'number', advanced: true },
      { index: 3, label: 'Behavior', kind: 'choice', options: topmanBehaviorOptions },
      { index: 4, label: 'Cumulative Topmen count', kind: 'number', advanced: true },
    ],
  },
  {
    title: 'Pole Collision Controller',
    fields: [
      { index: 0, label: 'Wall collision variant', kind: 'number' },
    ],
  },
  {
    title: 'Coin Pickup',
    fields: [
      { index: 0, label: 'Mode', kind: 'choice', options: coinModeOptions },
      { index: 1, label: 'Respawn place', kind: 'number' },
      { index: 2, label: 'Spawn behavior', kind: 'number' },
    ],
  },
  {
    title: 'Direct Item Spawn',
    fields: [
      { index: 0, label: 'Item type', kind: 'choice', options: directItemOptions },
    ],
  },
  {
    title: 'Moving Wall',
    fields: [
      { index: 0, label: 'Start pause', kind: 'number' },
      { index: 1, label: 'End pause', kind: 'number' },
      { index: 2, label: 'Move speed', kind: 'number' },
      { index: 3, label: 'Travel distance', kind: 'number' },
      { index: 4, label: 'Initial delay', kind: 'number' },
    ],
  },
  {
    title: 'Falling Block',
    fields: [
      { index: 1, label: 'Countdown fall time', kind: 'number' },
      { index: 2, label: 'Extra delay', kind: 'number' },
    ],
  },
  {
    title: 'Pianta Spectator',
    fields: [
      { index: 1, label: 'Clap and face player', kind: 'toggle' },
      { index: 2, label: 'Face player distance', kind: 'number' },
      { index: 3, label: 'Clap animation distance', kind: 'number' },
    ],
  },
  {
    title: 'Fireworks',
    fields: [
      { index: 0, label: 'Pop delay', kind: 'number' },
    ],
  },
  {
    title: 'Steam Effect',
    fields: [
      { index: 1, label: 'Start delay', kind: 'number' },
      { index: 2, label: 'Burst length', kind: 'number' },
      { index: 3, label: 'Time between bursts', kind: 'number' },
    ],
  },
  {
    title: 'Bowser Statue',
    fields: [
      { index: 0, label: 'Activation distance', kind: 'number' },
      { index: 1, label: 'Fire behavior', kind: 'choice', options: [{ value: 0, label: 'Decoration' }, { value: 1, label: 'Obstacle' }] },
      { index: 2, label: 'Start delay', kind: 'number' },
    ],
  },
  {
    title: 'Audience Flash',
    when: (id) => id === 0x2d2,
    fields: [
      { index: 0, label: 'Flash variant', kind: 'choice', options: audienceFlashWaluigiOptions },
    ],
  },
  {
    title: 'Audience Flash',
    when: (id) => id === 0x2d4,
    fields: [
      { index: 0, label: 'Flash variant', kind: 'choice', options: audienceFlashSkateOptions },
    ],
  },
  {
    title: 'Lava Bubble',
    fields: [
      { index: 0, label: 'Start speed', kind: 'number' },
      { index: 1, label: 'Flip horizontally', kind: 'toggle' },
    ],
  },
  {
    title: 'Flying Flock',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Flock count', kind: 'number' },
    ],
  },
  {
    title: 'Route Boat',
    fields: [
      { index: 0, label: 'Start speed', kind: 'number' },
    ],
  },
  {
    title: 'Item Box',
    fields: [
      { index: 1, label: 'Player item', kind: 'choice', options: itemBoxSettingOptions },
      { index: 2, label: 'CPU item', kind: 'choice', options: itemBoxSettingOptions },
      { index: 5, label: 'Roulette and respawn', kind: 'choice', options: itemBoxTimingOptions },
    ],
  },
  {
    title: 'Item Box',
    when: (id) => id === 0xc9,
    fields: [
      { index: 0, label: 'Start speed', kind: 'number' },
      { index: 4, label: 'Route start point', kind: 'number', advanced: true },
      { index: 3, label: 'Shadow', kind: 'toggle', on: 0, off: 1 },
    ],
  },
  {
    title: 'Item Box',
    when: (id) => id === 0xd4,
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 4, label: 'Start delay', kind: 'number' },
      { index: 5, label: 'Time between boxes', kind: 'number' },
      { index: 6, label: 'Box count', kind: 'number' },
      { index: 3, label: 'Shadow', kind: 'toggle', on: 0, off: 1 },
    ],
  },
  {
    title: 'Item Box',
    when: (id) => id === 0xd5,
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 4, label: 'Start delay', kind: 'number' },
      { index: 3, label: 'Shadow', kind: 'toggle', on: 0, off: 1 },
    ],
  },
  {
    title: 'Item Box',
    when: (id) => id === 0xee,
    fields: [
      { index: 0, label: 'Cycle time', kind: 'number' },
      { index: 4, label: 'Start delay', kind: 'number' },
      { index: 3, label: 'Shadow', kind: 'toggle', on: 0, off: 1 },
    ],
  },
  {
    title: 'Podoboo',
    fields: [
      { index: 0, label: 'Start delay', kind: 'number', unit: 'frames', help: 'Counted from the moment the race starts.' },
      { index: 1, label: 'Respawn interval', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Landing distance', kind: 'number' },
    ],
  },
  {
    title: 'Volcano Rock',
    fields: [
      { index: 0, label: 'Fireball speed', kind: 'number' },
      { index: 1, label: 'Delay before starting', kind: 'number' },
      { index: 2, label: 'Time between fireballs', kind: 'number' },
      { index: 3, label: 'Time until fire goes out', kind: 'number' },
    ],
  },
  {
    title: 'Goomba',
    fields: [
      { index: 0, label: 'Respawn time', kind: 'number', unit: 'frames' },
      { index: 1, label: 'Walking speed', kind: 'number', signed: true, help: 'GCN Mario Circuit uses 40. Zero stops movement.' },
      { index: 2, label: 'Animation speed', kind: 'number', signed: true, help: '100 plays the walk animation at normal speed. Zero freezes it.' },
    ],
  },
  {
    title: 'Penguin',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
    ],
  },
  {
    title: 'Monty Mole',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Start delay', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Shy Guy',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Color', kind: 'choice', options: shyGuyColorOptions },
    ],
  },
  {
    title: 'Ski Lift',
    fields: [
      { index: 0, label: 'Chairlift model', kind: 'choice', options: chairliftModelOptions },
    ],
  },
  {
    title: 'Shy Guy Obstacle',
    when: (id) => id === 0x0ce,
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Vertical bob strength', kind: 'number' },
    ],
  },
  {
    title: 'Shy Guy Obstacle',
    when: (id) => id === 0x0ea,
    fields: [
      { index: 0, label: 'Source ship route', kind: 'number' },
      { index: 1, label: 'Flight time', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Balloon Hazard',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Max vertical drift', kind: 'number' },
    ],
  },
  {
    title: 'Cataquack',
    fields: [
      { index: 0, label: 'Color', kind: 'choice', options: cataquackColorOptions },
      { index: 1, label: 'Detection distance', kind: 'number' },
    ],
  },
  {
    title: 'Flame Jet',
    when: (id) => id === 0x1fd,
    fields: [
      { index: 0, label: 'Cycle length', kind: 'number', unit: 'frames', help: 'Nine seconds are always added on top.' },
      { index: 1, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Size factor', kind: 'number' },
    ],
  },
  {
    title: 'Flame Jet',
    when: (id) => id === 0x212,
    fields: [
      { index: 0, label: 'Total cycle length', kind: 'number' },
      { index: 1, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Drop height', kind: 'number' },
      { index: 3, label: 'Idle time offset', kind: 'number' },
    ],
  },
  {
    title: 'Flame Jet',
    when: (id) => id === 0x216,
    fields: [
      { index: 0, label: 'Time outside lava', kind: 'number' },
      { index: 1, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Custom time outside lava', kind: 'toggle', help: 'Off uses the default 5 seconds; on uses the time above.' },
    ],
  },
  {
    title: 'Angry Sun',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Start delay', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Quicksand',
    fields: [
      { index: 0, label: 'Thwomp in the middle', kind: 'toggle', on: 0, off: 1 },
      { index: 1, label: 'Sand wave length', kind: 'number' },
      { index: 2, label: 'Wave travel time', kind: 'number' },
    ],
  },
  {
    title: 'Crusher',
    fields: [
      { index: 1, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Sleep time', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Breakable Box',
    when: (id) => id === 0xd3,
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Item reward', kind: 'number' },
      { index: 2, label: 'Reward chance', kind: 'number' },
      { index: 4, label: 'Start delay', kind: 'number' },
      { index: 5, label: 'Time between boxes', kind: 'number' },
      { index: 6, label: 'Maximum boxes', kind: 'number' },
    ],
  },
  {
    title: 'Pokey',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
    ],
  },
  {
    title: 'Swooper',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Next group delay', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Swoops per group', kind: 'number' },
      { index: 3, label: 'Route drift', kind: 'number' },
      { index: 4, label: 'Maximum height', kind: 'number' },
      { index: 5, label: 'Spacing within group', kind: 'number' },
      { index: 6, label: 'Start delay', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Bowser Fireball',
    fields: [
      { index: 0, label: 'Source ship route', kind: 'number' },
      { index: 1, label: 'Flight time', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Chain Chomp',
    when: (id) => id === 0x0eb,
    fields: [
      { index: 0, label: 'Route speed', kind: 'number' },
      { index: 1, label: 'Start mode', kind: 'choice', options: twanwanStartModeOptions },
      { index: 2, label: 'Sine amplitude', kind: 'number' },
      { index: 3, label: 'Sine period', kind: 'number', unit: 'frames' },
      { index: 4, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 5, label: 'Target route start delay', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Chain Chomp',
    when: (id) => !(id === 0x0eb),
    fields: [
      { index: 0, label: 'Chain length', kind: 'number' },
      { index: 5, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 6, label: 'Sleep time', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Thwomp',
    fields: [
      { index: 0, label: 'Route speed', kind: 'number' },
      { index: 1, label: 'Route behavior', kind: 'choice', options: thwompBehaviorOptions },
      { index: 2, label: 'Start delay', kind: 'number', unit: 'frames', help: 'Counted from the moment the race starts.' },
      { index: 3, label: 'Sleep time', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Traffic Vehicle',
    when: isMoonviewVehicle,
    fields: [
      { index: 0, label: 'Route start point', kind: 'number', advanced: true, help: 'Zero starts at the first point.' },
      { index: 1, label: 'Local speed', kind: 'number', signed: true },
      { index: 2, label: 'Highway speed', kind: 'number', signed: true },
    ],
  },
  {
    title: 'Traffic Vehicle',
    when: (id) => id === 0xcc || id === 0xe7 || id === 0xe8 || id === 0x181,
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Acceleration', kind: 'number' },
      { index: 2, label: 'Pause time', kind: 'number' },
    ],
  },
  {
    title: 'Traffic Vehicle',
    when: (id) => id === 0xd0,
    fields: [
      { index: 3, label: 'Truck texture', kind: 'choice', options: kartTruckTextureOptions },
    ],
  },
  {
    title: 'Traffic Vehicle',
    when: (id) => id === 0xd1,
    fields: [
      { index: 3, label: 'Car color', kind: 'choice', options: carBodyColorOptions },
    ],
  },
  {
    title: 'Traffic Vehicle',
    when: (id) => id === 0x19b,
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'Delay before group truck spawns', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Delay before first group spawns', kind: 'number', unit: 'frames' },
      { index: 3, label: 'Collision mode', kind: 'choice', options: truckWagonCollisionOptions },
    ],
  },
  {
    title: 'Moving Platform',
    when: (id) => id === 0x25c,
    fields: [
      { index: 1, label: 'Fast side starts', kind: 'choice', options: beltCurveStartSideOptions },
      { index: 2, label: 'Time until switch', kind: 'number' },
      { index: 3, label: 'Time until switch back', kind: 'number' },
    ],
  },
  {
    title: 'Moving Platform',
    when: (id) => id === 0x25e || id === 0x260,
    fields: [
      { index: 1, label: 'Speed 2', kind: 'number', signed: true, unit: 'units/s' },
      { index: 2, label: 'Time until speed 2', kind: 'number' },
      { index: 3, label: 'Speed 2', kind: 'number', signed: true, unit: 'units/s' },
      { index: 4, label: 'Total time until speed 3', kind: 'number' },
      { index: 5, label: 'Speed 3', kind: 'number', signed: true, unit: 'units/s' },
    ],
  },
  {
    title: 'Cow',
    fields: [
      { index: 0, label: 'Follower count', kind: 'number' },
      { index: 2, label: 'Start delay', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Tumbleweed',
    fields: [
      { index: 1, label: 'Item reward', kind: 'number' },
      { index: 2, label: 'Reward chance', kind: 'number' },
    ],
  },
  {
    title: 'Traffic Cone',
    fields: [
      { index: 0, label: 'Cone color', kind: 'choice', options: pylonColorOptions },
      { index: 5, label: 'Start delay', kind: 'number', unit: 'frames' },
      { index: 6, label: 'Sleep time', kind: 'number', unit: 'frames' },
      { index: 6, label: 'Shoot only once', kind: 'toggle', on: 0, off: 60, help: 'Fires a single time instead of on a loop (a sleep time of 0).' },
    ],
  },
  {
    title: 'Mii Spectator',
    when: (id) => id === 0x2eb || id === 0x2ec,
    fields: [
      { index: 1, label: 'Crowd interaction', kind: 'choice', options: miiSpectatorInteractionOptions },
      { index: 2, label: 'Face player distance', kind: 'number' },
      { index: 3, label: 'Clap animation distance', kind: 'number' },
    ],
  },
  {
    title: 'Wiggler',
    fields: [
      { index: 0, label: 'Primary speed', kind: 'number' },
    ],
  },
  {
    title: 'Wiggler',
    when: (id) => id === 0xf0 || id === 0xf2,
    fields: [
      { index: 1, label: 'Stop time before speed change', kind: 'number', unit: 'frames' },
      { index: 2, label: 'Secondary speed', kind: 'number' },
      { index: 3, label: 'Player trigger point for speed 2', kind: 'number' },
      { index: 4, label: 'Angry speed', kind: 'number' },
      { index: 5, label: 'Player trigger point for angry speed', kind: 'number' },
      { index: 6, label: 'Alternate stop time before angry speed', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Spinner Hazard',
    when: (id) => id === 0x016,
    fields: [
      { index: 0, label: 'Manager ID', kind: 'number', min: 1, advanced: true },
      { index: 1, label: 'Controlled Topmen', kind: 'number', advanced: true },
      { index: 2, label: 'First Topman ID', kind: 'number', advanced: true },
      { index: 3, label: 'Topman behavior', kind: 'choice', options: topmanBehaviorOptions },
    ],
  },
  {
    title: 'Piranha Plant',
    fields: [
      { index: 0, label: 'Idle time between attacks', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Crab',
    fields: [
      { index: 0, label: 'Speed', kind: 'number' },
      { index: 1, label: 'View direction', kind: 'choice', options: crabDirectionOptions },
    ],
  },
  {
    title: 'Driveable Ring',
    fields: [
      { index: 0, label: 'Ring layout', kind: 'choice', options: driveableRingIdOptions },
      { index: 1, label: 'Start shake after', kind: 'number', unit: 's' },
      { index: 2, label: 'Shake duration', kind: 'number', unit: 's' },
      { index: 3, label: 'Fall delay', kind: 'number', unit: 'frames' },
    ],
  },
  {
    title: 'Electric Propeller',
    fields: [
      { index: 0, label: 'Rotations per 12 seconds', kind: 'number', min: 1 },
      { index: 1, label: 'Rotation direction', kind: 'choice', options: epropellerDirectionOptions },
      { index: 7, label: 'Slowdown factor', kind: 'number', help: 'Only read by LE-CODE distributions.' },
    ],
  },
  {
    title: 'Star Gate',
    fields: [
      { index: 0, label: 'Gate number', kind: 'number' },
      { index: 1, label: 'Trigger', kind: 'number' },
      { index: 2, label: 'Airborne shadow', kind: 'choice', options: [{ value: 0, label: 'Normal' }, { value: 1, label: 'Increase shadow height' }] },
    ],
  },
  {
    title: 'Fire Bar',
    when: (id) => id === 0x1a1,
    fields: [
      { index: 0, label: 'Fireball count', kind: 'number' },
      { index: 1, label: 'Spin direction', kind: 'spinDirection' },
      { index: 1, label: 'Spin speed', kind: 'spinSpeed' },
      { index: 2, label: 'Pulsation', kind: 'number' },
      { index: 3, label: 'Radius', kind: 'number' },
    ],
  },
  {
    title: 'Fire Bar',
    when: (id) => id !== 0x1a1,
    fields: [
      { index: 0, label: 'Fireballs per arm', kind: 'number' },
      { index: 1, label: 'Spin direction', kind: 'spinDirection' },
      { index: 1, label: 'Spin speed', kind: 'spinSpeed' },
      { index: 2, label: 'Fireball spacing', kind: 'number' },
      { index: 3, label: 'Number of arms', kind: 'number' },
    ],
  },
];

/** The setting fields that apply to this object, in display order. */
export function objectSettingFields(title: string | undefined, objectId: number | undefined): ObjectSettingField[] {
  if (!title || objectId === undefined) return [];
  return OBJECT_SETTING_BLOCKS.filter((block) => block.title === title && (!block.when || block.when(objectId))).flatMap((block) => block.fields);
}

/** Setting slots that no field explains, so the inspector can keep them out of the way. */
export function unmappedSettingSlots(fields: readonly ObjectSettingField[], slotCount = 8): number[] {
  const mapped = new Set(fields.map((field) => field.index));
  return Array.from({ length: slotCount }, (_, index) => index).filter((index) => !mapped.has(index));
}
