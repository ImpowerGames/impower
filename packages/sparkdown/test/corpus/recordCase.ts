import { formatLiteral } from "../../src/program/startingValueLiterals";
import { withExternalBodies } from "../engineUnderTest";
import { writeCase } from "./caseFiles";
import { caseIdOf, type CorpusCase, type Layer, type RecordedFrom } from "./caseFormat";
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
  | { readonly kind: "unplayed"; readonly id: string }
  | { readonly kind: "unrecordable"; readonly id: string; readonly reason: string };

const returnsOneConstant = (results: readonly unknown[]): boolean =>
  results.every((result) => result === undefined) ||
  (isScalar(results[0]) && results.every((result) => Object.is(result, results[0])));

const constantBodyOf = (results: readonly unknown[]): string =>
  isScalar(results[0]) ? `return ${formatLiteral(results[0])}` : "";

export const recordCase = (
  corpusRoot: string,
  story: CorpusStory,
  identity: CaseIdentity,
): RecordOutcome => {
  const id = caseIdOf(identity);
  if (story.steps.length === 0) {
    return { kind: "unplayed", id };
  }
  for (const [name, results] of story.externalResults) {
    if (!returnsOneConstant(results)) {
      return {
        kind: "unrecordable",
        id,
        reason: `its external ${name} computes its result, and a case holds an external as one constant`,
      };
    }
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
  replayCase(corpusCase);
  writeCase(corpusRoot, corpusCase);
  return { kind: "written", id };
};
