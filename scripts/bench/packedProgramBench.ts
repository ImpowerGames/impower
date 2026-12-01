import * as fs from "node:fs";
import { performance } from "node:perf_hooks";
import { SparkdownCompiler } from "../../packages/sparkdown/src/compiler/classes/SparkdownCompiler";
import { loadProgram, loadProgramUpdate } from "../../packages/sparkdown/src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../packages/sparkdown/src/program/packProgram";
import { decodePacked } from "../../packages/sparkdown/src/program/packedProgramCodec";
import type { ProgramRoot } from "../../packages/sparkdown/src/program/ProgramRoot";
import { ProgramStory } from "../../packages/sparkdown/src/program/ProgramStory";
import { MAIN_URI, configurePlayerCompiler, loadProjectFiles, silenceConsole, stats, tokenReplacements } from "./benchProject";

interface PackedBenchConfig {
  project: string;
  line: number;
  word: string;
  options: string[];
  samples: number;
  warmup: number;
  json?: string;
}

interface Position {
  line: number;
  character: number;
}

interface Change {
  range: { start: Position; end: Position };
  text: string;
}

interface UpdateSample {
  text: string;
  bytes: number;
  sections: string[];
  produceMs: number;
  applyMs: number;
  matchesAFreshPack: boolean;
}

const config: PackedBenchConfig = JSON.parse(process.argv[2] ?? "null");
if (!config?.project) throw new Error("run through scripts/bench/preview-bench.mjs --mode packed");

let realLog = console.log;

const WHOLE_SAMPLES = 9;
const MENU_LIMIT = 64;
const SEED = 7;
const TOP: Position = { line: 0, character: 0 };
const DEFINE_FIELD = '  name = "';
const DEFINE_OPENING = `define packed_bench_probe as character with\n${DEFINE_FIELD}`;
const DEFINE_CLOSING = '"\nend\n';
const DEFINE_VALUE: Position = { line: 1, character: DEFINE_FIELD.length };

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0;

function timed<T>(run: () => T): { value: T; ms: number } {
  const t0 = performance.now();
  const value = run();
  return { value, ms: performance.now() - t0 };
}

function plainValue(value: { value?: unknown; valueObject?: unknown } | null | undefined): unknown {
  return value?.value instanceof Map
    ? [...value.value].map(([key, entry]) => [key, plainValue(entry)])
    : (value?.valueObject ?? null);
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
  const menus: unknown[] = [];
  for (;;) {
    while (story.canContinue) {
      const text = story.Continue() ?? "";
      const tables = story.currentDisplayInstructions.map(plainValue);
      if (text || tables.length > 0) {
        beats.push([text, [...(story.currentTags ?? [])], tables]);
      }
    }
    const choices = story.currentChoices.map((choice) => [choice.index, choice.text, [...(choice.tags ?? [])]]);
    if (choices.length === 0 || menus.length >= MENU_LIMIT) {
      return { beats, menus, errors, waiting: choices };
    }
    menus.push([beats.length, choices]);
    story.ChooseChoiceIndex(0);
  }
}

function summaryOf(samples: UpdateSample[]) {
  return {
    bytes: stats(samples.map((s) => s.bytes)),
    produceMs: stats(samples.map((s) => s.produceMs)),
    applyMs: stats(samples.map((s) => s.applyMs)),
    sections: [...new Set(samples.flatMap((s) => s.sections))],
    matchingAFreshPack: samples.filter((s) => s.matchesAFreshPack).length,
    perSample: samples,
  };
}

