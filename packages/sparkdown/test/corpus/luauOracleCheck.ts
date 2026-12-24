import { EPILOGUE, OK_MARKER_SHOWN, PREAMBLE, wrapConformanceSource } from "../luau-conformance/conformanceWrapper";
import { plainText, type StoryPart } from "../../src/display/storyParts";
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
const MARKER_TEXT = `${OK_MARKER_SHOWN}\n`;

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
  return {
    lines: run.prints,
    completed: run.status === "ok",
    error: run.error === null ? null : run.error.replace(POSITION_PREFIX, ""),
  };
};

const beatText = (beat: BeatRecord): string => plainText(beat.parts as unknown as StoryPart[]);

const beatOf = (record: StepRecord): BeatRecord | null =>
  record.op === "run" && record.stop.kind === "beat" ? record.stop.beat : null;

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
    lines: records.flatMap(({ logged }) => (logged ?? []).map(({ text }) => text)),
    completed: records.some((record) => {
      const beat = beatOf(record);
      return beat !== null && beatText(beat) === MARKER_TEXT;
    }),
    error: errors.at(-1)?.message ?? null,
  };
};

const sameTranscript =(a: Transcript, b: Transcript): boolean =>
  a.completed === b.completed &&
  a.error === b.error &&
  a.lines.length === b.lines.length &&
  a.lines.every((line, index) => line === b.lines[index]);

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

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
  let printed = 0;
  for (const [step, record] of expected.entries()) {
    if (!record.logged) continue;
    const logged = record.logged.map(({ address }) => ({ text: luau.lines[printed++]!, address }));
    expected[step] = { ...record, logged };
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
  const luau = luauTranscript(vm, snippet);
  const recorded = vmTranscript(corpusCase.expected);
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
