import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { describe, expect, test } from "vitest";
import { type DocumentSymbol } from "vscode-languageserver";
import { getDocumentSymbols } from "../../src/utils/providers/getDocumentSymbols";
import { typeNamesInScope } from "../../src/utils/providers/typeNamesInScope";
import { getParentSectionPath } from "../../src/utils/syntax/getParentSectionPath";
import { formatSource } from "../formatter/formatSource";
import { labelsAt } from "./completionHarness";

const URI = "file:///flows.sd";

const openScript = (text: string) => {
  const documents = new SparkdownDocumentRegistry(["declarations"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return { document: documents.get(URI)!, annotations: documents.annotations(URI), tree: documents.tree(URI)! };
};

const pathOfEachLine = (text: string) => {
  const { document, tree } = openScript(text);
  return text
    .trimEnd()
    .split("\n")
    .map((line, index) => {
      const offset = document.offsetAt({ line: index, character: line.length });
      const path = getParentSectionPath(getStack<SparkdownNodeName>(tree, offset, -1), (from, to) => document.read(from, to));
      return `${line.trim()} | ${path.join(".")}`;
    });
};

const outlineOf = (text: string) => {
  const { document, annotations, tree } = openScript(text);
  const show = ({ name, range, children }: DocumentSymbol, depth: number): string[] => [
    `${"  ".repeat(depth)}${name} ${range.start.line + 1}-${range.end.line + 1}`,
    ...(children ?? []).flatMap((child) => show(child, depth + 1)),
  ];
  return getDocumentSymbols(document, annotations, tree).flatMap((symbol) => show(symbol, 0));
};

const unindented = (text: string) => text.replaceAll(/^ +/gm, "");

interface FlowCase {
  title: string;
  formatted: string;
  paths: string[];
  outline: string[];
}

const CASES: FlowCase[] = [
  {
    title: "a branch inside a scene",
    formatted: `scene kitchen
  Morning light.
  branch tea
    The kettle sings.
  end
  You sit down.
end
Night falls.
`,
    paths: [
      "scene kitchen | ",
      "Morning light. | kitchen",
      "branch tea | kitchen",
      "The kettle sings. | kitchen.tea",
      "end | kitchen.tea",
      "You sit down. | kitchen",
      "end | kitchen",
      "Night falls. | ",
    ],
    outline: ["kitchen 1-7", "  tea 3-5"],
  },
  {
    title: "a scene closed by the next scene header",
    formatted: `scene kitchen
  Morning light.

scene hallway
  It is dark.
end
Night falls.
`,
    paths: [
      "scene kitchen | ",
      "Morning light. | kitchen",
      " | kitchen",
      "scene hallway | ",
      "It is dark. | hallway",
      "end | hallway",
      "Night falls. | ",
    ],
    outline: ["kitchen 1-3", "hallway 4-6"],
  },
  {
    title: "a branch closed by the next branch header",
    formatted: `scene kitchen
  branch tea
    The kettle sings.
  branch coffee
    The mill rattles.
  end
  You sit down.
end
Night falls.
`,
    paths: [
      "scene kitchen | ",
      "branch tea | kitchen",
      "The kettle sings. | kitchen.tea",
      "branch coffee | kitchen",
      "The mill rattles. | kitchen.coffee",
      "end | kitchen.coffee",
      "You sit down. | kitchen",
      "end | kitchen",
      "Night falls. | ",
    ],
    outline: ["kitchen 1-8", "  tea 2-3", "  coffee 4-6"],
  },
  {
    title: "a stray end after a closed scene",
    formatted: `scene kitchen
  Morning light.
end
end
Night falls.

scene hallway
  It is dark.
end
`,
    paths: [
      "scene kitchen | ",
      "Morning light. | kitchen",
      "end | kitchen",
      "end | ",
      "Night falls. | ",
      " | ",
      "scene hallway | ",
      "It is dark. | hallway",
      "end | hallway",
    ],
    outline: ["kitchen 1-3", "hallway 7-9"],
  },
  {
    title: "a branch outside any scene",
    formatted: `branch tea
  The kettle sings.
end
Night falls.
`,
    paths: ["branch tea | ", "The kettle sings. | tea", "end | tea", "Night falls. | "],
    outline: ["tea 1-3"],
  },
];

describe.each(CASES)("$title", ({ formatted, paths, outline }) => {
  test("the section path of each line", () => {
    expect(pathOfEachLine(formatted)).toEqual(paths);
  });

  test("the outline", () => {
    expect(outlineOf(formatted)).toEqual(outline);
  });

  test("the formatted text", () => {
    expect(formatSource(unindented(formatted))).toBe(formatted);
    expect(formatSource(formatted)).toBe(formatted);
  });
});

describe("formatting leaves the text outside a block at its own column", () => {
  test.each([
    [
      "below a scene whose end follows code on its line",
      `scene start
  cups = 1; end

store cups = 0
`,
    ],
    [
      "below a branch whose end follows code on its line",
      `scene start
  branch stairs
    steps = 1; end
  The floor creaks.
end
`,
    ],
    [
      "below an end after a one-line if",
      `scene start
  if ready then
    cups = 1
  end end
Night falls.
`,
    ],
  ])("%s", (_, formatted) => {
    expect(formatSource(formatted)).toBe(formatted);
    expect(formatSource(unindented(formatted))).toBe(formatted);
  });
});

test("a function inside a closed branch outside any scene is indented with the branch", () => {
  const formatted = `branch tea
  The kettle sings.
  function pour(cup)
    return cup
  end
  You sit down.
end
Night falls.
`;
  expect(formatSource(formatted)).toBe(formatted);
  expect(formatSource(unindented(formatted))).toBe(formatted);
});

test("a function ends the body of a scene or branch that has no end", () => {
  const formatted = `scene kitchen
  Morning light.

function pour(cup)
  return cup
end
You sit down.
`;
  expect(formatSource(formatted)).toBe(formatted);
  expect(formatSource(formatted.replace("scene", "branch"))).toBe(formatted.replace("scene", "branch"));
});

describe("end is offered where the scene or branch around the cursor has none", () => {
  const script = (inTea: string, inCoffee: string, after: string) => `scene kitchen
  branch tea
    & x = 1
    ${inTea}
  branch coffee
    & x = 2
    ${inCoffee}
  end
  & x = 3
  ${after}
end
`;

  test("in the branch the next header closes", () => {
    expect(labelsAt(script("& f(function() @0 end)", "", ""))).toContain("end");
  });

  test("not in the closed branch after it, nor in the scene around both", () => {
    expect(labelsAt(script("", "& f(function() @0 end)", ""))).not.toContain("end");
    expect(labelsAt(script("", "", "& f(function() @0 end)"))).not.toContain("end");
  });
});

const UNCLOSED_THEN_CLOSED = `scene kitchen
  & type Tea = number
  Morning light.

scene hallway
  & type Dust = number
  It is dark.
end
Night falls.
`;

test("a type of a scene the next header closed is not in scope after that next scene", () => {
  const { document, tree } = openScript(UNCLOSED_THEN_CLOSED);
  const aliasesAt = (text: string) =>
    typeNamesInScope(tree, UNCLOSED_THEN_CLOSED.indexOf(text) + 1, (from, to) => document.read(from, to)).aliases;
  expect(aliasesAt("Morning light.")).toEqual(["Tea"]);
  expect(aliasesAt("It is dark.")).toEqual(["Dust"]);
  expect(aliasesAt("Night falls.")).toEqual([]);
});

test("a definition can be amended after a closed scene that follows an unclosed one", () => {
  expect(labelsAt(`${UNCLOSED_THEN_CLOSED}replace @0`)).toContain("layout");
  expect(labelsAt(UNCLOSED_THEN_CLOSED.replace("  It is dark.", "replace @0"))).not.toContain("layout");
});

test.each(["override", "replace", "define", "store"])("the word %s completes below a closed scene that follows an unclosed one", (word) => {
  const typed = word.slice(0, 2);
  expect(labelsAt(`${UNCLOSED_THEN_CLOSED}${typed}@0`)).toContain(word);
  expect(labelsAt(UNCLOSED_THEN_CLOSED.replace("  It is dark.", `${typed}@0`))).not.toContain(word);
});
