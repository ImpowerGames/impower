import { existsSync } from "node:fs";
import { stripStyleCodes } from "../../src/display/displayStyle";
import { formatLiteral } from "../../src/program/startingValueLiterals";
import { withExternalBodies } from "../engineUnderTest";
import type { Scalar } from "../../src/vm";
import type { LuauVm } from "../luau-conformance/officialLuauVm";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { firstDifference } from "./compareRecords";
import {
  CaseExistsError,
  caseExistsMessage,
  caseFilesOf,
  caseFolder,
  exemptionAdder,
  parseCase,
  writeCaseFiles,
} from "./caseFiles";
import {
  caseIdOf,
  type CorpusCase,
  type Exemption,
  type Files,
  type Layer,
  type Plain,
  type RecordedFrom,
  type StepRecord,
} from "./caseFormat";
import type { CorpusStory } from "./CorpusStory";
import { firstMalformedString } from "./corpusText";
import { checkAgainstLuau, plainLuauOf } from "./luauOracleCheck";
import { isScalar } from "./plainValues";
import { replayCase, replayExemptedCase } from "./replayCase";

export interface CaseIdentity {
  readonly area: string;
  readonly name: string;
  readonly layer: Layer;
  readonly recordedFrom: RecordedFrom;
}

export interface LuauOracle {
  readonly vm: LuauVm;
  readonly ticket: string | null;
}

export type RecordOutcome =
  | { readonly kind: "written"; readonly id: string }
  | { readonly kind: "recordable"; readonly id: string }
  | { readonly kind: "exempted"; readonly id: string; readonly exemption: Exemption }
  | { readonly kind: "unrecordable"; readonly id: string; readonly reason: string }
  | { readonly kind: "exists"; readonly id: string; readonly reason: string };

const returnsOneConstant = (results: readonly unknown[]): boolean =>
  results.every((result) => result === undefined) ||
  (isScalar(results[0]) && results.every((result) => Object.is(result, results[0])));

const literalOf = (value: Scalar): string => {
  if (value === Number.POSITIVE_INFINITY) {
    return "1/0";
  }
  if (value === Number.NEGATIVE_INFINITY) {
    return "-1/0";
  }
  return typeof value === "string"
    ? formatLiteral(value).replaceAll("{", "\\{").replaceAll("\x7f", "\\127")
    : formatLiteral(value);
};

const holdsAmbiguousByte = (value: unknown): boolean => typeof value === "string" && /[\x80-\xff]/.test(value);

const argumentOf = (value: unknown): unknown => (value === undefined ? null : value);

const sameCall = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((value, index) => Object.is(argumentOf(value), argumentOf(b[index])));

const argumentTestOf = (value: unknown, position: number): string => {
  const argument = `(select(${position}, ...))`;
  const plain = argumentOf(value) as Scalar;
  if (typeof plain === "number" && Number.isNaN(plain)) {
    return `${argument} ~= ${argument}`;
  }
  if (plain === 0) {
    return `${argument} == 0 and 1 / ${argument} == ${Object.is(plain, -0) ? "-1/0" : "1/0"}`;
  }
  return `${argument} == ${literalOf(plain)}`;
};

const callTestOf = (call: readonly unknown[]): string =>
  [`select("#", ...) == ${call.length}`, ...call.map((value, index) => argumentTestOf(value, index + 1))].join(" and ");

const signaturesOf = (calls: readonly (readonly unknown[])[]): (readonly unknown[])[] => {
  const signatures: (readonly unknown[])[] = [];
  for (const call of calls) {
    if (!signatures.some((signature) => sameCall(signature, call))) {
      signatures.push(call);
    }
  }
  return signatures;
};

const stubBodyOf = (results: readonly unknown[], calls: readonly (readonly unknown[])[]): string => {
  const signatures = signaturesOf(calls);
  const tests = signatures.length === 0 ? [`select("#", ...) < 0`] : signatures.map(callTestOf);
  return [
    ...tests.map((test, index) => `${index === 0 ? "if" : "elseif"} ${test} then`),
    "end",
    ...(isScalar(results[0]) ? [`return ${literalOf(results[0])}`] : []),
  ].join("\n  ");
};

const stubTraceOf = (calls: readonly (readonly unknown[])[]): boolean[] => {
  const signatures = signaturesOf(calls);
  return calls.flatMap((call) => {
    const branch = signatures.findIndex((signature) => sameCall(signature, call));
    return [...Array<boolean>(branch).fill(false), true];
  });
};

interface StubLine {
  readonly line: number;
  readonly name: string;
}

const stubLinesOf = (text: string, names: readonly string[]): StubLine[] =>
  text
    .split("\n")
    .flatMap((line, index) =>
      names.filter((name) => line === `function ${name}(...)`).map((name) => ({ line: index + 1, name })),
    );

const siteOf = (site: string): { readonly path: string; readonly line: number } | null => {
  const match = /^(.*):(\d+):\d+$/.exec(site);
  return match ? { path: match[1]!, line: Number(match[2]) } : null;
};

interface StubConditions {
  readonly records: StepRecord[];
  readonly traces: ReadonlyMap<string, readonly boolean[]>;
}

