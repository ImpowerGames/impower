import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { performance } from "node:perf_hooks";
import { SparkdownCompiler } from "../../packages/sparkdown/src/compiler/classes/SparkdownCompiler";
import { plainText } from "../../packages/sparkdown/src/display/displayRuns";
import { ProgramStory } from "../../packages/sparkdown/src/program/ProgramStory";
import type { ProgramRoot } from "../../packages/sparkdown/src/program/ProgramRoot";
import { codeWords } from "../../packages/sparkdown/src/program/ProgramChunk";
import { createStoryVm } from "../../packages/sparkdown/src/program/storyVm/StoryVm";
import { copyOut } from "../../packages/sparkdown/src/program/storyVm/storyValues";
import type { Beat, Host, Value } from "../../packages/sparkdown/src/vm";
import { MAIN_URI, configurePlayerCompiler, loadProjectFiles, silenceConsole, stats } from "./benchProject";

interface ProgramBenchConfig {
  project: string;
  candidate: "program-step" | "program-line" | "surface-run";
  samples: number;
  warmup: number;
  json?: string;
}

const config: ProgramBenchConfig = JSON.parse(process.argv[2] ?? "null");
if (!config?.project) throw new Error("run through scripts/bench/engine-bench.mjs");

const SCENE = "MAIN";
const NOOP = () => {};

type Line = [text: string, tags: string[], display: Value[]];

interface Run {
  steps: number;
  lines: Line[];
}

interface Engine {
  canContinue: boolean;
  asyncContinueComplete: boolean;
  stepCount: number;
  currentText: string | null;
  currentTags: string[];
  currentDisplayInstructions: Parameters<typeof copyOut>[0][];
  onError: unknown;
  ResetState(): void;
  ChoosePathString(path: string): void;
  Continue(): unknown;
  ContinueAsync(): void;
}

function candidate(story: Engine, perStep: boolean) {
  story.onError = NOOP;
  const take = (): Line => [
    story.currentText ?? "",
    [...story.currentTags],
    story.currentDisplayInstructions.map(copyOut),
  ];
  return {
    prepare() {
      story.ResetState();
      story.ChoosePathString(SCENE);
    },
    run(): Run {
      const lines: Line[] = [];
      const before = story.stepCount;
      if (perStep) {
        while (story.canContinue) {
          story.ContinueAsync();
          if (story.asyncContinueComplete) lines.push(take());
        }
      } else {
        while (story.canContinue) {
          story.Continue();
          lines.push(take());
        }
      }
      return { steps: story.stepCount - before, lines };
    },
  };
}

const QUIET_HOST: Host = {
  log: NOOP,
  unixTime: () => 0,
  clock: () => 0,
  localOffset: () => 0,
  progress: NOOP,
};

function surfaceCandidate(root: ProgramRoot) {
  const { vm } = createStoryVm(root, QUIET_HOST, { processEscapes: true, collapseWhitespace: true });
  const lineOf = (beat: Beat): Line => [plainText(beat.runs), [...beat.tags], [...beat.display]];
  return {
    prepare() {
      vm.reset();
      vm.start({ kind: "flow", name: SCENE });
    },
    run(): Run {
      const lines: Line[] = [];
      let steps = 0;
      for (;;) {
        const { stop, steps: ran } = vm.run({ history: "skip" });
        steps += ran;
        if (stop.kind === "beat") {
          lines.push(lineOf(stop.beat));
        } else if (stop.kind === "ended") {
          if (stop.last) lines.push(lineOf(stop.last));
          return { steps, lines };
        } else {
          throw new Error(`the surface run stopped at ${stop.kind}`);
        }
      }
    },
  };
}

const instructionsOf = (root: ProgramRoot): number =>
  root
    .flowNamed(SCENE)!
    .arrays.chunks.reduce((n, chunk) => n + codeWords(chunk) / 2, 0);

function main() {
  const realLog = silenceConsole();
  const startFrom = { file: MAIN_URI, line: 0 };
  const drive = config.candidate.split("-")[1];
  const compiler = new SparkdownCompiler();
  configurePlayerCompiler(compiler, loadProjectFiles(config.project), startFrom);
  const cold: any = compiler.compile({ textDocument: { uri: MAIN_URI }, startFrom } as any);
  const program = cold.program;
  if (!program.chunks) throw new Error("the project did not compile");
  const instructions = instructionsOf(program.chunks);
  const bench =
    drive === "run"
      ? surfaceCandidate(program.chunks)
      : candidate(new ProgramStory(program.chunks) as unknown as Engine, drive === "step");
  const totals: number[] = [];
  let last: Run = { steps: 0, lines: [] };
  for (let i = 0; i < config.warmup + config.samples; i++) {
    bench.prepare();
    const t0 = performance.now();
    last = bench.run();
    const t1 = performance.now();
    if (i >= config.warmup) totals.push(t1 - t0);
  }
  const plain = last.lines.filter(([text, , display]) => text !== "" || display.length > 0);
  const report = {
    candidate: config.candidate,
    project: config.project,
    warmup: config.warmup,
    samples: totals.length,
    lines: plain.length,
    displayTables: plain.reduce((n, line) => n + line[2].length, 0),
    steps: last.steps,
    instructions,
    outputDigest: createHash("sha256").update(JSON.stringify(plain)).digest("hex"),
    totalMs: stats(totals),
    microsecondsPerLine: stats(totals.map((t) => (t * 1000) / Math.max(1, plain.length))),
    microsecondsPerStep: stats(totals.map((t) => (t * 1000) / Math.max(1, last.steps))),
  };
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  const f = (n: number, d = 1) => n.toFixed(d).padStart(9);
  realLog(
    [
      `candidate ${report.candidate}: scene ${SCENE}, ${report.lines} lines, ${report.displayTables} display tables, ${report.steps} steps over ${instructions} instructions; ${report.samples} samples after ${report.warmup} warm-up`,
      `  output digest ${report.outputDigest}`,
      `  ${"".padEnd(28)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
      `  ${"scene, top to end (ms)".padEnd(28)} ${f(report.totalMs.min, 2)} ${f(report.totalMs.median, 2)} ${f(report.totalMs.max, 2)}`,
      `  ${"per line (microseconds)".padEnd(28)} ${f(report.microsecondsPerLine.min, 2)} ${f(report.microsecondsPerLine.median, 2)} ${f(report.microsecondsPerLine.max, 2)}`,
      `  ${"per step (microseconds)".padEnd(28)} ${f(report.microsecondsPerStep.min, 3)} ${f(report.microsecondsPerStep.median, 3)} ${f(report.microsecondsPerStep.max, 3)}`,
    ].join("\n"),
  );
}

try {
  main();
  process.exit(0);
} catch (error) {
  process.stdout.write(`program step bench failed: ${(error as Error)?.stack ?? error}\n`);
  process.exit(1);
}
