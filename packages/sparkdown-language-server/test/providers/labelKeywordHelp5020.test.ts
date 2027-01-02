import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { MAIN_URI, programCompiler } from "@impower/sparkdown/test/program/programHarness";
import { describe, expect, it, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { LABEL_KEYWORD_DOCUMENTATION } from "../../src/utils/providers/labelKeywordHelp";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///label.sd";

const COMPILE_HANG_GUARD_MS = 600_000;

const parse = (text: string) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return documents;
};

const hoverAt = async (text: string, index: number) => {
  const documents = parse(text);
  const document = documents.get(URI)!;
  const hover = await getHover(
    document,
    documents.tree(URI),
    documents.annotations(URI),
    undefined,
    undefined,
    document.positionAt(index),
  );
  return hover && { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) };
};

const readsLabel = (text: string) => {
  const tree = parse(text).tree(URI)!;
  let found = false;
  tree.iterate({
    enter: (node) => {
      if (node.name === "LabelAnchor") found = true;
    },
  });
  return found;
};

const OPTION_PLACES: [string, string][] = [
  ["after `*`", "scene start\n  choose\n    * §\n      Go.\n  end\nend\n"],
  ["after `+`", "scene start\n  choose\n    + §\n      Go.\n  end\nend\n"],
  ["after two marks", "scene start\n  choose\n    * * §\n      Go.\n  end\nend\n"],
  ["before a comment", "scene start\n  choose\n    * § // quiet\n      Go.\n  end\nend\n"],
  ["in an option of an arm", "scene start\n  choose\n    cycle\n      | * §\n          Go.\n      | * B\n    end\n  end\nend\n"],
];

const LINE_PLACES: [string, string][] = [
  ["a line of a scene", "scene start\n  Go on.\n  §\nend\n"],
  ["a line of a branch", "branch side\n  §\nend\n"],
  ["a line of an `if`", "scene start\n  if true then\n    §\n  end\nend\n"],
  ["a line under an option", "scene start\n  choose\n    * Go\n      §\n  end\nend\n"],
  ["a line under `then`", "scene start\n  choose\n    * Go\n  then\n    §\n    On.\n  end\nend\n"],
];

const ARM_PLACES: [string, string][] = [
  ["an arm after its `|`", "scene start\n  cycle\n    | §\n    | b\n  end\nend\n"],
  ["an arm after its `=>`", "scene start\n  match 1\n    | 1 => §\n    | other => b\n  end\nend\n"],
  ["the line below an arm's `|`", "scene start\n  cycle\n    |\n      §\n    | b\n  end\nend\n"],
];

const OTHER_PLACES: [string, string][] = [
  ["later in an option's text", "scene start\n  choose\n    * Go §\n  end\nend\n"],
  ["the line below a mark that stands alone", "scene start\n  choose\n    *\n      §\n  end\nend\n"],
  ["later in a line of text", "scene start\n  Go §\nend\n"],
  ["later in an arm's text", "scene start\n  cycle\n    | go §\n    | b\n  end\nend\n"],
  ["an arm of a one-line alternator", "scene start\n  cycle | §\nend\n"],
  ["a dialogue block", "scene start\n  BUNNY:\n    One.\n    §\nend\n"],
  ["a `:` block", "scene start\n  :\n    One.\n    §\nend\n"],
  ["an option's mark in a `:` block", "scene start\n  :\n    * §\nend\n"],
  ["a function", "function f()\n  §\nend\n"],
  ["a comment", "scene start\n  // §\nend\n"],
];

describe("label keyword hover", () => {
  test.each([...OPTION_PLACES, ...LINE_PLACES, ...ARM_PLACES])("explains `label` on %s", async (_place, source) => {
    const text = source.replace("§", "label sore");
    const index = text.indexOf("label sore");
    const hover = await hoverAt(text, index + 1);
    expect(hover?.marked).toBe("label");
    expect(hover?.value).toContain("names the place where it stands");
    expect(hover?.value).toContain("`-> NAME` goes there and plays what comes after the label");
    expect(hover?.value).toContain("`count.visits(-> NAME)`");
    expect(hover?.value).toContain("docs/guide/Choices.md#labels-name-a-place-or-an-option");
    expect((await hoverAt(text, index + "label s".length))?.value ?? "").not.toBe(hover?.value);
  });

  it("gives no help where the word is text", async () => {
    for (const text of ["scene start\n  The label sore\nend\n", "scene start\n  choose\n    * \\label sore\n  end\nend\n"]) {
      expect((await hoverAt(text, text.indexOf("label") + 1))?.value ?? "", text).not.toContain("names the place");
    }
  });

  it("shows an example that compiles", { timeout: COMPILE_HANG_GUARD_MS }, () => {
    const example = /```sparkdown\n([\s\S]*?)\n```/.exec(LABEL_KEYWORD_DOCUMENTATION)![1]!;
    const { diagnostics } = programCompiler({ [MAIN_URI]: `scene start\n${example}\nend\n` }).compile().program;
    expect(Object.values(diagnostics ?? {}).flat().filter(({ severity }) => severity === 1)).toEqual([]);
  });
});

describe("label keyword completion", () => {
  const labelItem = (source: string, trigger?: string) =>
    complete(source, { trigger }).items.find((item) => item.label === "label");

  test.each([...OPTION_PLACES, ...LINE_PLACES, ...ARM_PLACES])(
    "offers `label` on %s and writes the text the grammar reads as a label",
    (_place, source) => {
      const item = labelItem(source.replace("§", "la@1"));
      expect(item?.insertText).toBe("label ");
      expect((item?.documentation as { value: string }).value).toBe(LABEL_KEYWORD_DOCUMENTATION);
      expect(readsLabel(source.replace("§", `${item!.insertText}sore`))).toBe(true);
    },
  );

  test.each(OTHER_PLACES)("offers no `label` in %s", (_place, source) => {
    expect(readsLabel(source.replace("§", "label sore"))).toBe(false);
    expect(labelItem(source.replace("§", "la@1"))).toBeUndefined();
  });

  it("offers no `label` before text that would be read as its name", () => {
    expect(labelItem("scene start\n  choose\n    * la@1 Pick the lock\n  end\nend\n")).toBeUndefined();
    expect(labelItem("scene start\n  la@1 Pick the lock\nend\n")).toBeUndefined();
  });

  it("offers no `label` for a word that does not begin it", () => {
    expect(labelItem("scene start\n  choose\n    * lo@1\n  end\nend\n")).toBeUndefined();
  });

  it("offers `label` and the characters at an empty option on request, and nothing when a space is typed", { timeout: COMPILE_HANG_GUARD_MS }, () => {
    const definition = 'define character.bunny {\n  name = "BUNNY"\n}\n\n';
    const option = (text: string) => `${definition}scene start\n  choose\n    * ${text}\n  end\nend\n`;
    const program = compileProject(option("Go"));
    expect(complete(option("@1"), { program }).labels).toEqual(["bunny", "label"]);
    expect(complete(option("@1"), { program, trigger: " " }).labels).toEqual([]);
    expect(complete(option("l@1"), { program }).labels).toEqual(["label"]);
    expect(complete(option("b@1"), { program }).labels).toEqual(["bunny"]);
  });
});