const withoutStubConditions = (records: readonly StepRecord[], stubs: ReadonlyMap<string, readonly StubLine[]>): StubConditions => {
  const traces = new Map<string, boolean[]>();
  const ownerOf = (site: unknown): string | null => {
    const at = typeof site === "string" ? siteOf(site) : null;
    const lines = at ? stubs.get(at.path) : undefined;
    if (!at || !lines) {
      return null;
    }
    return lines.filter(({ line }) => line <= at.line).at(-1)?.name ?? null;
  };
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(strip);
    }
    if (value === null || typeof value !== "object") {
      return value;
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => {
        if (key !== "conditions" || !Array.isArray(child)) {
          return [key, strip(child)];
        }
        return [
          key,
          child.filter((condition: { readonly site?: unknown; readonly value?: unknown }) => {
            const owner = ownerOf(condition.site);
            if (owner === null) {
              return true;
            }
            if (typeof condition.value === "boolean") {
              traces.set(owner, [...(traces.get(owner) ?? []), condition.value]);
            }
            return false;
          }),
        ];
      }),
    );
  };
  return { records: records.map((record) => strip(record) as StepRecord), traces };
};

const plainOf = (record: StepRecord): Plain => record as unknown as Plain;

const stubbedRecordsOf = (
  story: CorpusStory,
  stubbed: CorpusCase,
  names: readonly string[],
): { readonly records: StepRecord[] } | { readonly reason: string } => {
  const stubs = new Map<string, StubLine[]>();
  const versions = [stubbed.project, ...stubbed.edits.values()];
  for (const files of versions) {
    for (const [path, text] of files) {
      const lines = stubLinesOf(text, names);
      const known = stubs.get(path);
      if (known && JSON.stringify(known) !== JSON.stringify(lines)) {
        return { reason: `an edit of its story moves the externals of ${path}, and a case reads each stub's conditions at one place` };
      }
      stubs.set(path, lines);
    }
  }
  const player = new CasePlayer(new CaseProgram(stubbed.project, stubbed.edits), stubbed.saves);
  const played = stubbed.steps.map((step) => player.play(step));
  const { records, traces } = withoutStubConditions(played, stubs);
  for (const [index, record] of records.entries()) {
    const difference = firstDifference(plainOf(story.records[index]!), plainOf(record), stubbed.marks.tolerance);
    if (difference) {
      return {
        reason: `its externals, written as functions that check their calls, change what step ${index + 1} records at field ${difference.field}`,
      };
    }
  }
  for (const name of names) {
    const expected = stubTraceOf(story.externalCalls.get(name) ?? []);
    const actual = traces.get(name) ?? [];
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      return {
        reason: `the function written for its external ${name} chose other branches than its recorded calls: it recorded ${JSON.stringify(actual)} for ${JSON.stringify(expected)}`,
      };
    }
  }
  return { records: played };
};

export const storyUnrecordableReason = (story: CorpusStory): string | null => {
  if (story.playedOutsideItsTest) {
    return "a step of its story ran while the test that made the story was not running";
  }
  for (const [name, results] of story.externalResults) {
    if (!returnsOneConstant(results)) {
      return `its external ${name} returns more than one value or a table, and a case holds an external as one constant`;
    }
  }
  for (const [name, calls] of story.externalCalls) {
    if (calls.some((call) => call.some((value) => value !== undefined && !isScalar(value)))) {
      return `its external ${name} is given a table or a function, and a case's function for an external compares each argument with a constant`;
    }
  }
  const texts: [string, string][] = [
    ...[...story.sources].map(([path, text]): [string, string] => [`source ${path}`, text]),
    ...[...story.edits].flatMap(([edit, files]) =>
      [...files].map(([path, text]): [string, string] => [`edit ${edit} of ${path}`, text]),
    ),
    ...[...story.storedSaves].map(([name, text]): [string, string] => [`stored save ${name}`, text]),
  ];
  for (const [what, text] of texts) {
    if (text.includes("\r")) {
      return `its ${what} holds a carriage return, and a case's files end their lines with line feeds alone`;
    }
  }
  if (firstMalformedString(story.records) !== null) {
    return "the VM returned a string with a lone UTF-16 surrogate, which a case cannot carry";
  }
  for (const name of new Set([...story.externalCalls.keys(), ...story.externalResults.keys()])) {
    const calls = story.externalCalls.get(name) ?? [];
    if (firstMalformedString(calls) !== null || firstMalformedString(story.externalResults.get(name) ?? []) !== null) {
      return `its external ${name} is given or returns a string with a lone UTF-16 surrogate, which a case's function for it cannot hold`;
    }
    if ([...calls.flat(), ...(story.externalResults.get(name) ?? [])].some(holdsAmbiguousByte)) {
      return `its external ${name} is given or returns a string with a code unit from 0x80 to 0xFF, which the VM holds alike for a byte and a character, so a case's function for it cannot say which one Luau compares`;
    }
  }
  if (story.ambientReads > 0) {
    return "its script read the clock or the time zone, or printed a table's identity, during a step or the creation of its VM";
  }
  return null;
};

