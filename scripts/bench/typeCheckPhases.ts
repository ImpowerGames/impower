import { performance } from "node:perf_hooks";
import { createNodeAnalysisBackend } from "../../packages/sparkdown/src/analysis-backend/node-loader";
import type { TypeCheckRequest } from "../../packages/sparkdown/src/compiler/validators/opaque/typeCheck";
import { ProgramTypeChecks } from "../../packages/sparkdown/src/typecheck/ProgramTypeChecks";

export const REST = "everything else";

export interface TypeCheckTimes {
  compile: number;
  phases: Record<string, number>;
  total: number;
  toWarnings: number;
  counts: Record<string, number>;
  warnings: number;
}

export interface TimedSpan {
  label: string;
  run: () => void;
}

export const newTypeChecks = (worker: string): ProgramTypeChecks => new ProgramTypeChecks(createNodeAnalysisBackend(new URL(worker)));

export async function timeTypeCheck(
  checks: ProgramTypeChecks,
  request: TypeCheckRequest | undefined,
  compile: { ms: number; end: number },
  meanwhile?: TimedSpan,
): Promise<TypeCheckTimes> {
  if (!request) throw new Error("the compile asked for no type check");
  const pending = checks.check(request);
  const spanStart = performance.now();
  meanwhile?.run();
  const span = meanwhile ? performance.now() - spanStart : 0;
  const outcome = await pending;
  const total = performance.now() - compile.end;
  if (outcome.status !== "checked") throw new Error(outcome.status === "unavailable" ? outcome.message : "a newer type check replaced this one");
  const { stats } = outcome;
  const messages = [stats?.update, stats?.check];
  const sum = (key: "conversionMs" | "transferMs" | "checkingMs" | "encodingMs" | "inputBytes" | "outputBytes") =>
    messages.reduce((amount, timing) => amount + (timing?.[key] ?? 0), 0);
  const phases: Record<string, number> = {
    ...(meanwhile ? { [meanwhile.label]: span } : {}),
    wait: stats ? stats.waitMs - span : 0,
    "checker start": stats?.openMs ?? 0,
    conversion: (stats?.inputsMs ?? 0) + (stats?.readMs ?? 0) + sum("conversionMs"),
    transfer: sum("transferMs"),
    "native check": sum("checkingMs"),
    "worker encoding": sum("encodingMs"),
  };
  phases[REST] = total - Object.values(phases).reduce((amount, phase) => amount + phase, 0);
  return {
    compile: compile.ms,
    phases,
    total,
    toWarnings: compile.ms + total,
    counts: {
      units: stats?.units ?? 0,
      sentUnits: stats?.sentUnits ?? 0,
      checkedUnits: stats?.checkedUnits ?? 0,
      reusedUnits: stats?.reusedUnits ?? 0,
      inputBytes: sum("inputBytes"),
      outputBytes: sum("outputBytes"),
    },
    warnings: Object.values(outcome.diagnostics).reduce((count, list) => count + list.length, 0),
  };
}

export function typeCheckLines(title: string, compileLabel: string, times: readonly TypeCheckTimes[]): string[] {
  const only = times.length === 1;
  const cells = (values: number[], digits: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mean = values.reduce((amount, value) => amount + value, 0) / values.length;
    const shown = only ? [mean] : [sorted[0]!, sorted[Math.floor(sorted.length / 2)]!, sorted.at(-1)!, mean];
    return shown.map((value) => ` ${value.toFixed(digits).padStart(9)}`).join("");
  };
  const row = (label: string, read: (time: TypeCheckTimes) => number, digits = 2) => `  ${label.padEnd(48)}${cells(times.map(read), digits)}`;
  const header = (label: string, one: string) =>
    `  ${label.padEnd(48)}${(only ? [one] : ["min", "median", "max", "mean"]).map((name) => ` ${name.padStart(9)}`).join("")}`;
  const first = times[0]!;
  return [
    header(title, "ms"),
    row(compileLabel, (time) => time.compile),
    ...Object.keys(first.phases).map((name) => row(`  ${name}`, (time) => time.phases[name]!)),
    row("end of compile() to the type warnings", (time) => time.total),
    row("the whole way to the type warnings", (time) => time.toWarnings),
    header("type check units and bytes", "count"),
    ...Object.keys(first.counts).map((name) => row(name, (time) => time.counts[name]!, 0)),
    row("type warnings", (time) => time.warnings, 0),
  ];
}
