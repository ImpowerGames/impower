import { existsSync } from "node:fs";
import { formatLiteral } from "../../src/program/startingValueLiterals";
import { withExternalBodies } from "../engineUnderTest";
import { CaseExistsError, caseExistsMessage, caseFilesOf, caseFolder, parseCase, writeCaseFiles } from "./caseFiles";
import { caseIdOf, type CorpusCase, type Layer, type RecordedFrom } from "./caseFormat";
import type { CorpusStory } from "./CorpusStory";
import { firstMalformedString } from "./corpusText";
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
  | { readonly kind: "recordable"; readonly id: string }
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

export const recordCase = (
  corpusRoot: string,
  story: CorpusStory,
  identity: CaseIdentity,
): RecordOutcome => {
  const id = caseIdOf(identity);
  if (existsSync(caseFolder(corpusRoot, identity))) {
    throw new CaseExistsError(caseExistsMessage(corpusRoot, identity));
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
