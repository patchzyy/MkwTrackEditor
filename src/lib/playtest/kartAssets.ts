/**
 * Which retail driver + vehicle archive the playtest kart is drawn with, and the per-combination
 * display parameters (seat offset, part pivots) the game keeps in `Race/Common.szs`.
 *
 * Mario Kart Wii ships one archive per character and vehicle, `Race/Kart/<vehicle>-<character>.szs`,
 * holding `driver_model.brres` (the driver skeleton, its textures and every CHR0 the game plays on
 * it) and `kart_model.brres` (body, tires and moving parts as separate MDL0s). The editor packages
 * a curated subset of those archives under `public/data/MarioKartWii/Race/Kart/`
 * (`scripts/build-playtest-kart-assets.mjs`). {@link resolvePlaytestKartModel} picks the exact
 * combination when it is packaged and otherwise the closest packaged one.
 */

import { parseU8 } from '../u8';
import { decodeYaz0, isYaz0 } from '../yaz0';
import { PLAYTEST_CHARACTERS, PLAYTEST_VEHICLES, isPlaytestBike, type PlaytestCharacter, type PlaytestVehicle } from './types';

/** Retail archive suffix per character, indexed by Kinoko's `Character` value. */
export const PLAYTEST_CHARACTER_CODES: Readonly<Record<PlaytestCharacter, string>> = {
  [PLAYTEST_CHARACTERS.Mario]: 'mr',
  [PLAYTEST_CHARACTERS.Baby_Peach]: 'bpc',
  [PLAYTEST_CHARACTERS.Waluigi]: 'wl',
  [PLAYTEST_CHARACTERS.Bowser]: 'kp',
  [PLAYTEST_CHARACTERS.Baby_Daisy]: 'bds',
  [PLAYTEST_CHARACTERS.Dry_Bones]: 'ka',
  [PLAYTEST_CHARACTERS.Baby_Mario]: 'bmr',
  [PLAYTEST_CHARACTERS.Luigi]: 'lg',
  [PLAYTEST_CHARACTERS.Toad]: 'ko',
  [PLAYTEST_CHARACTERS.Donkey_Kong]: 'dk',
  [PLAYTEST_CHARACTERS.Yoshi]: 'ys',
  [PLAYTEST_CHARACTERS.Wario]: 'wr',
  [PLAYTEST_CHARACTERS.Baby_Luigi]: 'blg',
  [PLAYTEST_CHARACTERS.Toadette]: 'kk',
  [PLAYTEST_CHARACTERS.Koopa_Troopa]: 'nk',
  [PLAYTEST_CHARACTERS.Daisy]: 'ds',
  [PLAYTEST_CHARACTERS.Peach]: 'pc',
  [PLAYTEST_CHARACTERS.Birdo]: 'ca',
  [PLAYTEST_CHARACTERS.Diddy_Kong]: 'dd',
  [PLAYTEST_CHARACTERS.King_Boo]: 'kt',
  [PLAYTEST_CHARACTERS.Bowser_Jr]: 'jr',
  [PLAYTEST_CHARACTERS.Dry_Bowser]: 'bk',
  [PLAYTEST_CHARACTERS.Funky_Kong]: 'fk',
  [PLAYTEST_CHARACTERS.Rosalina]: 'rs',
};

/** Retail archive prefix per vehicle, indexed by Kinoko's `Vehicle` value (karts 0..17, bikes 18..35). */
export const PLAYTEST_VEHICLE_STEMS: ReadonlyArray<string> = [
  'sdf_kart', 'mdf_kart', 'ldf_kart', 'sa_kart', 'ma_kart', 'la_kart',
  'sb_kart', 'mb_kart', 'lb_kart', 'sc_kart', 'mc_kart', 'lc_kart',
  'sd_kart', 'md_kart', 'ld_kart', 'se_kart', 'me_kart', 'le_kart',
  'sdf_bike', 'mdf_bike', 'ldf_bike', 'sa_bike', 'ma_bike', 'la_bike',
  'sb_bike', 'mb_bike', 'lb_bike', 'sc_bike', 'mc_bike', 'lc_bike',
  'sd_bike', 'md_bike', 'ld_bike', 'se_bike', 'me_bike', 'le_bike',
];

/**
 * The archives `scripts/build-playtest-kart-assets.mjs` copies into
 * `public/data/MarioKartWii/Race/Kart/`: every character in the start popover with one kart and
 * one bike of their own weight class. Keep the two lists in step.
 */
export const PACKAGED_PLAYTEST_KARTS: ReadonlyArray<string> = [
  'sb_kart-ko', 'sa_bike-ko',
  'sb_kart-blg', 'sa_bike-blg',
  'mdf_kart-mr', 'mdf_bike-mr',
  'mdf_kart-pc', 'mdf_bike-pc',
  'mdf_kart-lg', 'mdf_bike-lg',
  'lb_kart-fk', 'la_bike-fk',
  'lb_kart-kp', 'la_bike-kp',
  'lb_kart-rs', 'la_bike-rs',
];

const PACKAGED = new Set(PACKAGED_PLAYTEST_KARTS);
const DEFAULT_KART = 'lb_kart-fk';
const DEFAULT_BIKE = 'la_bike-fk';

export interface PlaytestKartModelChoice {
  /** Archive name without extension, e.g. `la_bike-fk`. */
  name: string;
  /** Kinoko `Character` / `Vehicle` values of the archive actually used. */
  character: PlaytestCharacter;
  vehicle: PlaytestVehicle;
  /** False when the requested combination is not packaged and a stand-in was picked. */
  exact: boolean;
}

/** Public URL path (relative to the site root) of a packaged archive. */
export function playtestKartArchivePath(name: string): string {
  return `data/MarioKartWii/Race/Kart/${name}.szs`;
}

