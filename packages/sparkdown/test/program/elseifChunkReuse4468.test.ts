import { describe, expect, it } from "vitest";
import { CONFIG, quiet, surface, update } from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler } from "./programHarness";

interface Case {
  name: string;
  before: string;
  find: string;
  insert: string;
}

const CASES: Case[] = [
  {
    name: "the edit takes the condition away",
    before: "scene\nif t\nT=1\nelseif 1",
    find: "1",
    insert: "\nif end",
  },
  {
    name: "the edit takes away a condition that reads what the if reads",
    before:
      "scene LOGIC_0\n  if count > 2 then\n    const EXTRA = 1\nRO: Many {count\n} in 0.\n  elseif count == 1 then\n",
    find: "1\nRO",
    insert: "\n  if flag then\n    Flag.\n  end\n:",
  },
  {
    name: "the edit gives the condition back",
    before: "scene\nif t\nT=\nif end\nelseif 1",
    find: "\nif end",
    insert: "1",
  },
  {
    name: "the edit takes the second elseif's condition away",
    before: "scene\nif t\nT=1\nelseif 1\nA=1\nelseif 2",
    find: "A=1",
    insert: "A=\nif end",
  },
  {
    name: "the edit gives the first elseif the second one's condition",
    before:
      "scene\nif t then\nT=1\nelseif 1 then\n5\nelse\n6\nelseif 2 then\nB=1\nend\n",
    find: "1",
    insert: "if u then 4",
  },
  {
    name: "the edit is in the body of a repeat",
    before: "store t = 1\nscene\nrepeat\nT=1\nuntil t == 1\n",
    find: "T=1",
    insert: "T=\nrepeat",
  },
  {
    name: "the edit leaves the condition alone",
    before: "store t = 1\nscene\nif t == 2 then\nT=1\nelseif t == 1 then\nU=1\nend\n",
    find: "T=1",
    insert: "T=2\nT=3",
  },
];

function compiledBothWays({ before, find, insert }: Case) {
  const edited = programCompiler({ [MAIN_URI]: before }, CONFIG);
  quiet(() => edited.compile());
  const at = before.indexOf(find);
  const after = update(edited.compiler, before, 2, at, at + find.length, insert);
  const cold = programCompiler({ [MAIN_URI]: after }, CONFIG);
  const read = (c: typeof cold) => {
    const compiled = quiet(() => surface(c.compile().program));
    return { ...compiled, tree: c.compiler.documents.tree(MAIN_URI)!.toString() };
  };
  return { incremental: read(edited), cold: read(cold) };
}

describe("a condition after an edit inside the body above it (I-4468)", () => {
  for (const each of CASES) {
    it(`compiles as a cold compile does: ${each.name}`, () => {
      const { incremental, cold } = compiledBothWays(each);
      expect(cold.chunks).not.toBeNull();
      expect(incremental).toEqual(cold);
    });
  }
});
