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
    .map((error) => error.replace(/^(\d+):(\d+)-(\d+):(\d+)/, (_, l, c, m, d) => `${+l + line}:${+c + column}-${+m + line}:${+d + column}`))
    .sort();

const lineNodes = (source: string, from: number): string[] => {
  const nodes: string[] = [];
  const to = source.indexOf("\n", from);
  for (let node = parseSource(source).topNode.firstChild; node; node = node.nextSibling) {
    if (node.to > from && node.from < to && node.name !== "Newline") nodes.push(`${node.name.replace(/_c\d+$/, "")} ${source.slice(node.from, node.to).trim()}`);
  }
  return nodes;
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
];

describe("a story line reports Luau's errors for what follows its first statement", () => {
  test.each(REJECTED)("%s", (line) => {
    const official = officialErrorList(line);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(syntaxErrors(`${line}\nscene start\nend\n`)).toEqual(shifted(official, 0, 0));
  });

  test.each(["local x = 1; hello", "local x = 1;; local y = 2", "local; y = 2", "local x = 1; // note"])("%s", (line) => {
    const official = officialErrorList(line);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\nend\n`)).toEqual(shifted(official, 1, 2));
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
