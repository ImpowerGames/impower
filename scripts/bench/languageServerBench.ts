import * as fs from "node:fs";
import { performance } from "node:perf_hooks";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { FLOW_RUNS } from "@impower/sparkdown/src/compiler/diagnostics";
import { setRetainProfilerEntries } from "@impower/sparkdown/src/compiler/diagnostics";
import { ProgramTransportEncoder } from "../../packages/sparkdown/src/workspace/utils/programTransport";
import { DEFAULT_DESCRIPTION_DEFINITIONS } from "../../packages/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "../../packages/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "../../packages/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { MAIN_URI, committedReplacements, loadProjectFiles, silenceConsole, stats } from "./benchProject";
import { newTypeChecks, timeTypeCheck, typeCheckLines, type TypeCheckTimes } from "./typeCheckPhases";

interface BenchConfig {
  project: string;
  file: string;
  line: number;
  word: string;
  options: string[];
  samples: number;
  warmup: number;
  json?: string;
  analysisWorker: string;
}

const config: BenchConfig = JSON.parse(process.argv[2] ?? "null");
if (!config?.project) throw new Error("run through scripts/bench/language-server-bench.mjs");
const PROFILER_ID = "bench";

function takeMeasures(): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const entry of performance.getEntriesByType("measure")) {
    const method = entry.name.split(" ")[1] ?? entry.name;
    sums[method] = (sums[method] ?? 0) + entry.duration;
  }
  performance.clearMeasures();
  performance.clearMarks();
  return sums;
}

