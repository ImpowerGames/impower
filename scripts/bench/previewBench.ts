import * as fs from "node:fs";
import * as os from "node:os";
import * as v8 from "node:v8";
import { performance } from "node:perf_hooks";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { profile, setRetainProfilerEntries } from "@impower/sparkdown/src/compiler/diagnostics";
import { ParsedObject } from "../../packages/sparkdown/src/inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Game } from "../../packages/spark-engine/src/game/core/classes/Game";
import { assetItemKey } from "../../packages/spark-engine/src/game/modules/assets/types/AssetItem";
import { RouteSearchLog } from "../../packages/spark-web-player/src/main/workers/RouteSearchLog";
import { searchRouteFor } from "../../packages/spark-web-player/src/main/workers/searchRouteTo";
import { routeGameTo } from "../../packages/spark-web-player/src/main/workers/planRouteForSelection";
import { workerBeatOnly, type StandingDisplay } from "../../packages/spark-web-player/src/main/workers/classifyDisplay";
import type { StoredCheckpoint } from "../../packages/spark-engine/src/game/core/classes/CheckpointStore";
import { MAIN_URI, benchSystem, choicesLine, committedReplacements, configurePlayerCompiler, loadProjectFiles, routeChoices, setRouteMarks, silenceConsole, stats, tokenReplacements, type RouteMarks } from "./benchProject";
import { totalLength, uncovered } from "./phaseGaps.mjs";
import { dialogueEditProblem, dialoguePaintProblem, dialogueShown } from "./dialogue-edit.mjs";

interface BenchConfig extends RouteMarks {
  project: string;
  line: number;
  word: string;
  options: string[];
  structural?: { lineText: string; inserted: string; insert: ContentChange; remove: ContentChange };
  dialogue?: { spot: { line: number; start: number; word: string; lineText: string }; words: string[]; opening?: string };
  mode: "preview" | "edit" | "cold" | "select";
  from?: number;
  samples: number;
  warmup: number;
  json?: string;
  gaps?: string;
  noFlowReuse?: boolean;
  heapProbe?: string;
  windows?: string;
  startingValues?: Record<string, Record<string, string>>;
  highPriority?: boolean;
}

interface ContentChange {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  text: string;
}

function writeWindows(file: string, clockOriginUs: number, windows: [number, number][]) {
  const us = (t: number) => clockOriginUs + t * 1000;
  fs.writeFileSync(file, JSON.stringify({ clock: "process.hrtime, microseconds", samples: windows.map(([s, e]) => [[us(s), us(e)]]) }));
}

const config: BenchConfig = JSON.parse(process.argv[2] ?? "null");
if (!config?.project) throw new Error("run through scripts/bench/preview-bench.mjs");
const PROFILER_ID = "bench";

let priorityRefusal: string | undefined;
if (config.highPriority) {
  try {
    os.setPriority(os.constants.priority.PRIORITY_HIGH);
  } catch (error) {
    priorityRefusal = (error as NodeJS.ErrnoException).code ?? String(error);
  }
}
const PRIORITY_NAMES: Record<number, string> = Object.fromEntries(Object.entries(os.constants.priority).map(([name, value]) => [value, name]));
const cpuStats = (a: number[]) => ({ ...stats(a), mean: a.reduce((sum, v) => sum + v, 0) / Math.max(1, a.length) });
const priorityRead = () => {
  const value = os.getPriority();
  const name = PRIORITY_NAMES[value] ?? String(value);
  return priorityRefusal ? `${name} (PRIORITY_HIGH refused: ${priorityRefusal})` : name;
};

type Interval = [number, number];

const cpuNow = () => {
  const used = process.cpuUsage();
  return (used.user + used.system) / 1000;
};

const methodOf = (name: string) => name.split(" ")[1] ?? name;
const cpuStarts = new Map<string, number[]>();
let cpuSums: Record<string, number> = {};
const markWall = performance.mark.bind(performance);
performance.mark = ((name: string, options?: PerformanceMarkOptions) => {
  const at = cpuNow();
  if (name.endsWith(" start")) {
    const phase = name.slice(0, -" start".length);
    const starts = cpuStarts.get(phase);
    if (starts) starts.push(at);
    else cpuStarts.set(phase, [at]);
  } else if (name.endsWith(" end")) {
    const phase = name.slice(0, -" end".length);
    const start = cpuStarts.get(phase)?.pop();
    if (start !== undefined) {
      const method = methodOf(phase);
      cpuSums[method] = (cpuSums[method] ?? 0) + at - start;
    }
  }
  return markWall(name, options);
}) as typeof performance.mark;

function takeMeasures(): { sums: Record<string, number>; cpu: Record<string, number>; intervals: Interval[] } {
  const sums: Record<string, number> = {};
  const intervals: Interval[] = [];
  for (const entry of performance.getEntriesByType("measure")) {
    const method = methodOf(entry.name);
    sums[method] = (sums[method] ?? 0) + entry.duration;
    intervals.push([entry.startTime, entry.startTime + entry.duration]);
  }
  performance.clearMeasures();
  performance.clearMarks();
  const cpu = cpuSums;
  cpuSums = {};
  return { sums, cpu, intervals };
}

