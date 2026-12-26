import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import ArrayBufferSlice from '../../../vendor/noclip.website/src/ArrayBufferSlice.js';
import { parse as parseBrres } from '../../../vendor/noclip.website/src/rres/brres.js';
import { parseU8 } from '../u8';
import { decodeYaz0 } from '../yaz0';
import { createPlaytestDriverSignals, PlaytestDriverController, type PlaytestDriverPose } from './kartAnimation';
import {
  PACKAGED_PLAYTEST_KARTS,
  parsePlaytestKartDisplay,
  playtestKartArchivePath,
  readPlaytestKartDisplayFiles,
  resolvePlaytestKartModel,
} from './kartAssets';
import { PLAYTEST_CHARACTERS, PLAYTEST_VEHICLES } from './types';

const root = resolve(__dirname, '../../..');

describe('playtest kart assets', () => {
  it('plays Funky Kong’s straight-line motion, steering and wheelie from the bundled bike archive', () => {
    const bytes = new Uint8Array(readFileSync(resolve(root, 'public', playtestKartArchivePath('la_bike-fk'))));
    const driver = parseU8(decodeYaz0(bytes)).find((file) => file.path.endsWith('driver_model.brres'))!.data!;
    const { chr0 } = parseBrres(new ArrayBufferSlice(driver.buffer, driver.byteOffset, driver.byteLength));
    const controller = new PlaytestDriverController();
    controller.setDurations(Object.fromEntries(chr0.map((clip) => [clip.name, clip.duration])));
    const pose: PlaytestDriverPose = { clip: '', frame: 0, fromClip: null, fromFrame: 0, weight: 1, blinkFrame: -1 };
    const s = { ...createPlaytestDriverSignals(), bike: true, insideDrift: true, countdown: false, speed: 60, accelerating: true };
    function advance(frames: number) {
      for (let i = 0; i < frames; i++) controller.step(s, pose);
      expect(chr0.some((clip) => clip.name === pose.clip)).toBe(true);
      return pose;
    }
    expect(advance(20).clip).toBe('drive');
    expect(advance(1).clip).toBe('wait2');
    expect(advance(12).frame).toBeGreaterThan(0);
    s.stickRight = true;
    s.steering = 1;
    expect(advance(15)).toMatchObject({ clip: 'drive', frame: 0 });
    s.stickRight = false;
    s.steering = 0;
    s.wheelie = true;
    expect(advance(15)).toMatchObject({ clip: 'wheelie', frame: 15 });
    controller.reset();
    s.wheelie = false;
    s.countdown = true;
    expect(advance(1)).toMatchObject({ clip: 'wait', frame: 0, fromClip: null });
  });

  it('ships every packaged archive in public/', () => {
    for (const name of PACKAGED_PLAYTEST_KARTS) {
      expect(existsSync(resolve(root, 'public', playtestKartArchivePath(name))), name).toBe(true);
    }
  });

  it('picks the exact retail combination when it is packaged', () => {
    const choice = resolvePlaytestKartModel(PLAYTEST_CHARACTERS.Funky_Kong, PLAYTEST_VEHICLES.Flame_Runner);
    expect(choice).toMatchObject({ name: 'la_bike-fk', exact: true, vehicle: PLAYTEST_VEHICLES.Flame_Runner });
  });

  it('falls back to the same character on a packaged vehicle of the same type', () => {
    const kart = resolvePlaytestKartModel(PLAYTEST_CHARACTERS.Mario, PLAYTEST_VEHICLES.Sprinter);
    expect(kart).toMatchObject({ name: 'mdf_kart-mr', exact: false, character: PLAYTEST_CHARACTERS.Mario });
    const bike = resolvePlaytestKartModel(PLAYTEST_CHARACTERS.Funky_Kong, PLAYTEST_VEHICLES.Mach_Bike);
    expect(bike).toMatchObject({ name: 'la_bike-fk', exact: false });
    const unknown = resolvePlaytestKartModel(PLAYTEST_CHARACTERS.Yoshi, PLAYTEST_VEHICLES.Wild_Wing);
    expect(unknown.name).toBe('lb_kart-fk');
  });

  it('reads seat offsets and part parameters from the bundled Common.szs', () => {
    const common = new Uint8Array(readFileSync(resolve(root, 'public/data/MarioKartWii/Race/Common.szs')));
    const files = readPlaytestKartDisplayFiles(common);
    const bike = parsePlaytestKartDisplay(files, PLAYTEST_CHARACTERS.Funky_Kong, PLAYTEST_VEHICLES.Flame_Runner);
    expect(bike.bike).toBe(true);
    expect(bike.display.length).toBe(44);
    expect(Math.abs(bike.seatY) + Math.abs(bike.seatZ)).toBeGreaterThan(1);
    // Visual wheel speed clamp: max > min.
    expect(bike.display[1]).toBeGreaterThan(bike.display[2]);
    const kart = parsePlaytestKartDisplay(files, PLAYTEST_CHARACTERS.Mario, PLAYTEST_VEHICLES.Standard_Kart_M);
    expect(kart.bike).toBe(false);
    expect(kart.display.length).toBe(84);
    expect(kart.display[1]).toBeGreaterThan(kart.display[2]);
  });
});