function main() {
  const files = loadProjectFiles(config.project);
  const mainFile = files.find((f) => f.uri === MAIN_URI);
  if (!mainFile) throw new Error(`${config.project} has no main.sd`);
  const line0 = config.line - 1;
  const lineText: string = mainFile.text.split(/\r?\n/)[line0] ?? "";
  const { start, token, options } = tokenReplacements(lineText, config.line, config.word, config.options);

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
    menus: played.menus.length,
    playsTheSame: JSON.stringify(transcriptOf(loaded)) === JSON.stringify(played),
  };

  let version = 1;
  const followed: UpdateSample[] = [];
  const updated = (change: Change): UpdateSample => {
    version += 1;
    compiler.updateDocument({ textDocument: { uri: MAIN_URI, version }, contentChanges: [change] } as any);
    const root = compile();
    const produced = timed(() => packProgramUpdate(root, previous));
    const before = loaded;
    const applied = timed(() => loadProgramUpdate(before, produced.value));
    loaded = applied.value;
    previous = root;
    const sample = {
      text: change.text,
      bytes: produced.value.length,
      sections: Object.keys(decodePacked(produced.value).sections),
      produceMs: produced.ms,
      applyMs: applied.ms,
      matchesAFreshPack: sameBytes(packProgram(loaded), packProgram(root)),
    };
    followed.push(sample);
    return sample;
  };
  const sampled = (changeOf: (sample: number) => Change): UpdateSample[] =>
    Array.from({ length: config.warmup + config.samples }, (_, i) => updated(changeOf(i))).slice(config.warmup);

  let current = token;
  const edit = summaryOf(
    sampled((i) => {
      const end = { line: line0, character: start + current.length };
      current = options[i % options.length]!;
      return { range: { start: { line: line0, character: start }, end }, text: current };
    }),
  );
  const shift = summaryOf(
    sampled((i) =>
      i % 2 === 0
        ? { range: { start: TOP, end: TOP }, text: "\n" }
        : { range: { start: TOP, end: { line: 1, character: 0 } }, text: "" },
    ),
  );

  updated({ range: { start: TOP, end: TOP }, text: `${DEFINE_OPENING}0${DEFINE_CLOSING}` });
  let value = "0";
  const define = summaryOf(
    sampled((i) => {
      const end = { line: DEFINE_VALUE.line, character: DEFINE_VALUE.character + value.length };
      value = `${i + 1}`;
      return { range: { start: DEFINE_VALUE, end }, text: value };
    }),
  );

  const report = {
    mode: "packed",
    project: config.project,
    line: config.line,
    lineText,
    token,
    options,
    warmup: config.warmup,
    samples: config.samples,
    program,
    updates: { edit, shift, define },
    followed: {
      updates: followed.length,
      unequalToAFreshPack: followed.filter((update) => !update.matchesAFreshPack).length,
      holdingNothing: followed.filter((update) => update.sections.length === 0).length,
    },
  };
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  const row = (label: string, s: { min: number; median: number; max: number }, digits: number) =>
    `  ${label.padEnd(48)} ${s.min.toFixed(digits).padStart(9)} ${s.median.toFixed(digits).padStart(9)} ${s.max.toFixed(digits).padStart(9)}`;
  const rows = (title: string, update: typeof edit) => [
    "",
    `  ${title.padEnd(48)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    row("bytes", update.bytes, 0),
    row("produce (ms)", update.produceMs, 3),
    row("apply (ms)", update.applyMs, 3),
  ];
  const holding = (update: typeof edit) =>
    `holding the sections ${update.sections.join(", ") || "none"}; applied to the previous program, ${update.matchingAFreshPack} of ${report.samples} equal a fresh pack`;
  realLog(
    [
      `mode packed: line ${report.line} ${JSON.stringify(lineText)}, replacing ${token}`,
      `the program: ${program.bytes} bytes in ${program.sections} sections; loaded, it packs to the same bytes: ${program.repacksTheSame}; it plays ${program.beats} beats and ${program.menus} menus to the same transcript as the program read by reference: ${program.playsTheSame}`,
      `updates: ${report.samples} samples of each edit after ${report.warmup} warm-up; of the ${report.followed.updates} made, warm-ups included, ${report.followed.unequalToAFreshPack} differ from a fresh pack and ${report.followed.holdingNothing} hold nothing`,
      `the one-line edit: ${holding(edit)}`,
      `a line added above the script and taken out again: ${holding(shift)}`,
      `a define added above the script, its value edited: ${holding(define)}`,
      "",
      `  ${"the whole program".padEnd(48)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      row("pack (ms)", program.packMs, 3),
      row("load (ms)", program.loadMs, 3),
      ...rows("an update for the one-line edit", edit),
      ...rows("an update for a line added above the script", shift),
      ...rows("an update for an edited define", define),
    ].join("\n"),
  );
  const { unequalToAFreshPack, holdingNothing } = report.followed;
  if (!program.repacksTheSame || !program.playsTheSame || unequalToAFreshPack > 0) {
    throw new Error("the packed program did not round-trip");
  }
  if (holdingNothing > 0) {
    throw new Error(`${holdingNothing} of the edits changed nothing in the program, so their updates time nothing`);
  }
}

try {
  main();
  process.exit(0);
} catch (error) {
  realLog(`bench failed: ${(error as Error)?.stack ?? error}`);
  process.exit(1);
}
