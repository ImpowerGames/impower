import { EPILOGUE, OK_MARKER, PREAMBLE, wrapConformanceSource } from "../luau-conformance/conformanceTestHarness";
import { SCAN_CLOSE, SCAN_OPEN } from "../../src/display/displayStyle";
import type { LuauVm } from "../luau-conformance/officialLuauVm";
import { MAIN_FILE, type BeatRecord, type CorpusCase, type Plain, type StepRecord } from "./caseFormat";
import { firstDifference, type Difference } from "./compareRecords";

export interface Transcript {
  readonly lines: readonly string[];
  readonly completed: boolean;
  readonly error: string | null;
}

export type OracleVerdict =
  | { readonly kind: "not-plain-luau" }
  | { readonly kind: "agrees"; readonly luau: Transcript }
  | {
      readonly kind: "differs";
      readonly luau: Transcript;
      readonly vm: Transcript;
      readonly expected: readonly StepRecord[];
      readonly step: number;
      readonly difference: Difference;
    }
  | { readonly kind: "unrestatable"; readonly luau: Transcript; readonly vm: Transcript; readonly reason: string };

const PREFIX = `${PREAMBLE}\n`;
const SUFFIX = `\n${EPILOGUE}`;
const MARKER_TEXT = `${OK_MARKER}\n`;

export const plainLuauOf = (corpusCase: CorpusCase): string | null => {
  if (corpusCase.marks.layer !== "luau" || corpusCase.project.size !== 1 || corpusCase.edits.size > 0) {
    return null;
  }
  const source = corpusCase.project.get(MAIN_FILE);
  if (source === undefined || !source.startsWith(PREFIX) || !source.endsWith(SUFFIX)) {
    return null;
  }
  const snippet = source.slice(PREFIX.length, source.length - SUFFIX.length);
  return wrapConformanceSource(snippet) === source ? snippet : null;
};

const POSITION_PREFIX = /^[^\n:]*:\d+: /;

export const luauTranscript = (vm: LuauVm, snippet: string): Transcript => {
  const run = vm(snippet);
  const lines = run.output.split("\n");
  lines.pop();
  return {
    lines,
    completed: run.status === "ok",
    error: run.error === null ? null : run.error.replace(POSITION_PREFIX, ""),
  };
};

interface PrintedBeat {
  readonly step: number;
  readonly line: string;
}

const beatOf = (record: StepRecord): BeatRecord | null =>
  record.op === "run" && record.stop.kind === "beat" ? record.stop.beat : null;

const printedBeats = (records: readonly StepRecord[]): PrintedBeat[] => {
  const printed: PrintedBeat[] = [];
  for (const [index, record] of records.entries()) {
    const beat = beatOf(record);
    if (beat === null) continue;
    if (beat.text === MARKER_TEXT) break;
    printed.push({ step: index, line: beat.text.replace(/\n$/, "") });
  }
  return printed;
};

const errorsOf = (records: readonly StepRecord[]): { step: number; index: number; message: string }[] =>
  records.flatMap((record, step) =>
    record.op === "run"
      ? record.diagnostics.flatMap((diagnostic, index) =>
          diagnostic.severity === "error" ? [{ step, index, message: diagnostic.message }] : [],
        )
      : [],
  );

export const vmTranscript = (records: readonly StepRecord[]): Transcript => {
  const errors = errorsOf(records);
  return {
    lines: printedBeats(records).map(({ line }) => line),
    completed: records.some((record) => beatOf(record)?.text === MARKER_TEXT),
    error: errors.at(-1)?.message ?? null,
  };
};

const groupedLike = (lines: readonly string[], shape: readonly string[]): string[] | null => {
  const grouped: string[] = [];
  let at = 0;
  for (const line of shape) {
    const count = line.split("\n").length;
    if (at + count > lines.length) return null;
    grouped.push(lines.slice(at, at + count).join("\n"));
    at += count;
  }
  return at === lines.length ? grouped : null;
};

