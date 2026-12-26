#!/usr/bin/env node
/**
 * How much of a real Mario Kart Wii material the shader-graph editor can draw as nodes.
 *
 * Decompiles every material of every MDL0 in a corpus of real archives, and for each stage the
 * decompiler had to keep verbatim ("Special step" in the UI) records *why*: which operand the
 * node vocabulary has no source for, or which stage fields a recompile got wrong. The output is
 * a histogram of causes per family (driver / kart / course / object / other) and the raw-stage
 * share per family, which is what says what to build next — and, once built, that it stayed built.
 * It also measures how readable the decompiled graphs are: cards and wires per stage, wires that
 * skip a column, "Value" cards (should be none: literals are typed into the nodes), and overlapping
 * cards at the layout's default sizes and wires running right to left (both must be none; the run
 * fails otherwise).
 *
 * Every material is decompiled together with what the archive's SRT0 / PAT0 / CLR0 files hold for
 * it, so the run also checks the texture-coordinate and animation round trip — the generators,
 * static SRTs, layers and animation entries must all come back exactly (failures must be none; the
 * run fails otherwise) — and counts what the coordinate chains became: plain UV sets (no card),
 * friendly chains (Texture coordinate, Panner, Rotator), chains that needed a keyframed UV
 * animation, raw coordinate sources, flipbooks and animated colours.
 *
 * Headless: no browser, no GPU. Modules load through Vite's SSR pipeline so the TypeScript
 * sources and the `noclip-rust-support` alias resolve exactly as they do in the app.
 *
 * Usage:
 *   node scripts/shader-graph-coverage.mjs                     # the default corpus
 *   node scripts/shader-graph-coverage.mjs --limit 40          # 40 archives per family
 *   node scripts/shader-graph-coverage.mjs --family driver     # one family only
 *   node scripts/shader-graph-coverage.mjs --json out.json     # the full table
 *   node scripts/shader-graph-coverage.mjs --worst 20          # the 20 rawest materials
 *   node scripts/shader-graph-coverage.mjs --family rr6 --limit 1000   # every RetroRewind6 track
 *   node scripts/shader-graph-coverage.mjs --family rr6 --limit 1000 --regenerate
 *       # also: how far an edit moves each SRT0 entry (every template invalidated, recompiled)
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const CHARACTER_DIR = 'C:/Users/patchzy/AppData/Roaming/Dolphin Emulator/Load/RIIVOL2UTION/RRBeta/Character';
const NINTENDO_TRACK_DIR = 'C:/Users/patchzy/AppData/Roaming/Dolphin Emulator/Load/Riivolution/WheelWizard/RRBeta/Tracks';
const CUSTOM_TRACK_DIR = 'D:/Games/Wii/Dolphin-2/RR/RetroRewind6/CT/Tracks';
const RR6_TRACK_DIR = 'C:/Users/patchzy/AppData/Roaming/CT-MKWII/Dolphin/User/Load/Riivolution/WheelWizard/RetroRewind6/Tracks';
const COMMON_ARCHIVE = join(ROOT, 'public/data/MarioKartWii/Race/Common.szs');
const PREVIEW_DUMMIES = join(ROOT, 'public/data/MarioKartWii/Race/PreviewDummies.u8');

/**
 * A family is a bag of archives that were authored by the same kind of tool for the same kind of
 * surface, which is the grain the numbers are actually interesting at: a driver's face and a road
 * fail for completely different reasons.
 */
const FAMILIES = {
  driver: { label: 'driver', dirs: [CHARACTER_DIR], pick: pickDriver },
  kart: { label: 'kart', dirs: [CHARACTER_DIR], pick: pickKart },
  course: { label: 'course', dirs: [NINTENDO_TRACK_DIR, CUSTOM_TRACK_DIR], pick: pickCourse },
  object: { label: 'object', dirs: [], pick: null },
  /** Every archive of every RetroRewind6 track: course models and the object archives beside them. */
  rr6: { label: 'rr6', dirs: [RR6_TRACK_DIR], pick: pickRr6 },
};

function pickRr6(limit) {
  return spread(listFiles(RR6_TRACK_DIR, (name) => name.toLowerCase().endsWith('.szs')), limit).map((path) => ({ path, member: null }));
}