class StepClock {
  wall = 0;
  cpu = 0;
  intervals: Interval[] = [];

  reset() {
    this.wall = this.cpu = 0;
    this.intervals = [];
  }

  time<T>(run: () => T): T {
    const t0 = performance.now();
    const c0 = cpuNow();
    try {
      return run();
    } finally {
      const t1 = performance.now();
      this.cpu += cpuNow() - c0;
      this.wall += t1 - t0;
      this.intervals.push([t0, t1]);
    }
  }

  async timeAsync<T>(run: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    const c0 = cpuNow();
    try {
      return await run();
    } finally {
      const t1 = performance.now();
      this.cpu += cpuNow() - c0;
      this.wall += t1 - t0;
      this.intervals.push([t0, t1]);
    }
  }
}

let realLog = console.log;

function pageResult(method: string, params: any): unknown {
  switch (method) {
    case "ui/write-text":
    case "ui/write-image":
      return params.target;
    case "ui/animate":
      return (params.effects ?? []).map((_: unknown, i: number) => i);
    case "assets/load": {
      const keys = (params.items ?? []).map(assetItemKey);
      return { loaded: keys, failed: [], pinned: keys };
    }
    case "audio/load":
      return { outputLatency: 0 };
    case "world/load":
      return params;
    default:
      return undefined;
  }
}

interface TakenPath {
  refused: string | null;
  moved: boolean;
}

class PageSink {
  open = false;
  count = 0;
  bytesOut = 0;
  bytesIn = 0;
  clone = new StepClock();
  outside: Record<string, number> = {};
  unanswered = new Set<string>();
  largest = { method: "", bytes: 0 };
  forbidden = new Set<string>();
  stream: string[] = [];
  bytesByMethod: Record<string, number> = {};

  constructor(readonly forbiddenStrings: () => string[]) {}

  reset() {
    this.count = this.bytesOut = this.bytesIn = 0;
    this.clone.reset();
    this.unanswered.clear();
    this.largest = { method: "", bytes: 0 };
    this.forbidden.clear();
    this.stream = [];
    this.bytesByMethod = {};
  }

  stats() {
    return {
      count: this.count,
      outKB: this.bytesOut / 1024,
      inKB: this.bytesIn / 1024,
      largest: { ...this.largest },
      kbByMethod: Object.fromEntries(Object.entries(this.bytesByMethod).map(([k, b]) => [k, b / 1024])),
      unanswered: [...this.unanswered],
      forbidden: [...this.forbidden],
    };
  }

  connect(game: Game) {
    return game.connect(this.send(game));
  }

  redisplay(game: Game, moved: boolean) {
    return game.redisplay(this.send(game), moved);
  }

  protected send(game: Game) {
    return (sent: any) => {
      if (!this.open) {
        this.outside[sent.method] = (this.outside[sent.method] ?? 0) + 1;
        return;
      }
      const { wire, msg } = this.clone.time(() => {
        const wire = v8.serialize(sent);
        return { wire, msg: v8.deserialize(wire) };
      });
      this.count += 1;
      this.bytesOut += wire.length;
      this.bytesByMethod[msg.method] = (this.bytesByMethod[msg.method] ?? 0) + wire.length;
      if (wire.length > this.largest.bytes) this.largest = { method: msg.method, bytes: wire.length };
      this.inspect(msg, msg.method);
      this.stream.push(JSON.stringify({ method: msg.method, params: msg.params }));
      if (!("id" in msg)) return;
      const result = pageResult(msg.method, msg.params);
      if (result === undefined) this.unanswered.add(msg.method);
      const response = { jsonrpc: "2.0", id: msg.id, method: msg.method, result: result ?? "" };
      queueMicrotask(() => {
        const { back, received } = this.clone.time(() => {
          const back = v8.serialize(response);
          return { back, received: v8.deserialize(back) };
        });
        this.bytesIn += back.length;
        game.connection.receive(received);
      });
    };
  }

  protected inspect(value: any, method: string) {
    let forbiddenStrings: string[] | undefined;
    const walk = (v: any) => {
      if (typeof v === "string") {
        if (v.length > 1024 && (forbiddenStrings ??= this.forbiddenStrings()).includes(v)) this.forbidden.add(`${method}: checkpoint`);
        return;
      }
      if (!v || typeof v !== "object") return;
      for (const [k, child] of Object.entries(v)) {
        if (k === "pathLocations" || k === "compiled" || k === "compiledBuffer" || k === "program") this.forbidden.add(`${method}: ${k}`);
        walk(child);
      }
    };
    walk(value);
  }
}

