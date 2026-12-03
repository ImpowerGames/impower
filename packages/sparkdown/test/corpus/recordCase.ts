import { formatLiteral } from "../../src/program/startingValueLiterals";
import { withExternalBodies } from "../engineUnderTest";
import { caseFilesOf, parseCase, writeCaseFiles } from "./caseFiles";
import { caseIdOf, type CorpusCase, type Layer, type RecordedFrom, type StepRecord } from "./caseFormat";
import type { CorpusStory } from "./CorpusStory";
import { isScalar } from "./plainValues";
import { replayCase } from "./replayCase";

export interface CaseIdentity {
  readonly area: string;
  readonly name: string;
  readonly layer: Layer;
  readonly recordedFrom: RecordedFrom;
}

export type RecordOutcome =
  | { readonly kind: "written"; readonly id: string }
  | { readonly kind: "unrecordable"; readonly id: string; readonly reason: string };

const returnsOneConstant = (results: readonly unknown[]): boolean =>
  results.every((result) => result === undefined) ||
  (isScalar(results[0]) && results.every((result) => Object.is(result, results[0])));

const constantBodyOf = (results: readonly unknown[]): string =>
  isScalar(results[0]) ? `return ${formatLiteral(results[0])}` : "";

const ambientReadsOf = (record: StepRecord): number => {
  if (record.op === "run" || (record.op === "call" && record.ok)) {
    return record.ambientReads;
  }
  if (record.op === "call" && record.failure.kind === "raised") {
    return record.failure.ambientReads;
  }
  return 0;
};

const unrecordableReason = (story: CorpusStory): string | null => {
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
  if (story.records.some((record) => ambientReadsOf(record) > 0)) {
    return "its script read the clock or the time zone, which reach the machine and not the case's host";
  }
  return null;
};

export const recordCase = (
  corpusRoot: string,
  story: CorpusStory,
  identity: CaseIdentity,
): RecordOutcome => {
  const id = caseIdOf(identity);
  const reason = unrecordableReason(story);
  if (reason !== null) {
    return { kind: "unrecordable", id, reason };
  }
  const corpusCase: CorpusCase = {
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
  const files = caseFilesOf(corpusCase);
  replayCase(parseCase(corpusCase, files));
  writeCaseFiles(corpusRoot, corpusCase, files);
  return { kind: "written", id };
};