const shown = (value: unknown): string =>
  value === undefined ? "nothing" : JSON.stringify(typeof value === "string" ? stripStyleCodes(value) : value);

export type JudgedCase =
  | { readonly kind: "unrecordable"; readonly reason: string }
  | {
      readonly kind: "recordable";
      readonly corpusCase: CorpusCase;
      readonly exemption: Exemption | null;
    };

export const judgeCase = (
  corpusRoot: string,
  story: CorpusStory,
  identity: CaseIdentity,
  oracle: LuauOracle | null = null,
): JudgedCase => {
  const declared = new Set<string>();
  const constantExternals = (files: Files): Files =>
    new Map(
      [...files].map(([path, text]) => [
        path,
        withExternalBodies(text, (name) => {
          declared.add(name);
          return stubBodyOf(story.externalResults.get(name) ?? [], story.externalCalls.get(name) ?? []);
        }),
      ]),
    );
  const stubbed: CorpusCase = {
    area: identity.area,
    name: identity.name,
    marks: { area: identity.area, layer: identity.layer, recordedFrom: identity.recordedFrom },
    project: constantExternals(story.sources),
    edits: new Map([...story.edits].map(([edit, files]) => [edit, constantExternals(files)])),
    ...(story.storedSaves.size > 0 ? { saves: story.storedSaves } : {}),
    steps: story.steps,
    expected: story.records,
  };
  const played = declared.size === 0 ? { records: story.records } : stubbedRecordsOf(story, stubbed, [...declared]);
  if ("reason" in played) {
    return { kind: "unrecordable", reason: played.reason };
  }
  const recorded: CorpusCase = { ...stubbed, expected: played.records };
  if (plainLuauOf(recorded) === null) {
    return { kind: "recordable", corpusCase: recorded, exemption: null };
  }
  if (oracle === null) {
    return {
      kind: "unrecordable",
      reason: "its script is plain Luau, which is checked against the official Luau VM, and this recording has no oracle",
    };
  }
  const verdict = checkAgainstLuau(recorded, oracle.vm);
  if (verdict.kind === "unrestatable") {
    return {
      kind: "unrecordable",
      reason: `its script is plain Luau and the VM differs from Luau in a way a case cannot restate: ${verdict.reason}${
        verdict.luau.error === null ? "" : ` (Luau raises "${verdict.luau.error}")`
      }`,
    };
  }
  if (verdict.kind !== "differs") {
    return { kind: "recordable", corpusCase: recorded, exemption: null };
  }
  const { field, expected, actual } = verdict.difference;
  const difference = `at step ${verdict.step}, field ${field}, Luau gives ${shown(expected)} and the TypeScript VM gives ${shown(actual)}`;
  if (oracle.ticket === null) {
    return {
      kind: "unrecordable",
      reason: `its script is plain Luau and differs from Luau (${difference}); record it again with SPARKDOWN_CORPUS_LUAU_TICKET naming the ticket that tracks the difference`,
    };
  }
  const exemption: Exemption = {
    case: identity.name,
    step: verdict.step,
    field,
    reason: `The TypeScript VM differs from Luau: ${difference}.`,
    ticket: oracle.ticket,
  };
  try {
    exemptionAdder(corpusRoot, identity.area, exemption);
  } catch (error) {
    return {
      kind: "unrecordable",
      reason: `its script is plain Luau and differs from Luau (${difference}), and its exemption cannot be listed: ${(error as Error).message}`,
    };
  }
  return { kind: "recordable", corpusCase: { ...recorded, expected: verdict.expected }, exemption };
};

export const writeJudgedCase = (
  corpusRoot: string,
  judged: Extract<JudgedCase, { kind: "recordable" }>,
): RecordOutcome => {
  const { corpusCase, exemption } = judged;
  const id = caseIdOf(corpusCase);
  if (existsSync(caseFolder(corpusRoot, corpusCase))) {
    throw new CaseExistsError(caseExistsMessage(corpusRoot, corpusCase));
  }
  const files = caseFilesOf(corpusCase);
  if (exemption === null) {
    replayCase(parseCase(corpusCase, files));
    writeCaseFiles(corpusRoot, corpusCase, files);
    return { kind: "written", id };
  }
  const addExemption = exemptionAdder(corpusRoot, corpusCase.area, exemption);
  replayExemptedCase(parseCase(corpusCase, files), exemption);
  writeCaseFiles(corpusRoot, corpusCase, files);
  addExemption();
  return { kind: "exempted", id, exemption };
};

export const recordCase = (
  corpusRoot: string,
  story: CorpusStory,
  identity: CaseIdentity,
  oracle: LuauOracle | null = null,
): RecordOutcome => {
  if (existsSync(caseFolder(corpusRoot, identity))) {
    throw new CaseExistsError(caseExistsMessage(corpusRoot, identity));
  }
  const judged = judgeCase(corpusRoot, story, identity, oracle);
  return judged.kind === "unrecordable"
    ? { kind: "unrecordable", id: caseIdOf(identity), reason: judged.reason }
    : writeJudgedCase(corpusRoot, judged);
};
