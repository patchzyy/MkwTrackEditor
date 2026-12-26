#!/usr/bin/env node
/**
 * Copies the retail driver + vehicle archives the playtest kart is drawn with into
 * `public/data/MarioKartWii/Race/Kart/`.
 *
 *   npm run build:playtest-karts
 *   MKW_RETAIL_KART_DIR=D:/.../DATA/files/Race/Kart npm run build:playtest-karts
 *
 * Each `Race/Kart/<vehicle>-<character>.szs` is copied byte for byte (already Yaz0): it holds
 * `driver_model.brres` (driver model + every CHR0/PAT0 the game plays on it), `kart_model.brres`
 * (body, tires, moving parts) and `IKParam.ikp`. Only the full-detail archives are used, not the
 * `_2` / `_4` split-screen variants.
 *
 * The list must match `PACKAGED_PLAYTEST_KARTS` in `src/lib/playtest/kartAssets.ts`
 * (`kartAssets.test.ts` checks that every listed archive exists).
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = process.env.MKW_RETAIL_KART_DIR || 'C:/mkwdiscs/mkwu/DATA/files/Race/Kart';
const OUT_DIR = join(ROOT, 'public/data/MarioKartWii/Race/Kart');

// Every character in the playtest start popover, with one kart and one bike of their weight class.
const ARCHIVES = [
  'sb_kart-ko', 'sa_bike-ko',
  'sb_kart-blg', 'sa_bike-blg',
  'mdf_kart-mr', 'mdf_bike-mr',
  'mdf_kart-pc', 'mdf_bike-pc',
  'mdf_kart-lg', 'mdf_bike-lg',
  'lb_kart-fk', 'la_bike-fk',
  'lb_kart-kp', 'la_bike-kp',
  'lb_kart-rs', 'la_bike-rs',
];

if (!existsSync(SOURCE_DIR)) {
  console.error(`Retail kart folder not found: ${SOURCE_DIR}\nSet MKW_RETAIL_KART_DIR to <extracted disc>/DATA/files/Race/Kart.`);
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
const wanted = new Set(ARCHIVES.map((name) => `${name}.szs`));
for (const stale of readdirSync(OUT_DIR)) {
  if (stale.endsWith('.szs') && !wanted.has(stale)) unlinkSync(join(OUT_DIR, stale));
}

let total = 0;
for (const name of ARCHIVES) {
  const source = join(SOURCE_DIR, `${name}.szs`);
  if (!existsSync(source)) {
    console.error(`Missing ${source}`);
    process.exit(1);
  }
  copyFileSync(source, join(OUT_DIR, `${name}.szs`));
  const size = statSync(source).size;
  total += size;
  console.log(`${name}.szs  ${(size / 1024).toFixed(0)} KiB`);
}
console.log(`${ARCHIVES.length} archives, ${(total / 1024 / 1024).toFixed(2)} MiB -> ${OUT_DIR}`);
