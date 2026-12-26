import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Lists which retail tracks place each object id, for the Content Browser's "Used in" line.
// Usage: node scripts/build-object-usage-db.mjs [path to an extracted Race/Course folder]

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const courseDir = process.argv[2] ?? process.env.MKW_RETAIL_COURSE_DIR ?? 'D:/Games/Wii/mkw-retail-extract/DATA/files/Race/Course';
const outputPath = path.join(repoRoot, 'src/ui/objects/objectUsage.json');

function decodeYaz0(src) {
  const size = src.readUInt32BE(4);
  const dst = Buffer.alloc(size);
  let s = 16;
  let d = 0;
  while (d < size) {
    const code = src[s++];
    for (let bit = 7; bit >= 0 && d < size; bit--) {
      if (code & (1 << bit)) {
        dst[d++] = src[s++];
        continue;
      }
      const b1 = src[s++];
      const b2 = src[s++];
      const distance = (((b1 & 0xf) << 8) | b2) + 1;
      const length = b1 >> 4 === 0 ? src[s++] + 0x12 : (b1 >> 4) + 2;
      for (let i = 0; i < length; i++, d++) dst[d] = dst[d - distance];
    }
  }
  return dst;
}

function findU8File(buf, wanted) {
  const root = buf.readUInt32BE(4);
  const count = buf.readUInt32BE(root + 8);
  const stringBase = root + count * 12;
  for (let i = 0; i < count; i++) {
    const node = root + i * 12;
    if (buf[node] !== 0) continue;
    const nameOffset = stringBase + (buf.readUInt32BE(node) & 0xffffff);
    const end = buf.indexOf(0, nameOffset);
    if (buf.toString('latin1', nameOffset, end) !== wanted) continue;
    const start = buf.readUInt32BE(node + 4);
    return buf.subarray(start, start + buf.readUInt32BE(node + 8));
  }
  return null;
}

function placedObjectIds(kmp) {
  const ids = new Set();
  const sectionCount = kmp.readUInt16BE(8);
  const headerLength = kmp.readUInt16BE(10);
  for (let i = 0; i < sectionCount; i++) {
    const offset = headerLength + kmp.readUInt32BE(0x10 + i * 4);
    if (kmp.toString('latin1', offset, offset + 4) !== 'GOBJ') continue;
    const count = kmp.readUInt16BE(offset + 4);
    for (let j = 0; j < count; j++) ids.add(kmp.readUInt16BE(offset + 8 + j * 0x3c));
  }
  return ids;
}

const usage = {};
const tracks = readdirSync(courseDir)
  .filter((name) => name.endsWith('.szs') && !name.endsWith('_d.szs'))
  .sort();
for (const file of tracks) {
  const kmp = findU8File(decodeYaz0(readFileSync(path.join(courseDir, file))), 'course.kmp');
  if (!kmp) continue;
  const track = file.replace(/\.szs$/, '');
  for (const id of placedObjectIds(kmp)) (usage[id] ??= []).push(track);
}

const lines = Object.entries(usage).map(([id, list]) => `  ${JSON.stringify(id)}: ${JSON.stringify(list)}`);
writeFileSync(outputPath, `{\n${lines.join(',\n')}\n}\n`);
console.log(`Wrote usage for ${Object.keys(usage).length} object ids from ${tracks.length} tracks to ${outputPath}`);
