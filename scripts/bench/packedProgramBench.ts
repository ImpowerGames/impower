import * as fs from "node:fs";
import { performance } from "node:perf_hooks";
import { SparkdownCompiler } from "../../packages/sparkdown/src/compiler/classes/SparkdownCompiler";
import { loadProgram, loadProgramUpdate } from "../../packages/sparkdown/src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../packages/sparkdown/src/program/packProgram";
import { decodePacked } from "../../packages/sparkdown/src/program/packedProgramCodec";
import type { ProgramRoot } from "../../packages/sparkdown/src/program/ProgramRoot";
import { ProgramStory } from "../../packages/sparkdown/src/program/ProgramStory";
import { MAIN_URI, configurePlayerCompiler, loadProjectFiles, silenceConsole, stats } from "./benchProject";

interface PackedBenchConfig {
  project: string;
  line: number;
  word: string;
  options: string[];
  samples: number;
  warmup: number;
  json?: string;
}

const config: PackedBenchConfig = JSON.parse(process.argv[2] ?? "null");
if (!config?.project) throw new Error("run through scripts/bench/preview-bench.mjs --mode packed");

let realLog = console.log;

const WHOLE_SAMPLES = 9;
const MENU_LIMIT = 64;
const SEED = 7;

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0;

function timed<T>(run: () => T): { value: T; ms: number } {
  const t0 = performance.now();
  const value = run();
  return { value, ms: performance.now() - t0 };
}

function transcriptOf(root: ProgramRoot) {
  const story = new ProgramStory(root);
  story.resetSeed = SEED;
  story.ResetState();
  const errors: string[] = [];
  story.onError = (message, type) => {
    errors.push(`${type}: ${message}`);
  };
  const beats: unknown[] = [];
  let menus = 0;
  for (;;) {
    while (story.canContinue) {
      const text = story.Continue() ?? "";
      beats.push([text, [...(story.currentTags ?? [])], story.currentDisplayInstructions.length]);
    }
    const choices = story.currentChoices.map((choice) => choice.text);
    if (choices.length === 0 || menus >= MENU_LIMIT) {
      return { beats, menus, errors, choices };
    }
    beats.push(choices);
    menus += 1;
    story.ChooseChoiceIndex(0);
  }
}

function main() {
  const files = loadProjectFiles(config.project);
  const mainFile = files.find((f) => f.uri === MAIN_URI);
  if (!mainFile) throw new Error(`${config.project} has no main.sd`);
  const line0 = config.line - 1;
  const lineText: string = mainFile.text.split(/\r?\n/)[line0] ?? "";
  const wordAt = lineText.indexOf(config.word);
  if (wordAt < 0) throw new Error(`"${config.word}" is not on line ${config.line}: ${JSON.stringify(lineText)}`);
  let start = wordAt;
  let end = wordAt + config.word.length;
  while (start > 0 && /\w/.test(lineText[start - 1]!)) start--;
  while (end < lineText.length && /\w/.test(lineText[end]!)) end++;
  const token = lineText.slice(start, end);
  const options = config.options.filter((o) => o !== token);
  if (!options.length) throw new Error(`no replacement for ${token}: pass --options`);

  realLog = silenceConsole();
  const compiler = new SparkdownCompiler();
  const startFrom = { file: MAIN_URI, line: line0 };
  configurePlayerCompiler(compiler, files, startFrom);
  const compile = (): ProgramRoot => {
    const root = compiler.compile({ textDocument: { uri: MAIN_URI }, startFrom } as any).program.chunks;
    if (!root) throw new Error("the compile made no program");
    return root;
  };
  let previous = compile();

  const packs = Array.from({ length: WHOLE_SAMPLES }, () => timed(() => packProgram(previous)));
  const packed = packs[0]!.value;
  const loads = Array.from({ length: WHOLE_SAMPLES }, () => timed(() => loadProgram(packed)));
  let loaded = loads[0]!.value;
  const played = transcriptOf(previous);
  const program = {
    bytes: packed.length,
    sections: Object.keys(decodePacked(packed).sections).length,
    packMs: stats(packs.map((p) => p.ms)),
    loadMs: stats(loads.map((l) => l.ms)),
    repacksTheSame: sameBytes(packProgram(loaded), packed),
    beats: played.beats.length,
    menus: played.menus,
    playsTheSame: JSON.stringify(transcriptOf(loaded)) === JSON.stringify(played),
  };

  const samples: { option: string; bytes: number; sections: string[]; produceMs: number; applyMs: number; matchesAFreshPack: boolean }[] = [];
  let version = 1;
  let current = token;
  for (let i = 0; i < config.warmup + config.samples; i++) {
    const option = options[i % options.length]!;
    version += 1;
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start: { line: line0, character: start }, end: { line: line0, character: start + current.length } }, text: option }],
    } as any);
    current = option;
    const root = compile();
    const produced = timed(() => packProgramUpdate(root, previous));
    const before = loaded;
    const applied = timed(() => loadProgramUpdate(before, produced.value));
    loaded = applied.value;
    previous = root;
    if (i < config.warmup) continue;
    samples.push({
      option,
      bytes: produced.value.length,
      sections: Object.keys(decodePacked(produced.value).sections),
      produceMs: produced.ms,
      applyMs: applied.ms,
      matchesAFreshPack: sameBytes(packProgram(loaded), packProgram(root)),
    });
  }

  const report = {
    mode: "packed",
    project: config.project,
    line: config.line,
    lineText,
    token,
    options,
    warmup: config.warmup,
    samples: samples.length,
    program,
    update: {
      bytes: stats(samples.map((s) => s.bytes)),
      produceMs: stats(samples.map((s) => s.produceMs)),
      applyMs: stats(samples.map((s) => s.applyMs)),
      sections: [...new Set(samples.flatMap((s) => s.sections))],
      matchingAFreshPack: samples.filter((s) => s.matchesAFreshPack).length,
    },
    perSample: samples,
  };
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  const row = (label: string, s: { min: number; median: number; max: number }, digits: number) =>
    `  ${label.padEnd(40)} ${s.min.toFixed(digits).padStart(9)} ${s.median.toFixed(digits).padStart(9)} ${s.max.toFixed(digits).padStart(9)}`;
  realLog(
    [
      `mode packed: line ${report.line} ${JSON.stringify(lineText)}, replacing ${token}`,
      `the program: ${program.bytes} bytes in ${program.sections} sections; loaded, it packs to the same bytes: ${program.repacksTheSame}; it plays ${program.beats} beats and ${program.menus} menus to the same transcript as the program read by reference: ${program.playsTheSame}`,
      `updates: ${report.samples} samples after ${report.warmup} warm-up, holding the sections ${report.update.sections.join(", ") || "none"}; applied to the previous program, ${report.update.matchingAFreshPack} of ${report.samples} equal a fresh pack`,
      "",
      `  ${"the whole program".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      row("pack (ms)", program.packMs, 3),
      row("load (ms)", program.loadMs, 3),
      "",
      `  ${"an update for the one-line edit".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      row("bytes", report.update.bytes, 0),
      row("produce (ms)", report.update.produceMs, 3),
      row("apply (ms)", report.update.applyMs, 3),
    ].join("\n"),
  );
  if (!program.repacksTheSame || !program.playsTheSame || report.update.matchingAFreshPack !== report.samples) {
    throw new Error("the packed program did not round-trip");
  }
}

try {
  main();
  process.exit(0);
} catch (error) {
  realLog(`bench failed: ${(error as Error)?.stack ?? error}`);
  process.exit(1);
}
