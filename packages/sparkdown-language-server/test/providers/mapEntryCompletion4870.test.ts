// @vitest-environment node
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";

const KINDS = `type Point = { x: number, y: number? }

define hero {
  points: { [string]: Point } = { a = { x = 1 } }
  spots {
    ...: Point
  }
  loose {
    ...
  }
}

`;

let program: SparkProgram;

const inEntry = (property: string, entry: string) =>
  complete(`${KINDS}define hero.bob {\n  ${property} {\n    ${entry} {\n      @1\n    }\n  }\n}\n`, { program }).labels;

describe("the names in an entry of a map (I-4870)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(`${KINDS}define hero.kim {\n}\n`);
  }, 300000);

  it.each([
    ["points", "a"],
    ["points", "b"],
    ["spots", "b"],
  ])("offers those of the type in `%s`, under `%s`", (property, entry) => {
    expect([...inEntry(property, entry)].sort()).toEqual(["declare", "x", "y"]);
  });

  it("offers none in an open block without a type", () => {
    expect(inEntry("loose", "b").filter((label) => label === "x" || label === "y")).toEqual([]);
  });
});
