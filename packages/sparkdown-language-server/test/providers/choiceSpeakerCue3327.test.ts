import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, test } from "vitest";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { formatSource } from "../formatter/formatSource";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///provider.sd";

const DEFS = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}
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

const WITH_CHOICE_CUE = `${DEFS}
scene start
  BUNNY: Hi.
  choose
    * BUNNY [send]: Pick the lock
  end
end
`;

const DIALOGUE_ONLY = `${DEFS}
scene start
  BUNNY: Hi.
end
`;

const characterLabels = (labels: string[]) =>
  labels.filter((label) => ["bunny", "raffles", "BUNNY", "RAFFLES"].includes(label)).sort();

describe("a choice option's speaker cue in the editor (I-3327)", () => {
  let program: SparkProgram;
  let withChoiceCueProgram: SparkProgram;
  let dialogueOnlyProgram: SparkProgram;

  beforeAll(() => {
    program = compileProject(scene("* BUNNY [send]: Pick the lock"));
    withChoiceCueProgram = compileProject(WITH_CHOICE_CUE);
    dialogueOnlyProgram = compileProject(DIALOGUE_ONLY);
  }, 60_000);

  test.each([
    ["a name", "BUN@1: Pick the lock"],
    ["a speaker after `as`", "MASKED MAN as r@1: Pick the lock"],
    ["a name typed before its colon", "RA@1"],
    ["a speaker typed after `as` before its colon", "MASKED MAN as r@1"],
    ["the space after `as`, before a speaker is typed", "MASKED MAN as @1"],
  ])("completion inside %s offers what the same cue on a dialogue line offers", (_label, cue) => {
    const onChoice = characterLabels(complete(scene(`* ${cue}`), { program }).labels);
    const onDialogue = characterLabels(complete(dialogue(cue), { program }).labels);
    expect(onChoice.length).toBeGreaterThan(0);
    expect(onChoice).toEqual(onDialogue);
  });

  test("completing a name typed before its colon writes the cue's colon and space, as on a dialogue line", () => {
    const insert = (source: string) =>
      complete(source, { program }).items.find((item) => item.label === "RAFFLES") as any;
    const onChoice = insert(scene("* RA@1"));
    const onDialogue = insert(dialogue("RA@1"));
    expect(onChoice).toBeDefined();
    expect(onChoice.insertText ?? onChoice.textEdit?.newText).toBe(onDialogue.insertText ?? onDialogue.textEdit?.newText);
    expect(onChoice.insertText ?? onChoice.textEdit?.newText).toBe("RAFFLES: ");
  });

  test.each([
    ["a sound command opening an option", "((@1", "((@1"],
    ["a sound command after an option's words", "Pick ((@1", "Pick ((@1"],
    ["a sound command after a choice cue", "BUNNY: ((@1", "BUNNY: ((@1"],
  ])("completion in %s offers what it offers on a display line", (_label, onChoice, onDisplay) => {
    const choiceLabels = complete(scene(`* ${onChoice}`), { program }).labels;
    const displayLabels = complete(dialogue(onDisplay), { program }).labels;
    expect(choiceLabels).toContain("play");
    expect(choiceLabels).toEqual(displayLabels);
  });

  test.each([
    ["* BUNNY [send]: ..never mind", "* BUNNY [send]: ..never mind"],
    ["* BUNNY [send]: .5 seconds", "* BUNNY [send]: .5 seconds"],
    ["* BUNNY [send]: ;)", "* BUNNY [send]: ;)"],
    ["* BUNNY [send]: ) wait", "* BUNNY [send]: ) wait"],
    ["* BUNNY [send]:   Pick the lock", "* BUNNY [send]: Pick the lock"],
    ["BUNNY: .5 seconds", "BUNNY: .5 seconds"],
    ["BUNNY: , then", "BUNNY: , then"],
    ["BUNNY:   Hi.", "BUNNY: Hi."],
  ])("Format Document keeps one space after the cue's colon in %s", (line, formatted) => {
    const source = line.startsWith("*")
      ? `scene start\n  choose\n    ${line}\n  end\nend\n`
      : `scene start\n  ${line}\nend\n`;
    const out = formatSource(source).split("\n").find((l) => l.includes("BUNNY"))!.trim();
    expect(out).toBe(formatted);
  });

  const nestedScene = (block: string, line: string) => `${DEFS}
scene start
  RAFFLES: Ready?
  local ready = true
  ${block}
    choose
      ${line}
    end
  end
end
`;

  const CHOICE_POSITIONS: Record<string, string[]> = {
    mark: ["* @1"],
    label: ["* label lb@1\n      Pick", "* label lbl\n      @1"],
    cue: ["* BUN@1: Pick", "* MASKED MAN as r@1: Pick", "* BUNNY [send]: @1"],
    "start text": ["* RA@1", "* MASKED MAN as r@1", "* MASKED MAN as @1", "* BUNNY: RA@1", "* BUNNY: Pick RA@1", "* if ready @1", "* if ready RA@1"],
    "only text": ["* Pick [@1]", "* Pick [Wa@1]", "* [Wait@1]", "* BUNNY [send]: Pick [Wa@1]"],
    "inner text": ["* BUNNY [send]: [Wait] @1", "* BUNNY [send]: [Wait] RA@1", "* BUNNY [send]: Pick [Wait] th@1"],
  };

  const AFTER_OPERAND_POSITIONS = [
    "* Pick {ready @1}",
    "* BUNNY [send]: Pick {ready @1}",
    "* Pick [Wait {ready @1}]",
    "* Pick [Wait] {ready @1}",
    "* Pick {{ready @1}}",
    "* Pick .. plural(ready @1) | a | b ..",
  ];
  const OPERAND_POSITIONS = ["* Pick {not @1}", "* Pick {ready or @1}"];

  const BLOCKS = ["if ready then", "for i = 1, 1 do", "while ready do", "do"];

  const topScene = (line: string) => `${DEFS}
scene start
  RAFFLES: Ready?
  local ready = true
  choose
    ${line}
  end
end
`;

  const inserts = (result: ReturnType<typeof complete>) =>
    result.items.map((i: any) => i.insertText ?? i.textEdit?.newText);

  describe.each(BLOCKS)("inside `%s`", (block) => {
    const loopVariables = block.startsWith("for i ") ? ["i"] : [];

    test.each(Object.entries(CHOICE_POSITIONS))(
      "completion at a choice option's %s offers what it offers at the scene's top level, and the loop's variable where it offers a local",
      (_position, lines) => {
        for (const line of lines) {
          const nested = complete(nestedScene(block, line), { program });
          const top = complete(topScene(line), { program });
          const added = top.labels.includes("ready") ? loopVariables : [];
          expect(nested.labels.filter((label) => loopVariables.includes(label)), line).toEqual(added);
          expect(nested.labels.filter((label) => !loopVariables.includes(label)), line).toEqual(top.labels);
          expect(inserts(nested).filter((text) => !loopVariables.includes(text)), line).toEqual(inserts(top));
        }
      },
    );

    test("completion after an operand in code inside a choice option offers `and` and `or`", () => {
      for (const line of AFTER_OPERAND_POSITIONS) {
        expect(complete(nestedScene(block, line), { program }).labels, line).toEqual(["and", "or"]);
      }
    });

    test("completion in a text command's value inside a choice option offers nothing", () => {
      for (const line of ["* Pick <wait=ready @1>", "* Pick <wait=re@1>"]) {
        expect(complete(nestedScene(block, line), { program }).labels, line).toEqual([]);
      }
    });

    test("completion where code inside a choice option expects an operand offers `not` and the names in scope", () => {
      for (const line of OPERAND_POSITIONS) {
        const { labels } = complete(nestedScene(block, line), { program });
        expect(labels, line).toEqual(expect.arrayContaining(["ready", "not"]));
        expect(labels, line).not.toContain("and");
      }
    });

    test("a name typed at an option's start offers only the matching character, and words after a cue offer none", () => {
      expect(characterLabels(complete(nestedScene(block, "* RA@1"), { program }).labels)).toEqual(["RAFFLES"]);
      expect(complete(nestedScene(block, "* BUNNY: RA@1"), { program }).labels).toEqual([]);
    });
  });

  test.each(["RA @1", "Pick the @1", "MASKED MAN as @1"])(
    "after a space at the end of an option's start, `* %s` offers the characters the same text at a dialogue line's start offers",
    (start) => {
      const onChoice = complete(scene(`* ${start}`), { program });
      const onDialogue = complete(dialogue(start), { program });
      expect(characterLabels(onChoice.labels)).toEqual(characterLabels(onDialogue.labels));
    },
  );

  test("completion after an `if` at an option's start offers what any other word there offers", () => {
    for (const [line, other] of [
      ["* if re@1 Pick", "* we re@1 Pick"],
      ["* if (re@1) Pick", "* we (re@1) Pick"],
      ["* label lbl\n      \\if not re@1 Pick", "* label lbl\n      we not re@1 Pick"],
      ["* if ready @1", "* we ready @1"],
    ]) {
      expect(complete(topScene(line!), { program }).labels, line).toEqual(complete(topScene(other!), { program }).labels);
    }
  });

  test("words typed after a choice cue offer no character", () => {
    expect(characterLabels(complete(scene("* BUNNY: RA@1"), { program }).labels)).toEqual([]);
  });

  const renameAt = (source: string, at: string, newName: string, compiledProgram: SparkProgram) => {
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
    try {
      const edits = getRenameEdits(
        undefined,
        document,
        documents.tree(URI),
        compiledProgram,
        workspace,
        newName,
        document.positionAt(source.indexOf(at) + 1),
      );
      let text = source;
      const changes = [...(edits?.changes?.[URI] ?? [])].sort(
        (a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start),
      );
      for (const change of changes) {
        text = text.slice(0, document.offsetAt(change.range.start)) + change.newText + text.slice(document.offsetAt(change.range.end));
      }
      return { text, refusal: null as string | null };
    } catch (error) {
      return { text: source, refusal: String((error as Error).message) };
    }
  };

  test.each(["BUNNY <1>", "BUNNY #1", "(BUNNY)", "BUNNY [x]"])(
    "renaming a character a choice cue names to %s, which no choice cue can hold, is refused",
    (newName) => {
      for (const at of ["BUNNY: Hi.", "BUNNY [send]: Pick"]) {
        const { text, refusal } = renameAt(WITH_CHOICE_CUE, at, newName, withChoiceCueProgram);
        expect(refusal).toMatch(/not a valid cue name for a choice option/);
        expect(text).toBe(WITH_CHOICE_CUE);
      }
    },
  );

  test("renaming a character a choice cue names to a name a choice cue can hold rewrites the cue and keeps it a cue", () => {
    const { text, refusal } = renameAt(WITH_CHOICE_CUE, "BUNNY [send]: Pick", "BUNNY TWO", withChoiceCueProgram);
    expect(refusal).toBeNull();
    expect(text).toContain("    * BUNNY TWO [send]: Pick the lock");
    expect(text).toContain("  BUNNY TWO: Hi.");
  });

  test("a name only a dialogue line can hold is still accepted when no choice cue names the character", () => {
    const { text, refusal } = renameAt(DIALOGUE_ONLY, "BUNNY: Hi.", "BUNNY <1>", dialogueOnlyProgram);
    expect(refusal).toBeNull();
    expect(text).toContain("  BUNNY <1>: Hi.");
  });

  test.each([
    ["a dialogue line's cue", "BUNNY: Hi."],
    ["a choice cue", "BUNNY [send]: Pick"],
  ])("references to the character from %s include the choice cue and the dialogue line", (_label, from) => {
    const source = WITH_CHOICE_CUE;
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
      withChoiceCueProgram,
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