/**
 * The archive to draw `character` on `vehicle` with: the exact retail combination when it is
 * packaged; otherwise the same character on their packaged kart or bike (matching the vehicle
 * type); otherwise Funky Kong's Flame Flyer / Flame Runner.
 */
export function resolvePlaytestKartModel(character: number, vehicle: number): PlaytestKartModelChoice {
  const bike = isPlaytestBike(vehicle);
  const code = PLAYTEST_CHARACTER_CODES[character as PlaytestCharacter];
  const stem = PLAYTEST_VEHICLE_STEMS[vehicle];
  if (code && stem && PACKAGED.has(`${stem}-${code}`)) {
    return { name: `${stem}-${code}`, character: character as PlaytestCharacter, vehicle: vehicle as PlaytestVehicle, exact: true };
  }
  if (code) {
    const sameType = PACKAGED_PLAYTEST_KARTS.find((name) => name.endsWith(`-${code}`) && name.includes(bike ? '_bike' : '_kart'));
    if (sameType) return choiceFromName(sameType, false);
  }
  return choiceFromName(bike ? DEFAULT_BIKE : DEFAULT_KART, false);
}

function choiceFromName(name: string, exact: boolean): PlaytestKartModelChoice {
  const [stem, code] = name.split('-');
  const vehicle = PLAYTEST_VEHICLE_STEMS.indexOf(stem) as PlaytestVehicle;
  const characterEntry = Object.entries(PLAYTEST_CHARACTER_CODES).find(([, value]) => value === code);
  const character = (characterEntry ? Number(characterEntry[0]) : PLAYTEST_CHARACTERS.Funky_Kong) as PlaytestCharacter;
  return { name, character, vehicle: vehicle >= 0 ? vehicle : PLAYTEST_VEHICLES.Flame_Runner, exact };
}

/**
 * Display parameters for one character + vehicle, from `Race/Common.szs`. All lengths are in game
 * units at kart scale 1.
 */
export interface PlaytestKartDisplay {
  bike: boolean;
  /** Driver seat offset in kart space (`kartDriverDispParam.bin`); the driver is drawn at body x T(0, y, z). */
  seatY: number;
  seatZ: number;
  /**
   * The vehicle's `kartPartsDispParam.bin` (84 floats) or `bikePartsDispParam.bin` (44 floats)
   * row. Float `[1]` / `[2]` clamp the visual wheel speed; the rest place the handlebar,
   * swingarm, suspension arms and shocks (see `kartAnimation.ts`).
   */
  display: Float32Array;
}

const KART_DISP_FLOATS = 0x150 / 4;
const BIKE_DISP_FLOATS = 0xb0 / 4;
const DRIVER_DISP_RECORD = 56;
const DRIVER_DISP_CHARACTERS = 48;

/** The three parameter files the display needs, by name inside `Race/Common.szs`. */
export interface PlaytestKartDisplayFiles {
  kartDriverDispParam?: Uint8Array;
  kartPartsDispParam?: Uint8Array;
  bikePartsDispParam?: Uint8Array;
}

/** Pulls the display parameter files out of a (Yaz0 or raw) `Race/Common.szs`. */
export function readPlaytestKartDisplayFiles(commonArchive: Uint8Array): PlaytestKartDisplayFiles {
  const data = isYaz0(commonArchive) ? decodeYaz0(commonArchive) : commonArchive;
  const files: PlaytestKartDisplayFiles = {};
  for (const entry of parseU8(data)) {
    if (entry.type !== 'file' || !entry.data) continue;
    const name = entry.path.split('/').pop();
    if (name === 'kartDriverDispParam.bin') files.kartDriverDispParam = entry.data;
    else if (name === 'kartPartsDispParam.bin') files.kartPartsDispParam = entry.data;
    else if (name === 'bikePartsDispParam.bin') files.bikePartsDispParam = entry.data;
  }
  return files;
}

/**
 * The display row for `character` on `vehicle`. Missing or short files leave zeros, which the
 * animation treats as "no offset" (the driver sits at the body origin, parts at their pivots).
 */
export function parsePlaytestKartDisplay(files: PlaytestKartDisplayFiles, character: number, vehicle: number): PlaytestKartDisplay {
  const bike = isPlaytestBike(vehicle);
  const display = new Float32Array(bike ? BIKE_DISP_FLOATS : KART_DISP_FLOATS);
  const parts = bike ? files.bikePartsDispParam : files.kartPartsDispParam;
  if (parts) {
    const index = bike ? vehicle - PLAYTEST_VEHICLES.Standard_Bike_S : vehicle;
    const offset = 4 + index * display.length * 4;
    if (offset + display.length * 4 <= parts.length) {
      const view = new DataView(parts.buffer, parts.byteOffset, parts.byteLength);
      for (let i = 0; i < display.length; i++) display[i] = view.getFloat32(offset + i * 4, false);
    }
  }

  let seatY = 0;
  let seatZ = 0;
  const seats = files.kartDriverDispParam;
  if (seats && character >= 0 && character < DRIVER_DISP_CHARACTERS) {
    const offset = 8 + (vehicle * DRIVER_DISP_CHARACTERS + character) * DRIVER_DISP_RECORD;
    if (offset + 8 <= seats.length) {
      const view = new DataView(seats.buffer, seats.byteOffset, seats.byteLength);
      seatY = view.getFloat32(offset, false);
      seatZ = view.getFloat32(offset + 4, false);
    }
  }

  return { bike, seatY: Number.isFinite(seatY) ? seatY : 0, seatZ: Number.isFinite(seatZ) ? seatZ : 0, display };
}