const sameTranscript =(a: Transcript, b: Transcript): boolean =>
  a.completed === b.completed &&
  a.error === b.error &&
  a.lines.length === b.lines.length &&
  a.lines.every((line, index) => line === b.lines[index]);

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const restatedBeat = (beat: BeatRecord, from: string, to: string): BeatRecord | string => {
  if (beat.text !== `${from}\n`) return "a printed beat's text is not the line it printed";
  const styled = [from, `${SCAN_OPEN}${from}${SCAN_CLOSE}`].find((shown) => beat.styledText === `${shown}\n`);
  if (styled === undefined) return "a printed line that differs from Luau's carries styling";
  if (JSON.stringify(beat.display) !== JSON.stringify([{ text: styled }])) {
    return "a printed line that differs from Luau's carries a display table other than its text";
  }
  const shown = (styled === from && from !== "") || to === "" ? to : `${SCAN_OPEN}${to}${SCAN_CLOSE}`;
  return { ...beat, text: `${to}\n`, styledText: `${shown}\n`, display: [{ text: shown }] };
};

const restate = (
  records: readonly StepRecord[],
  luau: Transcript,
  vm: Transcript,
): readonly StepRecord[] | string => {
  if (luau.completed !== vm.completed) {
    return luau.completed ? "Luau runs the snippet to its end, and the VM does not" : "the VM runs the snippet to its end, and Luau does not";
  }
  if (luau.lines.length !== vm.lines.length) {
    return `Luau prints ${luau.lines.length} lines, and the VM prints ${vm.lines.length}`;
  }
  if ((luau.error === null) !== (vm.error === null)) {
    return luau.error === null ? "the VM raises an error, and Luau does not" : "Luau raises an error, and the VM does not";
  }
  const expected = clone(records) as StepRecord[];
  for (const [index, { step }] of printedBeats(records).entries()) {
    const luauLine = luau.lines[index]!;
    const vmLine = vm.lines[index]!;
    if (luauLine === vmLine) continue;
    const record = expected[step]!;
    if (record.op !== "run" || record.stop.kind !== "beat") continue;
    const beat = restatedBeat(record.stop.beat, vmLine, luauLine);
    if (typeof beat === "string") return beat;
    expected[step] = { ...record, stop: { kind: "beat", beat } };
  }
  const last = errorsOf(records).at(-1);
  if (last && luau.error !== null && luau.error !== last.message) {
    const record = expected[last.step]!;
    if (record.op === "run") {
      const diagnostics = record.diagnostics.map((diagnostic, index) =>
        index === last.index ? { ...diagnostic, message: luau.error! } : diagnostic,
      );
      expected[last.step] = { ...record, diagnostics };
    }
  }
  return expected;
};

const plainOf = (record: StepRecord): Plain => record as unknown as Plain;

export const checkAgainstLuau = (corpusCase: CorpusCase, vm: LuauVm): OracleVerdict => {
  const snippet = plainLuauOf(corpusCase);
  if (snippet === null) {
    return { kind: "not-plain-luau" };
  }
  const recorded = vmTranscript(corpusCase.expected);
  const printed = luauTranscript(vm, snippet);
  const luau = { ...printed, lines: groupedLike(printed.lines, recorded.lines) ?? printed.lines };
  if (sameTranscript(luau, recorded)) {
    return { kind: "agrees", luau };
  }
  const expected = restate(corpusCase.expected, luau, recorded);
  if (typeof expected === "string") {
    return { kind: "unrestatable", luau, vm: recorded, reason: expected };
  }
  for (const [index, record] of expected.entries()) {
    const difference = firstDifference(plainOf(record), plainOf(corpusCase.expected[index]!), corpusCase.marks.tolerance);
    if (difference) {
      return { kind: "differs", luau, vm: recorded, expected, step: index + 1, difference };
    }
  }
  return { kind: "agrees", luau };
};
