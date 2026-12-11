import { existsSync } from "node:fs";
import { stripStyleCodes } from "../../src/display/displayStyle";
import { formatLiteral } from "../../src/program/startingValueLiterals";
import { withExternalBodies } from "../engineUnderTest";
import type { LuauVm } from "../luau-conformance/officialLuauVm";
import {
  CaseExistsError,
  caseExistsMessage,
  caseFilesOf,
  caseFolder,
  exemptionAdder,
  parseCase,
  writeCaseFiles,
} from "./caseFiles";
import { caseIdOf, type CorpusCase, type Exemption, type Files, type Layer, type RecordedFrom } from "./caseFormat";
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

const literalOf = (value: Parameters<typeof formatLiteral>[0]): string =>
  typeof value === "string" ? formatLiteral(value).replaceAll("{", "\\{") : formatLiteral(value);

const argumentCheckOf = (name: string, firstArguments: readonly unknown[]): string | null => {
  const first = firstArguments[0];
  if (firstArguments.length === 0 || !firstArguments.every((argument) => Object.is(argument, first))) {
    return null;
  }
  if (first !== undefined && (!isScalar(first) || Number.isNaN(first))) {
    return null;
  }
  return `assert((...) == ${first === undefined ? "nil" : literalOf(first)}, '${name} was given another value than its recording was given')`;
};

const constantBodyOf = (name: string, results: readonly unknown[], firstArguments: readonly unknown[]): string =>
  [argumentCheckOf(name, firstArguments), isScalar(results[0]) ? `return ${literalOf(results[0])}` : null]
    .filter((line) => line !== null)
    .join("\n  ");

export const storyUnrecordableReason = (story: CorpusStory): string | null => {
  if (story.playedOutsideItsTest) {
    return "a step of its story ran while the test that made the story was not running";
  }
  for (const [name, results] of story.externalResults) {
    if (!returnsOneConstant(results)) {
      return `its external ${name} returns more than one value or a table, and a case holds an external as one constant`;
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
  const constantExternals = (files: Files): Files =>
    new Map(
      [...files].map(([path, text]) => [
        path,
        withExternalBodies(text, (name) =>
          constantBodyOf(name, story.externalResults.get(name) ?? [], story.externalArguments.get(name) ?? []),
        ),
      ]),
    );
  const recorded: CorpusCase = {
    area: identity.area,
    name: identity.name,
    marks: { area: identity.area, layer: identity.layer, recordedFrom: identity.recordedFrom },
    project: constantExternals(story.sources),
    edits: new Map([...story.edits].map(([edit, files]) => [edit, constantExternals(files)])),
    ...(story.storedSaves.size > 0 ? { saves: story.storedSaves } : {}),
    steps: story.steps,
    expected: story.records,
  };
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