function probeParsedObjects(): Record<string, unknown> {
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
  gc?.();
  const byClass: Record<string, number> = {};
  for (const line of v8.queryObjects(ParsedObject as any, { format: "summary" }) as string[]) {
    const name = /^[\w$]+/.exec(line)?.[0] ?? "?";
    byClass[name] = (byClass[name] ?? 0) + 1;
  }
  const probe: Record<string, unknown> = {
    heapUsedMB: Math.round(process.memoryUsage().heapUsed / 104857.6) / 10,
    parsedObjects: Object.values(byClass).reduce((a, b) => a + b, 0),
    byClass,
  };
  if (config.heapProbe) {
    fs.writeFileSync(`${config.heapProbe}.parsed.json`, JSON.stringify(probe, null, 2));
    probe.snapshot = v8.writeHeapSnapshot(`${config.heapProbe}.heapsnapshot`);
  }
  return probe;
}

async function coldMain() {
  setRetainProfilerEntries(true);
  const files = loadProjectFiles(config.project);
  const startFrom = { file: MAIN_URI, line: Math.max(0, (config.line ?? 1) - 1) };
  realLog = silenceConsole();
  takeMeasures();
  const samples: { wall: number; phases: Record<string, number> }[] = [];
  const clockOriginUs = Number(process.hrtime.bigint() / 1000n) - performance.now() * 1000;
  const windows: [number, number][] = [];
  let compiler: SparkdownCompiler | undefined;
  for (let i = 0; i < config.warmup + config.samples; i++) {
    compiler = undefined;
    (globalThis as { gc?: () => void }).gc?.();
    takeMeasures();
    const t0 = performance.now();
    compiler = new SparkdownCompiler();
    compiler.profilerId = PROFILER_ID;
    configurePlayerCompiler(compiler, files, startFrom);
    compiler.compile({ textDocument: { uri: MAIN_URI }, startFrom } as any);
    const t1 = performance.now();
    const { sums } = takeMeasures();
    if (i < config.warmup) continue;
    samples.push({ wall: t1 - t0, phases: sums });
    windows.push([t0, t1]);
  }
  if (config.windows) writeWindows(config.windows, clockOriginUs, windows);
  const probe = probeParsedObjects();
  const report = {
    mode: "cold",
    priority: priorityRead(),
    project: config.project,
    warmup: config.warmup,
    samples: samples.length,
    wall: stats(samples.map((s) => s.wall)),
    phases: Object.fromEntries(
      [...new Set(samples.flatMap((s) => Object.keys(s.phases)))].map((k) => [k, stats(samples.map((s) => s.phases[k] ?? 0))]),
    ),
    parsedProbe: probe,
    perSample: samples,
  };
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  const row = (label: string, s: { min: number; median: number; max: number }) =>
    `  ${label.padEnd(40)} ${s.min.toFixed(1).padStart(9)} ${s.median.toFixed(1).padStart(9)} ${s.max.toFixed(1).padStart(9)}`;
  realLog(
    [
      `mode cold: ${report.samples} samples after ${report.warmup} warm-up, a compiler of its own each; process priority ${report.priority}`,
      `after the last: ${probe.heapUsedMB} MB after full collections, ${probe.parsedObjects} parsed objects alive`,
      "",
      `  ${"wall clock (ms)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      row("compile", report.wall),
      "",
      `  ${"profiler phases (ms per sample)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      ...Object.entries(report.phases)
        .sort((a: any, b: any) => b[1].median - a[1].median)
        .filter(([, s]: any) => s.max >= 0.3)
        .map(([k, s]: any) => row(k, s)),
    ].join("\n"),
  );
  void compiler;
}

async function main() {
  if (config.mode === "cold") return coldMain();
  setRetainProfilerEntries(true);
  const files = loadProjectFiles(config.project);
  const mainUri = MAIN_URI;
  const mainFile = files.find((f) => f.uri === mainUri);
  if (!mainFile) throw new Error(`${config.project} has no main.sd`);
  const line0 = config.line - 1;
  const lineText: string = mainFile.text.split(/\r?\n/)[line0] ?? "";
  const structural = config.structural;
  const dialogue = config.dialogue;
  let start = 0;
  let token = "";
  let options: string[] = [];
  const selecting = config.mode === "select";
  if (selecting) {
    options = [lineText];
  } else if (dialogue) {
    if (dialogue.spot.lineText !== lineText) throw new Error(`line ${config.line} changed since the dialogue edit was made for it: ${JSON.stringify(lineText)}`);
    start = dialogue.spot.start;
    token = dialogue.spot.word;
    options = dialogue.words;
  } else if (!structural) {
    ({ start, token, options } = tokenReplacements(lineText, config.line, config.word, config.options));
    if (config.mode !== "preview") options = committedReplacements(token, options);
  } else if (structural.lineText !== lineText) {
    throw new Error(`line ${config.line} changed since the structural edit was made for it: ${JSON.stringify(lineText)}`);
  }
  const documentText = () => compiler.documents.get(mainUri)?.getText();

  realLog = silenceConsole();
  const compiler = new SparkdownCompiler();
  compiler.profilerId = PROFILER_ID;
  const system = { ...benchSystem, composeBeats: true };

  let workerGame: Game | undefined;
  const gameClock = new StepClock();
  const routeClock = new StepClock();
  let routeSteps = 0;
  const updateWorkerGame = (program: any) =>
    gameClock.time(() => {
      if (!workerGame) {
        workerGame = new Game({ program, ...system } as any);
        if (config.startingValues) {
          workerGame.setStartingValues(config.startingValues);
        }
        setRouteMarks(workerGame, config);
      } else {
        workerGame.updateProgram(program);
      }
      return workerGame;
    });
  const setStartFrom = (game: Game, startFrom: { file: string; line: number }) =>
    routeClock.time(() => {
      profile("start", PROFILER_ID, "game/setStartFrom");
      game.setStartFrom(startFrom, "last");
      profile("end", PROFILER_ID, "game/setStartFrom");
    });
  let searched: { to: ProgramAddress; checkpoint?: StoredCheckpoint } | undefined;
  const search = (game: Game, to: ProgramAddress, log: RouteSearchLog) =>
    routeClock.time(() => {
      const checkpoint = searchRouteFor(game, to, log, { profilerId: PROFILER_ID });
      routeSteps = game.plannedRoute?.steps?.length ?? 0;
      searched = { to, checkpoint };
    });
  const routeSearches = new RouteSearchLog();
  const selectSearch = (game: Game, to: ProgramAddress) => search(game, to, routeSearches);
  compiler.addEventListener("compiler/didCompile", (params: any) => {
    routeSearches.forget();
    const game = updateWorkerGame(params.program);
    if (params.program.startFrom) {
      setStartFrom(game, params.program.startFrom);
      const to = game.startAddress;
      if (to != null) {
        search(game, to, routeSearches);
        routeSearches.report(params, to);
      }
    }
  });
  compiler.addEventListener("compiler/didPreviewCompile", (params: any) => {
    const game = updateWorkerGame(params.program);
    setStartFrom(game, params.startFrom);
    const to = game.startAddress;
    if (to != null) {
      const log = new RouteSearchLog();
      search(game, to, log);
      log.report(params, to);
    }
  });

  const startFrom = { file: mainUri, line: selecting ? config.from! - 1 : line0 };
  configurePlayerCompiler(compiler, files, startFrom);
  const firstT0 = performance.now();
  compiler.compile({ textDocument: { uri: mainUri }, startFrom } as any);
  const firstCompile = {
    ms: performance.now() - firstT0,
    planRouteMs: takeMeasures().sums["game/planRoute"] ?? 0,
  };
  const originalText = documentText();

  let lastCheckpoint: (() => string) | undefined;
  const sink = new PageSink(() => (lastCheckpoint ? [lastCheckpoint()] : []));
  const CALLS: string[] = [];
  const loadClock = new StepClock();
  const connectClock = new StepClock();
  const previewClock = new StepClock();
  const prepare = (game: Game, checkpoint: StoredCheckpoint | undefined, speculative: boolean) => {
    game.reportsExecutedLines = !speculative;
    game.markPreviewing(searched?.to);
    game.module.ui.forgetDisplayedImages();
    loadClock.reset();
    loadClock.time(() => {
      if (checkpoint) game.loadCheckpoint(checkpoint);
    });
  };
  const display = async (game: Game, { refused, moved }: TakenPath, line: number) => {
    sink.reset();
    sink.open = true;
    connectClock.reset();
    previewClock.reset();
    await connectClock.timeAsync(() => (refused === null ? sink.redisplay(game, moved) : sink.connect(game)));
    const previewed = await previewClock.timeAsync(async () => {
      const previewed = await game.preview(mainUri, line);
      game.module.ui.sweepReconcile();
      return previewed;
    });
    await new Promise((resolve) => setImmediate(resolve));
    sink.open = false;
    return { previewed };
  };
  let standing: StandingDisplay | undefined;
  const refusalFor = (game: Game, checkpoint: StoredCheckpoint | undefined) => {
    const offered = workerBeatOnly(standing, { game, fresh: false, checkpoint });
    return offered === true ? game.beatOnlyRefusal(searched?.to) : offered;
  };
  const prepareOn = (game: Game, checkpoint: StoredCheckpoint | undefined, speculative: boolean): TakenPath => {
    const refused = refusalFor(game, checkpoint);
    prepare(game, checkpoint, speculative);
    const moved = checkpoint !== undefined && refused === "checkpoint" && loadClock.time(() => game.standsForMoveTo(searched?.to));
    return { refused: moved ? null : refused, moved };
  };
  const showUntimed = async (game: Game, speculative: boolean, line: number) => {
    const checkpoint = searched?.checkpoint;
    lastCheckpoint = () => (checkpoint && game.checkpointJson(checkpoint)) || "";
    await display(game, prepareOn(game, checkpoint, speculative), line);
    standing = { game };
    takeMeasures();
  };
  const acceptsPreview = config.mode === "edit" && !structural && (!dialogue || dialogue.opening != null);
  const residueOf = (game: any) => ({
    state: game.state,
    simulation: game.simulation,
    "system.simulating": game._context.system.simulating ?? null,
    "system.previewing": game._context.system.previewing ?? null,
    previewedAddress: game.previewedAddress ?? null,
  });

  takeMeasures();

  const samples: any[] = [];
  const strayed: string[] = [];
  const heapNow = () => {
    const gc = (globalThis as { gc?: () => void }).gc;
    gc?.();
    gc?.();
    return Math.round(process.memoryUsage().heapUsed / 104857.6) / 10;
  };
  let heapAfterFirst = 0;
  const heapEvery50: number[] = [];
  const clockOriginUs = Number(process.hrtime.bigint() / 1000n) - performance.now() * 1000;
  const gapsBySample: Interval[][] = [];
  const windowsBySample: Interval[] = [];
  let version = 1;
  let current = token;
  let residue: any;
  let lastStream: string[] = [];
  let restoredMatches: boolean | undefined;
  const replaceWord = (from: number, text: string): ContentChange => ({
    range: { start: { line: line0, character: start + from }, end: { line: line0, character: start + current.length } },
    text,
  });
  const keystrokes = dialogue && !dialogue.opening ? dialogue.words.flatMap((word) => [...word].map((key, at) => ({ key, word, typed: word.slice(0, at + 1) }))) : undefined;
  for (let i = 0; i < config.warmup + config.samples; i++) {
    const untimedShown: { opening?: string; suggestion?: string } = {};
    const direction = structural ? (i % 2 === 0 ? "insert" : "remove") : undefined;
    const keystroke = keystrokes?.[i % keystrokes.length];
    const option = direction ?? keystroke?.typed ?? options[i % options.length]!;
    if (dialogue?.opening) {
      version += 1;
      compiler.updateDocument({ textDocument: { uri: mainUri, version }, contentChanges: [replaceWord(0, dialogue.opening)] } as any);
      current = dialogue.opening;
      compiler.compile({ textDocument: { uri: mainUri }, startFrom: { file: mainUri, line: line0 } } as any);
      await showUntimed(workerGame!, false, line0);
      untimedShown.opening = dialogueShown(sink.stream);
    }
    const contentChanges = direction
      ? [structural![direction]]
      : keystroke
        ? [keystroke.typed.length === 1 ? replaceWord(0, keystroke.key) : replaceWord(current.length, keystroke.key)]
      : [{ range: { start: { line: line0, character: start }, end: { line: line0, character: start + current.length } }, text: option }];
    const previewLine = direction === "insert" ? line0 + 1 : line0;
    const startFrom = { file: mainUri, line: previewLine };
    if (selecting) {
      const park = config.from! - 1;
      const game = workerGame!;
      routeGameTo(game, { file: mainUri, line: park }, "last", routeSearches, selectSearch, PROFILER_ID);
      await showUntimed(game, false, park);
    }
    if (acceptsPreview) {
      compiler.previewCompile({ textDocument: { uri: mainUri, version }, contentChanges, root: { uri: mainUri }, startFrom } as any);
      await showUntimed(workerGame!, true, previewLine);
      if (dialogue) untimedShown.suggestion = dialogueShown(sink.stream);
    }
    gameClock.reset();
    routeClock.reset();
    const runsBefore = compiler.chunkStore?.initializerRuns ?? 0;
    if (config.noFlowReuse) (compiler as any)._story.disableFlowReuseNextCompile = true;
    const t0 = performance.now();
    const c0 = cpuNow();
    let selected: { reached: boolean; failure?: unknown } | undefined;
    if (selecting) {
      const to = routeGameTo(workerGame!, startFrom, "last", routeSearches, selectSearch, PROFILER_ID);
      const outcome = routeSearches.outcomeFor(to);
      selected = { reached: Boolean(outcome?.reachedTarget), ...(outcome?.simulationFailure ? { failure: outcome.simulationFailure } : {}) };
    } else if (config.mode === "preview") {
      compiler.previewCompile({ textDocument: { uri: mainUri, version }, contentChanges, root: { uri: mainUri }, startFrom } as any);
    } else {
      version += 1;
      compiler.updateDocument({ textDocument: { uri: mainUri, version }, contentChanges } as any);
      current = option;
      compiler.compile({ textDocument: { uri: mainUri }, startFrom } as any);
    }
    const c1 = cpuNow();
    const t1 = performance.now();
    let edited: { lines: number; restored?: boolean } | undefined;
    if (direction) {
      const text = documentText() ?? "";
      edited = { lines: text.split(/\r?\n/).length };
      if (direction === "remove") restoredMatches = edited.restored = text === originalText;
    }
    const editProblem = dialogue ? dialogueEditProblem(originalText ?? "", documentText() ?? "", dialogue.spot, option) : null;
    const store = compiler.chunkStore;
    const passes = { ...store?.passesLastBuild, initializerRuns: (store?.initializerRuns ?? 0) - runsBefore, fallback: compiler.lastProgramBuild?.unsupported?.construct ?? null };
    const resolver = compiler.programResolver?.passesLastResolve;
    const defineScope = compiler.defineScopeStats ? { ...compiler.defineScopeStats } : undefined;
    const game = workerGame!;
    const before = residueOf(game);
    const checkpoint = searched?.checkpoint;
    let written: string | undefined;
    lastCheckpoint = () => (written ??= (checkpoint && workerGame?.checkpointJson(checkpoint)) || "");
    const speculative = config.mode === "preview";
    const taken = prepareOn(game, checkpoint, speculative);
    standing = undefined;
    const shown = await display(game, taken, previewLine);
    standing = { game };
    const { sums: phases, cpu: cpuPhases, intervals } = takeMeasures();
    const problem = dialogue ? (editProblem ?? dialoguePaintProblem(sink.stream, mainUri, dialogue.spot, keystroke ? { typed: keystroke.typed } : untimedShown)) : null;
    if (problem) strayed.push(problem);
    if (i < config.warmup) continue;
    const gaps = uncovered([t0, t1], [...intervals, ...gameClock.intervals]);
    const route = selecting ? { wall: t1 - t0, cpu: c1 - c0 } : { wall: routeClock.wall, cpu: routeClock.cpu };
    gapsBySample.push(gaps);
    windowsBySample.push([t0, t1]);
    residue = { calls: CALLS, beforeDisplay: before, afterDisplay: residueOf(game), outsideMessages: { ...sink.outside }, previewed: shown.previewed };
    lastStream = sink.stream;
    samples.push({
      option,
      ...(direction ? { direction, previewLine: previewLine + 1, ...edited } : {}),
      ...(keystroke ? { key: keystroke.key, word: keystroke.word } : {}),
      ...(dialogue ? { lineText: documentText()?.split("\n")[line0], ...(problem ? { problem } : {}) } : {}),
      ...(selected ? { selected } : {}),
      path: taken.refused === null ? "beat" : `full: ${taken.refused}`,
      wall: {
        "worker compile, game and route": t1 - t0,
        "(of which compile)": t1 - t0 - gameClock.wall - route.wall,
        "(of which worker game.updateProgram)": gameClock.wall,
        "(of which route)": route.wall,
        "(of which unattributed)": totalLength(gaps),
        "worker game.load": loadClock.wall,
        "worker connect": connectClock.wall,
        "worker preview": previewClock.wall,
        "(of which message clone)": sink.clone.wall,
        "total without the DOM": t1 - t0 + loadClock.wall + sink.clone.wall,
      },
      cpu: {
        "worker compile, game and route": c1 - c0,
        "(of which compile)": c1 - c0 - gameClock.cpu - route.cpu,
        "(of which worker game.updateProgram)": gameClock.cpu,
        "(of which route)": route.cpu,
        "worker game.load": loadClock.cpu,
        "worker connect": connectClock.cpu,
        "worker preview": previewClock.cpu,
        "(of which message clone)": sink.clone.cpu,
        "total without the DOM": c1 - c0 + loadClock.cpu + sink.clone.cpu,
      },
      phases,
      cpuPhases,
      messages: sink.stats(),
      passes,
      ...(resolver ? { resolver } : {}),
      ...(defineScope ? { defineScope } : {}),
    });
    if (i === config.warmup) heapAfterFirst = heapNow();
    else if ((i - config.warmup + 1) % 50 === 0) heapEvery50.push(heapNow());
  }
  if (structural) {
    if ((config.warmup + config.samples) % 2 === 1) {
      version += 1;
      compiler.updateDocument({ textDocument: { uri: mainUri, version }, contentChanges: [structural.remove] } as any);
    }
    restoredMatches = documentText() === originalText;
  }
  if (dialogue) {
    version += 1;
    compiler.updateDocument({ textDocument: { uri: mainUri, version }, contentChanges: [replaceWord(0, token)] } as any);
    restoredMatches = documentText() === originalText;
  }
  const heapAtEnd = heapNow();
  const parsedProbe = config.heapProbe ? probeParsedObjects() : undefined;

  const withMessages = samples.filter((s) => s.messages);
  const last = samples.at(-1)?.messages;
  const report = {
    mode: config.mode,
    project: config.project,
    line: config.line,
    lineText,
    ...(selecting ? { from: config.from, fromText: mainFile.text.split(/\r?\n/)[config.from! - 1] ?? "" } : {}),
    token,
    options,
    ...(acceptsPreview ? { acceptsPreview } : {}),
    ...(structural ? { structural: { inserted: structural.inserted, linesBefore: (originalText ?? "").split("\n").length }, restoredMatches } : {}),
    ...(dialogue ? { dialogue: { form: dialogue.opening ? "accepted" : "typed", ...(dialogue.opening ? { opening: dialogue.opening } : {}) }, restoredMatches } : {}),
    warmup: config.warmup,
    samples: samples.length,
    routeSteps,
    pins: config.pins ?? [],
    played: config.played ?? [],
    choices: routeChoices(workerGame!, workerGame!.plannedRoute),
    firstCompile,
    heapUsedMB: Math.round(process.memoryUsage().heapUsed / 1048576),
    heapAfterFirstSampleMB: heapAfterFirst,
    heapAfterLastSampleMB: heapAtEnd,
    heapEvery50SamplesMB: heapEvery50,
    noFlowReuse: Boolean(config.noFlowReuse),
    priority: priorityRead(),
    ...(parsedProbe ? { parsedProbe } : {}),
    paths: samples.reduce((counts: Record<string, number>, s) => ({ ...counts, [s.path]: (counts[s.path] ?? 0) + 1 }), {}),
    wall: Object.fromEntries(Object.keys(samples[0]?.wall ?? {}).map((k) => [k, stats(samples.map((s) => s.wall[k]))])),
    cpu: Object.fromEntries(Object.keys(samples[0]?.cpu ?? {}).map((k) => [k, cpuStats(samples.map((s) => s.cpu[k]))])),
    phases: Object.fromEntries(
      [...new Set(samples.flatMap((s) => Object.keys(s.phases)))].map((k) => [k, stats(samples.map((s) => s.phases[k] ?? 0))]),
    ),
    cpuPhases: Object.fromEntries(
      [...new Set(samples.flatMap((s) => Object.keys(s.cpuPhases)))].map((k) => [k, cpuStats(samples.map((s) => s.cpuPhases[k] ?? 0))]),
    ),
    messages: withMessages.length
      ? {
          count: stats(withMessages.map((s) => s.messages.count)),
          outKB: stats(withMessages.map((s) => s.messages.outKB)),
          inKB: stats(withMessages.map((s) => s.messages.inKB)),
          largest: last?.largest,
          kbByMethod: last?.kbByMethod,
          unanswered: last?.unanswered,
          forbidden: [...new Set(withMessages.flatMap((s) => s.messages.forbidden))],
        }
      : undefined,
    residue,
    displayStream: lastStream,
    perSample: samples,
  };
  if (config.gaps) {
    const us = (t: number) => clockOriginUs + t * 1000;
    fs.writeFileSync(config.gaps, JSON.stringify({ clock: "process.hrtime, microseconds", samples: gapsBySample.map((gaps) => gaps.map(([s, e]) => [us(s), us(e)])) }));
  }
  if (config.windows) writeWindows(config.windows, clockOriginUs, windowsBySample);
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  printReport(report);
  if (structural && !restoredMatches) throw new Error("the structural removals did not give the document back as it was");
  if (dialogue && !restoredMatches) throw new Error("typing the word back did not give the document back as it was");
  if (strayed.length > 0) throw new Error(`${strayed.length} of ${config.warmup + config.samples} dialogue edits, warm-up included, failed: ${strayed[0]}`);
  const missed = samples.filter((s) => s.selected && !s.selected.reached);
  if (missed.length > 0) throw new Error(`${missed.length} of ${samples.length} selections did not reach line ${config.line}: ${JSON.stringify(missed.map((s) => s.selected))}`);
}

function printReport(report: any) {
  const row = (label: string, s: { min: number; median: number; max: number }) =>
    `  ${label.padEnd(40)} ${s.min.toFixed(1).padStart(9)} ${s.median.toFixed(1).padStart(9)} ${s.max.toFixed(1).padStart(9)}`;
  const s = report.structural;
  const d = report.dialogue;
  const out = [
    d
      ? `mode ${report.mode}, dialogue ${d.form}: line ${report.line} ${JSON.stringify(report.lineText)}, ${
          d.form === "typed"
            ? `${report.options.join(", ")} typed over ${report.token}, one key per sample`
            : `${report.options.join(", ")} accepted after ${d.opening} in place of ${report.token}, each displayed as a speculative preview first, untimed`
        }`
      : s
      ? `mode ${report.mode}, structural: line ${report.line} ${JSON.stringify(report.lineText)}, inserting ${JSON.stringify(s.inserted)} after it and removing it, alternately`
      : report.mode === "select"
        ? `mode select: line ${report.line} ${JSON.stringify(report.lineText)}, selected after the caret stood on line ${report.from} ${JSON.stringify(report.fromText)}`
        : `mode ${report.mode}: line ${report.line} ${JSON.stringify(report.lineText)}, replacing ${report.token}${report.acceptsPreview ? ", each replacement displayed as a speculative preview first, untimed, and then accepted" : ""}`,
    `${report.samples} samples after ${report.warmup} warm-up; route ${report.routeSteps} steps; heap ${report.heapUsedMB} MB; process priority ${report.priority}`,
    `choices of the last route: ${choicesLine(report.choices)}`,
    `first compile and route search, from the top: ${report.firstCompile.ms.toFixed(1)} ms (game/planRoute ${report.firstCompile.planRouteMs.toFixed(1)} ms)`,
    `heap after full collections: ${report.heapAfterFirstSampleMB} MB after the first sample, ${report.heapEvery50SamplesMB.map((mb: number) => `${mb} MB`).join(", ") || "-"} after every 50th, ${report.heapAfterLastSampleMB} MB after the last`,
    ...(report.noFlowReuse ? ["parsed-flow reuse refused on every compile (--no-flow-reuse)"] : []),
    ...(report.parsedProbe ? [`parsed objects alive after the last sample: ${report.parsedProbe.parsedObjects}`] : []),
    `display paths over the samples: ${Object.entries(report.paths ?? {}).map(([path, n]) => `${path} ${n}`).join(", ") || "-"}`,
    ...(s
      ? [
          `structural samples (main.sd had ${s.linesBefore} lines):`,
          ...report.perSample.map(
            (p: any, i: number) =>
              `  ${String(i + 1).padStart(3)} ${p.direction.padEnd(6)} ${p.lines} lines, preview at line ${p.previewLine}, ${p.path}, worker ${p.wall["worker compile, game and route"].toFixed(1)} ms, total without the DOM ${p.wall["total without the DOM"].toFixed(1)} ms${p.restored === false ? ", NOT RESTORED" : ""}`,
          ),
          `restoredMatches: ${report.restoredMatches} (the compiler's document after the run against its text before the first sample; main.sd itself is never written)`,
        ]
      : []),
    ...(d
      ? [
          "dialogue samples:",
          ...report.perSample.map(
            (p: any, i: number) =>
              `  ${String(i + 1).padStart(3)} ${p.key ? `key ${JSON.stringify(p.key)}, ` : ""}${JSON.stringify(p.lineText?.trim())}, ${p.path}, worker ${p.wall["worker compile, game and route"].toFixed(1)} ms, total without the DOM ${p.wall["total without the DOM"].toFixed(1)} ms${p.problem ? `, FAILED: ${p.problem}` : ""}`,
          ),
          `restoredMatches: ${report.restoredMatches} (the compiler's document after the run against its text before the first sample; main.sd itself is never written)`,
        ]
      : []),
    "",
    `  ${"wall clock (ms)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    ...Object.entries(report.wall).map(([k, s]: any) => row(k, s)),
    "",
    `  ${"process CPU time (ms)".padEnd(40)} ${"min".padStart(9)} ${"mean".padStart(9)} ${"max".padStart(9)}`,
    ...Object.entries(report.cpu).map(([k, s]: any) => row(k, { ...s, median: s.mean })),
    "",
    `  ${"profiler phases (ms per sample)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)} ${"cpu mean".padStart(11)}`,
    ...Object.entries(report.phases)
      .sort((a: any, b: any) => b[1].median - a[1].median)
      .filter(([, s]: any) => s.max >= 0.3)
      .map(([k, s]: any) => `${row(k, s)} ${(report.cpuPhases[k]?.mean ?? 0).toFixed(1).padStart(11)}`),
  ];
  const passes = report.perSample?.map((s: any) => s.passes).filter(Boolean);
  if (passes?.length) {
    out.push("", "  chunk store passes, per sample:", ...passes.map((p: any) => `    ${JSON.stringify(p)}`));
  }
  const resolves = report.perSample?.map((s: any) => s.resolver).filter(Boolean);
  if (resolves?.length) {
    out.push("", "  resolver passes, per sample:", ...resolves.map((p: any) => `    ${JSON.stringify(p)}`));
  }
  const scopes = report.perSample?.map((s: any) => s.defineScope).filter(Boolean);
  if (scopes?.length) {
    out.push("", "  define scoping, per sample:", ...scopes.map((p: any) => `    ${JSON.stringify(p)}`));
  }
  const m = report.messages;
  if (m) {
    out.push(
      "",
      `  ${"display messages (cloned)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      row("count", m.count),
      row("KB to the page", m.outKB),
      ...(m.inKB ? [row("KB of answers back", m.inKB)] : []),
      `  largest message: ${m.largest?.method} ${((m.largest?.bytes ?? 0) / 1024).toFixed(1)} KB; by method (KB, last sample):`,
      ...Object.entries(m.kbByMethod ?? {})
        .sort((a: any, b: any) => b[1] - a[1])
        .map(([k, kb]: any) => `    ${k.padEnd(38)} ${kb.toFixed(1).padStart(9)}`),
    );
    if (m.unanswered?.length) out.push(`  requests the sink does not model: ${m.unanswered.join(", ")}`);
    if (m.forbidden) out.push(`  program, checkpoint or path locations in what was cloned: ${m.forbidden.length ? m.forbidden.join("; ") : "none"}`);
  }
  if (report.residue) {
    const r = report.residue;
    out.push(
      "",
      `  engine calls before each display: ${r.calls.join(", ") || "none"}; fields reset by hand: none`,
      `  the route game before the display: ${JSON.stringify(r.beforeDisplay)}`,
      `  after it: ${JSON.stringify(r.afterDisplay)}`,
      `  messages it sent outside a display, over the run: ${JSON.stringify(r.outsideMessages)}; previewed ${r.previewed}`,
    );
  }
  realLog(out.join("\n"));
}

main().then(
  () => process.exit(0),
  (error) => {
    realLog(`bench failed: ${(error as Error)?.stack ?? error}`);
    process.exit(1);
  },
);