/** Families the default run covers; `rr6` is the animation corpus and is asked for by name. */
const DEFAULT_FAMILIES = ['driver', 'kart', 'course', 'object'];

function parseArgs(argv) {
  const options = { limit: 24, json: null, families: null, worst: 8, quiet: false, regenerate: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--limit') options.limit = Number(argv[++i]);
    else if (arg === '--json') options.json = argv[++i];
    else if (arg === '--family') options.families = (options.families ?? []).concat(argv[++i].split(','));
    else if (arg === '--worst') options.worst = Number(argv[++i]);
    else if (arg === '--quiet') options.quiet = true;
    else if (arg === '--regenerate') options.regenerate = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]);
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function listFiles(dir, filter) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(filter)
    .sort()
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile());
}

/** `Driver/*.brres`, the bare driver models: one MDL0 each, no archive around it. */
function pickDriver(limit) {
  const bare = listFiles(join(CHARACTER_DIR, 'Driver'), (name) => name.toLowerCase().endsWith('.brres'));
  const inSzs = listFiles(CHARACTER_DIR, (name) => name.toLowerCase().endsWith('.szs'));
  return [
    ...bare.slice(0, Math.ceil(limit / 2)).map((path) => ({ path, member: null })),
    ...spread(inSzs, Math.floor(limit / 2)).map((path) => ({ path, member: 'driver_model.brres' })),
  ];
}

/** `kart_model.brres` out of the vehicle+driver archives, plus the standalone `AllKart` ones. */
function pickKart(limit) {
  const inSzs = listFiles(CHARACTER_DIR, (name) => name.toLowerCase().endsWith('.szs'));
  const allKart = listFiles(join(CHARACTER_DIR, 'AllKart'), (name) => name.toLowerCase().endsWith('.szs'));
  return [
    ...spread(inSzs, Math.ceil(limit / 2)).map((path) => ({ path, member: 'kart_model.brres' })),
    ...spread(allKart, Math.floor(limit / 2)).map((path) => ({ path, member: null })),
  ];
}

function pickCourse(limit) {
  const nintendo = listFiles(NINTENDO_TRACK_DIR, (name) => name.toLowerCase().endsWith('.szs'));
  const custom = listFiles(CUSTOM_TRACK_DIR, (name) => name.toLowerCase().endsWith('.szs'));
  return [
    ...spread(nintendo, Math.ceil(limit / 2)).map((path) => ({ path, member: 'course_model.brres' })),
    ...spread(custom, Math.floor(limit / 2)).map((path) => ({ path, member: 'course_model.brres' })),
  ];
}

/** `count` entries spread evenly through a list, so a sample is not just the first alphabetically. */
function spread(list, count) {
  if (list.length <= count) return list;
  const step = list.length / count;
  return Array.from({ length: count }, (_, index) => list[Math.floor(index * step)]);
}

