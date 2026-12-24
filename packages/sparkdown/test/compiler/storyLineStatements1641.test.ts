import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { parseSource } from "./grammarSnapshot";
import { officialErrorList } from "./officialSyntax";

const SCENE = "scene start\n  ";

const syntaxErrors = (source: string): string[] =>
  Object.values(compileScript(source).program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map(({ range: { start, end }, message }) => `${start.line}:${start.character}-${end.line}:${end.character} ${typeof message === "string" ? message : message.value}`)
    .filter((error) => !/must be inside a scene or branch|must be at the top level|no scene named/.test(error))
    .sort();

const shifted = (errors: string[], line: number, column: number): string[] =>
  errors
    .map((error) => error.replace(/^(\d+):(\d+)-(\d+):(\d+)/, (_, l, c, m, d) => `${+l + line}:${+c + column}-${+m + line}:${m === l ? +d + column : d}`))
    .map((error) => error.replace(/at column (\d+)/, (_, c) => `at column ${+c + column}`))
    .map((error) => error.replace(/at line (\d+)/, (_, l) => `at line ${+l + line}`))
    .sort();

const lineNodes = (source: string, from: number): string[] => {
  const nodes: string[] = [];
  const to = source.indexOf("\n", from);
  for (let node = parseSource(source).topNode.firstChild; node; node = node.nextSibling) {
    if (node.to > from && node.from < to && node.name !== "Newline") nodes.push(`${node.name.replace(/_c\d+$/, "")} ${source.slice(node.from, node.to).trim()}`);
  }
  return nodes;
};

const shownText = (source: string): string[] => {
  const text: string[] = [];
  parseSource(source).iterate({
    enter: ({ name, from, to }) => {
      if (name === "TextChunk") text.push(source.slice(from, to));
    },
  });
  return text;
};

const REJECTED = [
  "x = 1 ? 2",
  "x = 1; hello",
  "x = 1; He left the room",
  "x = 1;; y = 2",
  "x = 1; * 2",
  "x = 1; // note",
  "x = 1; then he left",
  "x = 1; y == 2",
  "x = 1; 5; y = 2",
  "x = 1 then he left",
  "x = (a ]",
  "x = { 1 ); y = 2",
  "x = 1 } y",
];

describe("a story line reports Luau's errors for what follows its first statement", () => {
  test.each(REJECTED)("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(syntaxErrors(`${line}\nscene start\nend\n`)).toEqual(shifted(official, 0, 0));
    expect(shownText(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(["Shown."]);
  });

  test.each([
    "local x = 1; hello",
    "local x = 1;; local y = 2",
    "local; y = 2",
    "local x = 1; // note",
    "local x = 1 ? 2",
    "local x = 1 2; y = 3",
    "local x = 1 2,",
    "local x hello there",
    "local x = 1 # tag",
    "local x = 1 --[[c]] hello",
    "local x --[[c]] hello",
    "local x = 1 then he left",
    "local x = (a ]",
    "local x = 1 ) y",
  ])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(shownText(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(["Shown."]);
  });
});

describe("text after a block's `end` is Luau on a line that begins with a declaration or an assignment", () => {
  test.each([
    "x = 1; if x == 1 then y = 3 end He left",
    "local x = 1; do y = 2 end Hello there",
    "x = 1 for i = 1, 2 do y = i end He left",
    "x = 1; do y = 2 end [[pic]]",
    "x = 1; while x < 2 do x += 1 end 5; y = 2",
  ])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(shownText(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(["Shown."]);
  });
});

describe("an option's line reports Luau's errors and shows nothing of what Luau rejects", () => {
  test.each(["x = 1; hello", "x = 1 ? 2", "local x = 1 hello", "x = 1; y(1) hello", "x = 1; do y = 3 end He left", "x = 1; 5; y = 2", "do x = 1; hello end"])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    const source = `scene start\n  cycle\n  | ${line}\n  | Shown.\n  end\nend\n`;
    expect(syntaxErrors(source)).toEqual(shifted(official, 2, 4));
    expect(shownText(source)).toEqual(["Shown."]);
  });
});

describe("text left over after a declaration that ends in a `.` is reported once, in Luau's words", () => {
  const line = "local x = 1 He left.";
  test.each([
    ["before a line of story", "  Shown.\n"],
    ["before the scene's `end`", ""],
    ["before another statement", "  local y = 2\n"],
  ])("%s", (_name, after) => {
    const starts = (errors: string[]) => errors.map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "));
    const found = syntaxErrors(`${SCENE}${line}\n${after}end\n`);
    expect(starts(found)).toEqual(starts(shifted(officialErrorList(`${line}\n`), 1, 2)));
    expect(found).toEqual([
      "1:14-1:16 Incomplete statement: expected assignment or a function call",
      "1:17-1:22 Incomplete statement: expected assignment or a function call",
      "1:22-2:0 Expected identifier, got <eof>",
    ]);
  });
});

describe("a call left open on a story line reports Luau's error at that line", () => {
  test.each(["x = 1; y(", "x = 1; y(z; w = 2", "x = 1; y(z, w", "local x = 1 y(z"])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(shifted(official, 1, 2));
  });
});

describe("each statement of a story line has its own extent", () => {
  test.each([
    ["at the top level", "", "store"],
    ["in a scene", SCENE, "local"],
  ])("%s", (_name, before, keyword) => {
    const source = `${before}${keyword} n = 5; ${keyword} q = 1; get() m = 2\n${before ? "end\n" : ""}`;
    expect(lineNodes(source, before.length)).toEqual([
      `LuauSparkdownVariableDefinition ${keyword} n = 5`,
      "LuauSparkdownStatementSeparator ;",
      `LuauSparkdownVariableDefinition ${keyword} q = 1`,
      "LuauSparkdownStatementSeparator ;",
      "LuauSparkdownExplicitStatement get()",
      "LuauSparkdownReassignment m = 2",
    ]);
  });
});
