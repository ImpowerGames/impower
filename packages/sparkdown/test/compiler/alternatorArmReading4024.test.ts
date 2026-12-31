import { describe, expect, test, vi } from "vitest";
import { collectLuauLints } from "../../src/compiler/lint/collectLuauLints";
import * as alternatorParts from "../../src/compiler/typecheck/bridge/alternatorParts";
import { sparkdownUnits } from "../../src/compiler/typecheck/bridge/LuauDocumentChecker";
import { isAlternatorExpr } from "../../src/compiler/typecheck/bridge/readLuauAst";
import { visitAst } from "../../src/compiler/typecheck/luau/Ast";
import { textOf } from "../luau-conformance/flowBodies";
import { parseSource } from "./grammarSnapshot";

describe("the arms that the lints and the type checker share (I-4024)", () => {
  const text = textOf([
    "function f()",
    "  local n = 1",
    "  return queue | cycle | n | 2 end | 3 end",
    "end",
    "scene start",
    "  Shown {cycle | 1 | 2 end}.",
    "  queue",
    "    | One.",
    "    | Two.",
    "  end",
    "end",
  ]);

  test("are read once for both, of an alternator in a function, and once for the lints, of one in shown text", () => {
    const read = vi.spyOn(alternatorParts, "armsOf");
    const tree = parseSource(text);
    sparkdownUnits(tree, text);
    collectLuauLints(tree, (from, to) => text.slice(from, to));
    sparkdownUnits(tree, text);
    const starts = read.mock.calls.map(([alternator]) => text.slice(alternator.from, alternator.from + 9));
    read.mockRestore();
    expect(starts).toEqual(["queue | c", "cycle | n", "cycle | 1"]);
  });

  test("are no part of the tree that the type checker is given", () => {
    const found: number[] = [];
    visitAst(sparkdownUnits(parseSource(text), text).prelude.root, {
      visit: (node) => {
        if (isAlternatorExpr(node)) found.push(node.arms.length);
        return true;
      },
    });
    expect(found).toEqual([0]);
  });
});