function stable(value: unknown): string {
  const walk = (v: any): any => {
    if (v && typeof v === "object") {
      if (Array.isArray(v)) return v.map(walk);
      const out: Record<string, any> = {};
      for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

const diagnosticsOf = (program: SparkProgram): string[] =>
  Object.keys(program.diagnostics ?? {})
    .sort()
    .flatMap((uri) => (program.diagnostics![uri] ?? []).map((d) => `${uri.replace("file:///local/", "")} ${stable(d)}`));

const evaluatedWork = (reading: SparkdownCompiler["validationWorkStats"]): Record<string, string> =>
  Object.fromEntries(
    Object.entries(reading)
      .filter(([, work]) => work.evaluated > 0)
      .map(([name, work]) => [name, `${work.evaluated} of ${work.evaluated + work.reused} ${work.unit}`]),
  );

const flowRunsOf = (reading: SparkdownCompiler["validationWorkStats"]) => {
  const work = reading[FLOW_RUNS];
  return { constructed: work?.evaluated ?? 0, reused: work?.reused ?? 0 };
};

let realLog = console.log;

async function main() {
  setRetainProfilerEntries(true);
  const files = loadProjectFiles(config.project);
  const mainUri = MAIN_URI;
  if (!files.some((f) => f.uri === mainUri)) throw new Error(`${config.project} has no main.sd`);
  const editUri = "file:///local/" + config.file;
  const editFile = files.find((f) => f.uri === editUri);
  if (!editFile || typeof editFile.text !== "string") throw new Error(`${config.project} has no script ${config.file}`);
  const line0 = config.line - 1;
  const lineText: string = editFile.text.split(/\r?\n/)[line0] ?? "";
  const wordAt = lineText.indexOf(config.word);
  if (wordAt < 0) throw new Error(`"${config.word}" is not on line ${config.line}: ${JSON.stringify(lineText)}`);
  let start = wordAt;
  let end = wordAt + config.word.length;
  while (start > 0 && /\w/.test(lineText[start - 1]!)) start--;
  while (end < lineText.length && /\w/.test(lineText[end]!)) end++;
  const token = lineText.slice(start, end);
  const options = committedReplacements(token, [...new Set(config.options)].filter((o) => o !== token));
  if (!options.length) throw new Error(`no replacement for ${token}: pass --options`);

  realLog = silenceConsole();
  const compiler = new SparkdownCompiler();
  compiler.profilerId = PROFILER_ID;
  const startFrom = { file: editUri, line: line0 };
  compiler.configure({
    files,
    definitions: {
      optionals: DEFAULT_OPTIONAL_DEFINITIONS,
      schemas: DEFAULT_SCHEMA_DEFINITIONS,
      descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
    },
    workspace: "file:///local",
    stripImageData: true,
    startFrom,
  } as any);
  const transport = new ProgramTransportEncoder();
  const checks = newTypeChecks(config.analysisWorker);
  const timeAfter = (program: SparkProgram, compile: { ms: number; end: number }, encoded?: () => void) =>
    timeTypeCheck(checks, compiler.validation.typeCheckRequest(program), compile, {
      label: "transport encode",
      run: () => {
        transport.encode(program);
        encoded?.();
      },
    });
  const coldStart = performance.now();
  const cold = compiler.compile({ textDocument: { uri: mainUri }, startFrom } as any).program;
  const coldEnd = performance.now();
  const coldTypeCheck = await timeAfter(cold, { ms: coldEnd - coldStart, end: coldEnd });
  const coldDiagnostics = diagnosticsOf(cold).length;
  const coldWork = evaluatedWork(compiler.validationWorkStats);
  const fallback = compiler.lastProgramBuild?.unsupported?.construct ?? null;
  takeMeasures();

  const samples: any[] = [];
  let version = 1;
  let current = token;
  for (let i = 0; i < config.warmup + config.samples; i++) {
    const option = options[i % options.length]!;
    const contentChanges = [{ range: { start: { line: line0, character: start }, end: { line: line0, character: start + current.length } }, text: option }];
    const runsBefore = compiler.chunkStore?.initializerRuns ?? 0;
    version += 1;
    const cpu0 = process.cpuUsage();
    const t0 = performance.now();
    compiler.updateDocument({ textDocument: { uri: editUri, version }, contentChanges } as any);
    current = option;
    const program = compiler.compile({ textDocument: { uri: mainUri }, startFrom } as any).program;
    const t1 = performance.now();
    let cpu = { user: 0, system: 0 };
    const typeCheck = await timeAfter(program, { ms: t1 - t0, end: t1 }, () => {
      cpu = process.cpuUsage(cpu0);
    });
    const encode = typeCheck.phases["transport encode"]!;
    const phases = takeMeasures();
    if (i < config.warmup) continue;
    samples.push({
      option,
      wall: { compile: t1 - t0, "transport encode": encode, together: t1 - t0 + encode },
      cpu: { user: cpu.user / 1000, system: cpu.system / 1000, total: (cpu.user + cpu.system) / 1000 },
      phases,
      typeCheck,
      passes: {
        initializerRuns: (compiler.chunkStore?.initializerRuns ?? 0) - runsBefore,
        emitted: compiler.chunkStore?.emittedLastBuild,
        fallback: compiler.lastProgramBuild?.unsupported?.construct ?? null,
      },
      work: evaluatedWork(compiler.validationWorkStats),
      flowRuns: flowRunsOf(compiler.validationWorkStats),
      compare: { ...compiler.validationRunner.lastRun.compare },
    });
  }
  const report = {
    project: config.project,
    file: config.file,
    line: config.line,
    lineText,
    token,
    fallback,
    warmup: config.warmup,
    samples: samples.length,
    diagnostics: coldDiagnostics,
    coldTypeCheck,
    coldWork,
    compare: stats(samples.map((s) => s.compare.ms)),
    comparedReads: stats(samples.map((s) => s.compare.reads)),
    flowRuns: {
      constructed: stats(samples.map((s) => s.flowRuns.constructed)),
      reused: stats(samples.map((s) => s.flowRuns.reused)),
    },
    wall: Object.fromEntries(Object.keys(samples[0]?.wall ?? {}).map((k) => [k, stats(samples.map((s) => s.wall[k]))])),
    cpu: Object.fromEntries(Object.keys(samples[0]?.cpu ?? {}).map((k) => [k, stats(samples.map((s) => s.cpu[k]))])),
    cpuMean: Object.fromEntries(Object.keys(samples[0]?.cpu ?? {}).map((k) => [k, samples.reduce((sum, s) => sum + s.cpu[k], 0) / samples.length])),
    wallMean: samples.reduce((sum, s) => sum + s.wall.together, 0) / samples.length,
    phases: Object.fromEntries(
      [...new Set(samples.flatMap((s) => Object.keys(s.phases)))].map((k) => [k, stats(samples.map((s) => s.phases[k] ?? 0))]),
    ),
    perSample: samples,
  };
  if (config.json) fs.writeFileSync(config.json, JSON.stringify(report, null, 2));
  printReport(report);
}

function printReport(report: any) {
  const row = (label: string, s: { min: number; median: number; max: number }) =>
    `  ${label.padEnd(40)} ${s.min.toFixed(1).padStart(9)} ${s.median.toFixed(1).padStart(9)} ${s.max.toFixed(1).padStart(9)}`;
  const out = [
    `language server compile: ${report.file} line ${report.line} ${JSON.stringify(report.lineText)}, replacing ${report.token}`,
    `${report.samples} samples after ${report.warmup} warm-up${report.fallback ? ` (the program was not built: ${report.fallback})` : ""}; ${report.diagnostics} diagnostics besides the type warnings`,
    `work the first compile evaluated: ${JSON.stringify(report.coldWork)}`,
    "",
    `  ${"wall clock (ms)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    ...Object.entries(report.wall).map(([k, s]: any) => row(k, s)),
    "",
    ...typeCheckLines("first compile, then its type check (ms)", "compile()", [report.coldTypeCheck]),
    "",
    ...typeCheckLines("each edit, then its type check (ms)", "updateDocument and compile()", report.perSample.map((s: { typeCheck: TypeCheckTimes }) => s.typeCheck)),
    "",
    `  ${"process CPU across together (ms)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    ...Object.entries(report.cpu).map(([k, s]: any) => row(k, s)),
    `  mean per edit over all ${report.samples} samples: CPU ${report.cpuMean.total.toFixed(1)} ms (user ${report.cpuMean.user.toFixed(1)}, system ${report.cpuMean.system.toFixed(1)}) against ${report.wallMean.toFixed(1)} ms wall clock`,
    "",
    `  ${"validation runner (per sample)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    row("comparing recorded reads (ms)", report.compare),
    row("recorded reads compared", report.comparedReads),
    "",
    `  ${"flow runs (per sample)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    row("constructed", report.flowRuns.constructed),
    row("reused", report.flowRuns.reused),
    "",
    `  ${"profiler phases (ms per sample)".padEnd(40)} ${"min".padStart(9)} ${"median".padStart(9)} ${"max".padStart(9)}`,
    ...Object.entries(report.phases)
      .sort((a: any, b: any) => b[1].median - a[1].median)
      .filter(([, s]: any) => s.max >= 0.3)
      .map(([k, s]: any) => row(k, s)),
  ];
  const passes = report.perSample?.map((s: any) => s.passes).filter(Boolean);
  if (passes?.length) {
    out.push("", "  chunk store, per sample:", ...passes.map((p: any) => `    ${JSON.stringify(p)}`));
  }
  const work = report.perSample?.map((s: any) => s.work).filter(Boolean);
  if (work?.length) {
    out.push("", "  work each sample evaluated (evaluated of evaluated + reused):", ...work.map((w: any) => `    ${JSON.stringify(w)}`));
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
