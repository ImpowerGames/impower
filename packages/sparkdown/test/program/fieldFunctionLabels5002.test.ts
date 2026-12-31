import { describe, expect, test } from "vitest";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { replaceEdit } from "../incremental/incremental";
import { editingSession, scriptProject } from "./packedProgramHarness";

const session = (source: string) => editingSession(scriptProject("labels", [["main.sd", source]]));

const labelsBy = (root: ProgramRoot, read: (symbol: number) => string): string[] =>
  root.table.symbols
    .flatMap((_, symbol) => (root.functionEntry(symbol) ? [read(symbol)] : []))
    .sort();

const shown = (root: ProgramRoot) => labelsBy(root, (symbol) => root.shownLabelOf(symbol));

const identities = (root: ProgramRoot) => labelsBy(root, (symbol) => root.labelOf(symbol));

const FILLER = Array.from({ length: 12 }, (_, i) => `      reached = reached + ${i}\n`).join("");

const SCRIPT = `store reached = 0
define pet {
  handler = function() return 1 end
  function speak()
    local t = { word = function() return 2 end }
    return t
  end
}
scene start
  Shown {make()}.
  done
end
function make()
  local t = {
    foo = function()
${FILLER}      if reached > 1 then
        local deep = { inner = function() return 1 end }
        local function named() return deep end
        return named
      end
${FILLER}    end,
    other = function() end,
  }
  function t.decl()
${FILLER}    return function() return 3 end
  end
  return t.foo
end
`;

const RENAMES: [title: string, find: string, insert: string, was: string, now: string][] = [
  ["a field", "foo = function", "bar = function", "make.foo", "make.bar"],
  ["a field of a nested table's function", "inner = function", "bar = function", "make.foo.inner", "make.foo.bar"],
  ["a declared field", "function t.decl", "function t.bar", "make.decl", "make.bar"],
  ["a field of a definition", "handler = function", "bar = function", "handler", "bar"],
  ["a method of a definition", "function speak", "function bark", "speak", "bark"],
];

describe("an edit that renames a function's field (I-5002)", () => {
  test.each(RENAMES)("%s: the compile and the packed update show the new name", (_title, find, insert, was, now) => {
    const editing = session(SCRIPT);
    const before = editing.compile()!;
    expect(shown(before)).toContain(was);
    const loaded = loadProgram(packProgram(before));
    const after = editing.edit([replaceEdit(SCRIPT, find, insert)])!;
    const cold = session(editing.text).compile()!;
    const updated = loadProgramUpdate(loaded, packProgramUpdate(after, before));

    expect(shown(cold)).toContain(now);
    expect(shown(cold)).not.toContain(was);
    expect(shown(after)).toEqual(shown(cold));
    expect(shown(updated)).toEqual(shown(cold));
    expect(packProgram(updated)).toEqual(packProgram(after));
  });

  test.each(RENAMES)("%s: every function keeps its symbol and the label it is identified by", (_title, find, insert) => {
    const editing = session(SCRIPT);
    const before = editing.compile()!;
    const after = editing.edit([replaceEdit(SCRIPT, find, insert)])!;
    const bySymbol = (root: ProgramRoot) =>
      root.table.symbols.flatMap((_, symbol) => (root.functionEntry(symbol) ? [[symbol, root.labelOf(symbol)]] : []));
    expect(bySymbol(after)).toEqual(bySymbol(before));
    expect(identities(after).join(" ")).not.toContain("=");
  });

  test("two functions of one field name are identified apart", () => {
    const root = session("function f()\n  return { go = function() end }, { go = function() end }\nend\nscene start\n  A.\nend\n").compile()!;
    expect(shown(root).filter((label) => label === "f.go")).toHaveLength(2);
    expect(new Set(identities(root)).size).toBe(identities(root).length);
  });
});