function pad(text, width) {
  const value = String(text);
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function padStart(text, width) {
  const value = String(text);
  return value.length >= width ? value : ' '.repeat(width - value.length) + value;
}

function percent(part, whole) {
  return whole === 0 ? '  —  ' : `${((part / whole) * 100).toFixed(1)}%`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  const server = await createServer({
    root: ROOT,
    configFile: join(ROOT, 'vite.config.ts'),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
  });

  const report = {
    families: {},
    causes: {},
    worst: [],
    archives: 0,
    materials: 0,
    stages: 0,
    rawStages: 0,
    rawMaterials: 0,
    tidy: { nodes: 0, edges: 0, valueNodes: 0, longWires: 0, backwardWires: 0, overlaps: 0 },
    // Lit Material nodes: decompiled graphs whose last stage is "base x lighting" read as Lit.
    lighting: { byFamily: {}, inexact: [] },
    animation: {
      materials: 0, animated: 0, literal: 0, failures: [],
      plain: 0, friendly: 0, keyed: 0, rawSource: 0, absent: 0, panners: 0, rotators: 0, uvAnimations: 0, flipbooks: 0, animatedColors: 0,
      colorWaves: 0, trackWaves: 0, distortions: 0, tiers: {},
    },
    regenerate: { entries: 0, dropped: 0, newLength: 0, buckets: {}, failed: [] },
  };

  try {
    const yaz0 = await server.ssrLoadModule('/src/lib/yaz0.ts');
    const u8 = await server.ssrLoadModule('/src/lib/u8.ts');
    const brresRaw = await server.ssrLoadModule('/src/lib/brres/brresRaw.ts');
    const mdl0Raw = await server.ssrLoadModule('/src/lib/brres/mdl0Raw.ts');
    const codec = await server.ssrLoadModule('/src/lib/gxMaterial/materialCodec.ts');
    const decompile = await server.ssrLoadModule('/src/lib/gxMaterial/decompile.ts');
    const graph = await server.ssrLoadModule('/src/lib/gxMaterial/shaderGraph.ts');
    const layout = await server.ssrLoadModule('/src/lib/gxMaterial/graphLayout.ts');
    const materialAnim = await server.ssrLoadModule('/src/lib/gxMaterial/materialAnim.ts');
    const decompileOutput = await server.ssrLoadModule('/src/lib/gxMaterial/decompileOutput.ts');

    /** A float track's value at a frame, Hermite between keys as NW4R plays it. */
    function sampleTrack(track, frame) {
      if (track.kind === 'constant') return track.value;
      const keys = track.keys;
      if (keys.length === 1 || frame <= keys[0].frame) return keys[0].value;
      for (let index = 1; index < keys.length; index++) {
        if (frame > keys[index].frame) continue;
        const a = keys[index - 1];
        const b = keys[index];
        const span = b.frame - a.frame;
        const t = (frame - a.frame) / span;
        const t2 = t * t;
        const t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * a.value + (t3 - 2 * t2 + t) * span * a.tangent + (-2 * t3 + 3 * t2) * b.value + (t3 - t2) * span * b.tangent;
      }
      return keys[keys.length - 1].value;
    }

    /**
     * What an edit does to a material's SRT0 entries: every template's signature is spoiled, so
     * every chain is regenerated from its parameters against the archive's real timebase, and each
     * entry is compared with the original frame by frame (rotation in turns, the rest in units).
     */
    function measureRegeneration(label, data, archiveName, doc, animations, decompiled) {
      const timebase = materialAnim.describeAnimationTimebase(data, archiveName);
      const spoiled = {
        ...decompiled,
        nodes: decompiled.nodes.map((node) => {
          if (!node.encodingTemplate) return node;
          const template = JSON.parse(JSON.stringify(node.encodingTemplate));
          for (const key of Object.keys(template)) template[key].sig = 'edited';
          return { ...node, encodingTemplate: template };
        }),
      };
      const compiled = graph.compileShaderGraph(spoiled, doc, { animations, timebase });
      const totals = report.regenerate;
      if (!compiled.ok) {
        totals.failed.push(`${label}: ${compiled.diagnostics.find((entry) => entry.severity === 'error')?.message}`);
        return;
      }
      doc.tevStages.forEach((stage, index) => {
        if (stage.texMap === 255) return;
        const before = animations.texSrt[stage.texCoordId];
        const after = compiled.animations.texSrt[compiled.tevStages[index]?.texCoordId ?? -1] ?? null;
        if (!before) return;
        totals.entries += 1;
        if (!after) {
          totals.dropped += 1;
          return;
        }
        if (after.duration !== before.duration) totals.newLength += 1;
        let worst = 0;
        for (const component of ['scaleS', 'scaleT', 'rotation', 'translateS', 'translateT']) {
          const frames = Math.min(before.duration, after.duration);
          for (let frame = 0; frame <= frames; frame++) {
            const delta = Math.abs(sampleTrack(before[component], frame) - sampleTrack(after[component], frame)) / (component === 'rotation' ? 360 : 1);
            worst = Math.max(worst, delta);
          }
        }
        const bucket = worst < 1e-5 ? 'identical' : worst < 0.01 ? 'within 1%' : worst < 0.06 ? 'within 6%' : 'further';
        totals.buckets[bucket] = (totals.buckets[bucket] ?? 0) + 1;
      });
    }

    /**
     * Whether the material reads as a Lit Material node: either the decompiler already lifted it
     * (the tier loop), or `liftLitOutput` would — and then whether that graph compiles back to the
     * material's own stages.
     */
    function measureLitOutput(family, where, doc, animations, decompiled) {
      const bucket = (report.lighting.byFamily[family] ??= { materials: 0, lifted: 0 });
      bucket.materials += 1;
      const output = decompiled.nodes.find((node) => node.type === 'output');
      const lifted = output?.shadingModel === 'lit' ? decompiled : decompileOutput.liftLitOutput(decompiled, doc);
      if (!lifted) return;
      bucket.lifted += 1;
      const compiled = graph.compileShaderGraph(lifted, doc, animations ? { animations } : undefined);
      if (!compiled.ok || JSON.stringify(compiled.tevStages) !== JSON.stringify(doc.tevStages)) report.lighting.inexact.push(where);
    }

    /** Readability of one decompiled graph, at the layout's default card sizes. */
    function measureTidiness(shader) {
      const boxes = new Map(shader.nodes.map((node) => [node.id, { node, ...layout.defaultGraphNodeSize(node) }]));
      report.tidy.nodes += shader.nodes.length;
      report.tidy.edges += shader.edges.length;
      report.tidy.valueNodes += shader.nodes.filter((node) => node.type === 'value').length;
      for (const edge of shader.edges) {
        const from = boxes.get(edge.from.node);
        const to = boxes.get(edge.to.node);
        if (from && to && to.node.x <= from.node.x) report.tidy.backwardWires += 1;
        if (from && to && to.node.x - (from.node.x + from.width) > layout.GRAPH_LAYOUT_COLUMN_GAP + from.width) report.tidy.longWires += 1;
      }
      const cards = [...boxes.values()].filter((box) => box.node.type !== 'comment');
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          const a = cards[i];
          const b = cards[j];
          if (a.node.x < b.node.x + b.width && b.node.x < a.node.x + a.width && a.node.y < b.node.y + b.height && b.node.y < a.node.y + a.height) report.tidy.overlaps += 1;
        }
      }
    }

    /** Every BRRES inside a `.szs`/`.u8`, or the file itself when it already is one. */
    function brresIn(path, member) {
      const bytes = new Uint8Array(readFileSync(path));
      if (path.toLowerCase().endsWith('.brres')) return [{ name: path.split(/[\\/]/).pop(), data: bytes }];
      const raw = bytes[0] === 0x59 && bytes[1] === 0x61 ? yaz0.decodeYaz0(bytes) : bytes;
      let entries;
      try {
        entries = u8.parseU8(raw);
      } catch {
        return [];
      }
      return entries
        .filter((entry) => entry.type === 'file' && entry.path.toLowerCase().endsWith('.brres') && (entry.data?.length ?? 0) > 512)
        .filter((entry) => !member || entry.path.toLowerCase().endsWith(member.toLowerCase()))
        .map((entry) => ({ name: entry.path.split('/').pop(), data: entry.data }));
    }

    function materialsIn(data) {
      const out = [];
      const raw = brresRaw.readBrresRaw(data);
      const models = raw.groups.find((group) => group.name === brresRaw.BRRES_MODELS_GROUP)?.entries ?? [];
      for (const subFile of models) {
        let editor;
        try {
          editor = new mdl0Raw.Mdl0Editor(subFile.data, brresRaw.makeSubFileNameReader(raw, subFile));
        } catch {
          continue;
        }
        if (editor.version !== 0x0b) continue;
        const view = new DataView(editor.data.buffer, editor.data.byteOffset, editor.data.byteLength);
        for (const entry of editor.getDic('material')?.entries ?? []) {
          const size = view.getUint32(entry.offset + codec.MATERIAL_FIELDS.size);
          const tevOffset = entry.offset + view.getUint32(entry.offset + codec.MATERIAL_FIELDS.tevOffset);
          try {
            out.push({
              model: subFile.name,
              material: entry.name,
              doc: codec.decodeMaterialBlock({
                block: editor.data.slice(entry.offset, entry.offset + size),
                tev: editor.data.slice(tevOffset, tevOffset + codec.TEV_BLOCK_SIZE),
                name: entry.name,
                readName: (offset) => editor.readNameAt(entry.offset + offset),
              }),
            });
          } catch {
            // A material this decoder cannot read is not this script's subject.
          }
        }
      }
      return out;
    }

    function bump(family, key, where, count = 1) {
      const bucket = (report.causes[key] ??= { total: 0, byFamily: {}, examples: [] });
      bucket.total += count;
      bucket.byFamily[family] = (bucket.byFamily[family] ?? 0) + count;
      if (where && bucket.examples.length < 3) bucket.examples.push(where);
    }

    function checkArchive(family, label, data, archiveName) {
      const stats = (report.families[family] ??= {
        archives: 0, materials: 0, stages: 0, rawStages: 0, rawMaterials: 0, roundTripFailures: [],
      });
      stats.archives += 1;
      report.archives += 1;
      for (const { model, material, doc } of materialsIn(data)) {
        let animations = null;
        try {
          animations = materialAnim.decodeMaterialAnimations(data, model, material);
        } catch {
          // An archive whose animation files this reader refuses still has a shader to measure.
        }
        const result = decompile.decompileShaderReport(doc, animations ?? undefined);
        measureTidiness(result.graph);
        measureLitOutput(family, `${label}/${model}/${material}`, doc, animations, result.graph);
        if (result.animation) {
          const totals = report.animation;
          totals.materials += 1;
          if ([...animations.texSrt, ...animations.pattern, ...animations.color].some((entry) => entry !== null)) totals.animated += 1;
          if (result.animation.literal) totals.literal += 1;
          for (const key of Object.keys(result.animation.stats)) totals[key] += result.animation.stats[key];
          totals.tiers[result.animation.tier] = (totals.tiers[result.animation.tier] ?? 0) + 1;
          if (result.animation.mismatches.length > 0) totals.failures.push(`${label}/${model}/${material}: ${result.animation.mismatches.join(', ')}`);
          if (options.regenerate) measureRegeneration(`${label}/${model}/${material}`, data, archiveName, doc, animations, result.graph);
        }
        stats.materials += 1;
        stats.stages += result.stages;
        stats.rawStages += result.rawStages;
        report.materials += 1;
        report.stages += result.stages;
        report.rawStages += result.rawStages;
        if (result.rawStages > 0) {
          stats.rawMaterials += 1;
          report.rawMaterials += 1;
          report.worst.push({ family, label, model, material, raw: result.rawStages, stages: result.stages });
        }

        for (const cause of result.causes) {
          const where = `${label} · ${model} · ${material} #${cause.index}`;
          if (cause.kind === 'operand' || cause.kind === 'fallback') {
            const keys = cause.refusals.length > 0
              ? [...new Set(cause.refusals.map((entry) => entry.replace(/^(colour|alpha) [ABCD]: /, (m, side) => `${side} input reads `)))]
              : [cause.kind === 'fallback' ? 'no progress: whole material verbatim' : 'unknown refusal'];
            for (const key of keys) bump(family, key, where);
          } else {
            const keys = cause.fields.length > 0 ? cause.fields : ['(stage count)'];
            for (const key of keys) bump(family, `recompiled differently: ${key}`, `${where} [${cause.details.join(', ')}]`);
          }
        }

        // The promise the editor makes: what it draws recompiles to exactly what the file holds.
        const compiled = graph.compileShaderGraph(result.graph, doc);
        if (!compiled.ok || JSON.stringify(compiled.tevStages) !== JSON.stringify(doc.tevStages)) {
          stats.roundTripFailures.push(`${label}/${model}/${material}`);
        }
      }
    }

    const wanted = options.families ?? DEFAULT_FAMILIES;
    for (const family of wanted) {
      const spec = FAMILIES[family];
      if (!spec) throw new Error(`unknown family: ${family}`);
      const files = family === 'object'
        ? (existsSync(COMMON_ARCHIVE) ? [{ path: COMMON_ARCHIVE, member: null }] : [])
          .concat(existsSync(PREVIEW_DUMMIES) ? [{ path: PREVIEW_DUMMIES, member: null }] : [])
        : spec.pick(options.limit);
      if (files.length === 0) {
        console.warn(`! nothing to read for family "${family}"`);
        continue;
      }
      for (const { path, member } of files) {
        const label = path.split(/[\\/]/).slice(-2).join('/');
        let archives;
        try {
          archives = brresIn(path, member);
        } catch (error) {
          console.warn(`! ${label}: ${error.message}`);
          continue;
        }
        for (const archive of archives) checkArchive(family, `${label}:${archive.name}`, archive.data, archive.name);
      }
      if (!options.quiet) {
        const stats = report.families[family];
        console.log(
          `${pad(family, 8)} ${padStart(stats.archives, 4)} archives  ${padStart(stats.materials, 5)} materials  ` +
          `${padStart(stats.stages, 6)} stages  ${padStart(stats.rawStages, 5)} raw (${percent(stats.rawStages, stats.stages)})`,
        );
      }
    }
  } finally {
    await server.close();
  }

  report.worst.sort((a, b) => b.raw - a.raw || b.stages - a.stages);

  console.log('');
  console.log('='.repeat(88));
  console.log('Raw ("Special step") share per family');
  console.log('');
  console.log(`${pad('family', 10)} ${padStart('archives', 8)} ${padStart('materials', 9)} ${padStart('stages', 7)} ${padStart('raw', 6)} ${padStart('raw %', 7)} ${padStart('mats w/ raw', 12)}`);
  for (const [family, stats] of Object.entries(report.families)) {
    console.log(
      `${pad(family, 10)} ${padStart(stats.archives, 8)} ${padStart(stats.materials, 9)} ${padStart(stats.stages, 7)} ` +
      `${padStart(stats.rawStages, 6)} ${padStart(percent(stats.rawStages, stats.stages), 7)} ${padStart(`${stats.rawMaterials} (${percent(stats.rawMaterials, stats.materials)})`, 12)}`,
    );
  }
  console.log(
    `${pad('ALL', 10)} ${padStart(report.archives, 8)} ${padStart(report.materials, 9)} ${padStart(report.stages, 7)} ` +
    `${padStart(report.rawStages, 6)} ${padStart(percent(report.rawStages, report.stages), 7)} ${padStart(`${report.rawMaterials} (${percent(report.rawMaterials, report.materials)})`, 12)}`,
  );

  const causes = Object.entries(report.causes).sort((a, b) => b[1].total - a[1].total);
  console.log('');
  console.log('Why a stage stayed raw (a stage can have more than one reason)');
  console.log('');
  const width = Math.min(58, Math.max(20, ...causes.map(([key]) => key.length)));
  const familyNames = Object.keys(report.families);
  console.log(`${pad('cause', width)} ${padStart('count', 6)}  ${familyNames.map((name) => padStart(name, 8)).join(' ')}`);
  console.log('-'.repeat(width + 8 + familyNames.length * 9));
  for (const [key, bucket] of causes) {
    console.log(
      `${pad(key.slice(0, width), width)} ${padStart(bucket.total, 6)}  ` +
      familyNames.map((name) => padStart(bucket.byFamily[name] ?? 0, 8)).join(' '),
    );
  }

  const tidy = report.tidy;
  const perStage = (value) => (report.stages === 0 ? '—' : (value / report.stages).toFixed(2));
  console.log('');
  console.log('Graph tidiness (default card sizes)');
  console.log('');
  console.log(`  cards per stage ${perStage(tidy.nodes)}, wires per stage ${perStage(tidy.edges)}`);
  console.log(`  wires that skip a column: ${tidy.longWires} (${percent(tidy.longWires, tidy.edges)} of wires)`);
  console.log(`  "Value" cards: ${tidy.valueNodes}   overlapping cards: ${tidy.overlaps}   wires running right to left: ${tidy.backwardWires}`);

  console.log('');
  console.log('Lit Material nodes (last stage "base x lighting" read as Shading Model: Lit)');
  console.log('');
  for (const [family, bucket] of Object.entries(report.lighting.byFamily)) {
    console.log(`  ${pad(family, 8)} ${padStart(bucket.lifted, 6)} of ${padStart(bucket.materials, 6)} (${percent(bucket.lifted, bucket.materials)})`);
  }
  if (report.lighting.inexact.length === 0) console.log('  Every lifted material compiles back to its own stages.');
  else {
    console.log(`  ${report.lighting.inexact.length} lifted materials did NOT compile back exactly (the decompiler falls back for these):`);
    for (const entry of report.lighting.inexact.slice(0, 10)) console.log(`    ${entry}`);
  }

  const anim = report.animation;
  const chains = anim.plain + anim.friendly + anim.keyed + anim.absent;
  console.log('');
  console.log('Texture coordinates and animations');
  console.log('');
  console.log(`  ${anim.materials} materials decompiled with their animations, ${anim.animated} of them animated`);
  console.log(`  coordinate chains: ${chains}`);
  console.log(`    plain UV set, no card        ${padStart(anim.plain, 6)} (${percent(anim.plain, chains)})`);
  console.log(`    friendly nodes only          ${padStart(anim.friendly, 6)} (${percent(anim.friendly, chains)})  Texture coordinate / Panner / Rotator`);
  console.log(`    needed a UV animation        ${padStart(anim.keyed, 6)} (${percent(anim.keyed, chains)})`);
  console.log(`    generator the stage lacks    ${padStart(anim.absent, 6)} (${percent(anim.absent, chains)})`);
  console.log(`    of which a raw source        ${padStart(anim.rawSource, 6)}`);
  console.log(`  cards: ${anim.panners} Panners, ${anim.rotators} Rotators, ${anim.uvAnimations} UV animations, ${anim.flipbooks} Flipbooks, ${anim.animatedColors} Animated colours`);
  console.log(`  rich tier: ${anim.colorWaves} colour waves, ${anim.trackWaves} motion waves, ${anim.distortions} Distortions; tiers taken ${JSON.stringify(anim.tiers)}`);
  console.log(`  literal fallbacks: ${anim.literal}`);
  if (anim.failures.length === 0) {
    console.log(`  Round trip: every one of ${anim.materials} materials gives back its generators, SRTs, layers and animations exactly.`);
  } else {
    console.log(`  Round trip: ${anim.failures.length} of ${anim.materials} materials FAILED:`);
    for (const entry of anim.failures.slice(0, 20)) console.log(`    ${entry}`);
  }

  if (options.regenerate) {
    const regen = report.regenerate;
    console.log('');
    console.log('What an edit does to an SRT0 entry (every template spoiled, recompiled against the real timebase)');
    console.log('');
    console.log(`  ${regen.entries} entries read by a stage; ${regen.dropped} became the static SRT they showed; ${regen.newLength} got a new length`);
    for (const bucket of ['identical', 'within 1%', 'within 6%', 'further']) console.log(`    ${pad(bucket, 12)} ${padStart(regen.buckets[bucket] ?? 0, 6)}`);
    if (regen.failed.length > 0) console.log(`  ${regen.failed.length} did not compile, e.g. ${regen.failed[0]}`);
  }

  const failures = Object.entries(report.families).flatMap(([family, stats]) =>
    stats.roundTripFailures.map((entry) => `${family}: ${entry}`),
  );
  console.log('');
  if (failures.length === 0) {
    console.log(`Round trip: every one of ${report.materials} materials recompiles byte-exactly.`);
  } else {
    console.log(`Round trip: ${failures.length} of ${report.materials} materials FAILED to recompile exactly:`);
    for (const entry of failures.slice(0, 20)) console.log(`  ${entry}`);
  }

  if (options.worst > 0 && report.worst.length > 0) {
    console.log('');
    console.log(`The ${Math.min(options.worst, report.worst.length)} materials with the most raw stages:`);
    for (const entry of report.worst.slice(0, options.worst)) {
      console.log(`  ${pad(entry.family, 8)} ${entry.raw}/${entry.stages}  ${entry.label} · ${entry.model} · ${entry.material}`);
    }
  }

  if (options.json) {
    writeFileSync(options.json, JSON.stringify(report, null, 2));
    console.log('');
    console.log(`Full table written to ${options.json}`);
  }

  process.exit(failures.length === 0 && anim.failures.length === 0 && tidy.overlaps === 0 && tidy.backwardWires === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
