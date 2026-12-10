import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { beforeAll, describe, expect, test } from "vitest";
import { getReferences } from "../../src/utils/providers/getReferences";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///provider.sd";

const DEFS = `define raffles as character with
  name = "RAFFLES"
end

define bunny as character with
  name = "BUNNY"
end
`;

const scene = (line: string) => `${DEFS}
scene start
  RAFFLES: Ready?
  choose
    ${line}
  end
end
`;

const dialogue = (line: string) => `${DEFS}
scene start
  RAFFLES: Ready?
  ${line}
end
`;

const characterLabels = (labels: string[]) =>
  labels.filter((label) => ["bunny", "raffles", "BUNNY", "RAFFLES"].includes(label)).sort();

describe("a choice option's speaker cue in the editor (I-3327)", () => {
  let program: SparkProgram;

  beforeAll(() => {
    program = compileProject(scene("* BUNNY [send]: Pick the lock"));
  });

  test.each([
    ["a name", "BUN@1: Pick the lock"],
    ["a speaker after `as`", "MASKED MAN as r@1: Pick the lock"],
  ])("completion inside %s offers what the same cue on a dialogue line offers", (_label, cue) => {
    const onChoice = characterLabels(complete(scene(`* ${cue}`), { program }).labels);
    const onDialogue = characterLabels(complete(dialogue(cue), { program }).labels);
    expect(onChoice.length).toBeGreaterThan(0);
    expect(onChoice).toEqual(onDialogue);
  });

  test.each([
    ["a dialogue line's cue", "BUNNY: Hi."],
    ["a choice cue", "BUNNY [send]: Pick"],
  ])("references to the character from %s include the choice cue and the dialogue line", (_label, from) => {
    const source = `${DEFS}
scene start
  BUNNY: Hi.
  choose
    * BUNNY [send]: Pick the lock
  end
end
`;
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
    const workspace = {
      annotations: (uri: string) => documents.annotations(uri),
      document: (uri: string) => documents.get(uri),
      tree: (uri: string) => documents.tree(uri),
      uris: () => [...documents.keys()],
      compilerConfig: undefined,
      findFiles: () => [],
    } as any;
    const document = documents.get(URI)!;
    const found = getReferences(
      document,
      documents.tree(URI),
      compileProject(source),
      workspace,
      document.positionAt(source.indexOf(from) + 2),
      {
        searchOtherFiles: true,
        includeDeclaration: false,
        includeInterdependent: false,
        includeLinks: false,
      },
    );
    const lines = source.split("\n");
    const referenced = (found.references ?? [])
      .map((reference) => lines[reference.range.start.line]!.slice(reference.range.start.character, reference.range.end.character) + "@" + reference.range.start.line)
      .sort();
    expect(referenced).toEqual(
      [
        `BUNNY@${lines.indexOf("  BUNNY: Hi.")}`,
        `BUNNY@${lines.indexOf("    * BUNNY [send]: Pick the lock")}`,
      ].sort(),
    );
  });
});
