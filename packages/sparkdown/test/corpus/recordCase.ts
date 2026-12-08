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
import { caseIdOf, type CorpusCase, type Exemption, type Layer, type RecordedFrom } from "./caseFormat";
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

const constantBodyOf = (results: readonly unknown[]): string =>
  isScalar(results[0]) ? `return ${formatLiteral(results[0])}` : "";

export const storyUnrecordableReason = (story: CorpusStory): string | null => {
  if (story.playedOutsideItsTest) {
    return "a step of its story ran while the test that made the story was not running";
  }
  for (const [name, results] of story.externalResults) {
    if (!returnsOneConstant(results)) {
      return `its external ${name} returns more than one value or a table, and a case holds an external as one constant`;
    }
  }
  for (const [path, text] of story.sources) {
    if (text.includes("\r")) {
      return `its source ${path} holds a carriage return, and a case's files end their lines with line feeds alone`;
    }
  }
  if (firstMalformedString(story.records) !== null) {
    return "the VM returned a string with a lone UTF-16 surrogate, which a case cannot carry";
  }
  if (story.ambientReads > 0) {
    return "its script read the clock, the date, a table's address or an unseeded random number, which come from the machine or the process and not the case's host";
  }
  return null;
};

const shown = (value: unknown): string =>
  value === undefined ? "nothing" : JSON.stringify(typeof value === "string" ? stripStyleCodes(value) : value);

export const recordCase = (
  corpusRoot: string,
  story: CorpusStory,
  identity: CaseIdentity,
  oracle: LuauOracle | null = null,
): RecordOutcome => {
  const id = caseIdOf(identity);
  if (existsSync(caseFolder(corpusRoot, identity))) {
    throw new CaseExistsError(caseExistsMessage(corpusRoot, identity));
  }
  const recorded: CorpusCase = {
    area: identity.area,
    name: identity.name,
    marks: { area: identity.area, layer: identity.layer, recordedFrom: identity.recordedFrom },
    project: new Map(
      [...story.sources].map(([path, text]) => [
        path,
        withExternalBodies(text, (name) => constantBodyOf(story.externalResults.get(name) ?? [])),
      ]),
    ),
    edits: new Map(),
    steps: story.steps,
    expected: story.records,
  };
  if (plainLuauOf(recorded) === null) {
    const files = caseFilesOf(recorded);
    replayCase(parseCase(recorded, files));
    writeCaseFiles(corpusRoot, recorded, files);
    return { kind: "written", id };
  }
  if (oracle === null) {
    return {
      kind: "unrecordable",
      id,
      reason: "its script is plain Luau, which is checked against the official Luau VM, and this recording has no oracle",
    };
  }
  const verdict = checkAgainstLuau(recorded, oracle.vm);
  if (verdict.kind === "unrestatable") {
    return {
      kind: "unrecordable",
      id,
      reason: `its script is plain Luau and the VM differs from Luau in a way a case cannot restate: ${verdict.reason}`,
    };
  }
  if (verdict.kind !== "differs") {
    const files = caseFilesOf(recorded);
    replayCase(parseCase(recorded, files));
    writeCaseFiles(corpusRoot, recorded, files);
    return { kind: "written", id };
  }
  const { field, expected, actual } = verdict.difference;
  const difference = `at step ${verdict.step}, field ${field}, Luau gives ${shown(expected)} and the TypeScript VM gives ${shown(actual)}`;
  if (oracle.ticket === null) {
    return {
      kind: "unrecordable",
      id,
      reason: `its script is plain Luau and differs from Luau (${difference}); record it again with SPARKDOWN_CORPUS_LUAU_TICKET naming the ticket that tracks the difference`,
    };
  }
  const corrected: CorpusCase = { ...recorded, expected: verdict.expected };
  const exemption: Exemption = {
    case: identity.name,
    step: verdict.step,
    field,
    reason: `The TypeScript VM differs from Luau: ${difference}.`,
    ticket: oracle.ticket,
  };
  const files = caseFilesOf(corrected);
  replayExemptedCase(parseCase(corrected, files), exemption);
  let addExemption: () => void;
  try {
    addExemption = exemptionAdder(corpusRoot, identity.area, exemption);
  } catch (error) {
    return {
      kind: "unrecordable",
      id,
      reason: `its script is plain Luau and differs from Luau (${difference}), and its exemption cannot be listed: ${(error as Error).message}`,
    };
  }
  writeCaseFiles(corpusRoot, corrected, files);
  addExemption();
  return { kind: "exempted", id, exemption };
};
