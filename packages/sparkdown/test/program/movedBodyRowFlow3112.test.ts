import { describe, expect, it } from "vitest";
import { TRANSACTIONS } from "../incremental/editCases";
import { type Edit, replaceEdit } from "../incremental/incremental";
import { bodyRowsAwayFromTheirHolder, editingSession, scriptProject } from "./packedProgramHarness";

const SOURCE = `store hp = 100

scene first
  Hello.
end

scene second
  if hp > 1 then
    Strong.
    if hp > 2 then
      Stronger.
    end
  else
    Weak.
  end
  choose
    * Left
      You go left.
      if hp > 3 then
        You run.
      end
    * Right
      You go right.
  end
end
`;

const afterEdit = (source: string, changes: readonly Edit[]) => {
  const editing = editingSession(scriptProject("moved", [["main.sd", source]]));
  expect(editing.compile()).toBeDefined();
  const incremental = editing.edit(changes);
  const cold = editingSession(scriptProject("moved", [["main.sd", editing.text]])).compile();
  expect(incremental).toBeDefined();
  expect(cold).toBeDefined();
  return { incremental: bodyRowsAwayFromTheirHolder(incremental!), cold: bodyRowsAwayFromTheirHolder(cold!) };
};

describe("an incremental compile gives the bodies of a statement that joins another scene that scene's flow (I-3112)", () => {
  it("rewrites the body rows of the statements a removed scene header moves into the scene above", () => {
    const rows = afterEdit(SOURCE, [replaceEdit(SOURCE, "end\n\nscene second\n", "")]);
    expect(rows.cold).toEqual([]);
    expect(rows.incremental).toEqual([]);
  });

  it.each(["fuzzed transaction 112", "fuzzed transaction 142"])(
    "rewrites them after the incremental parser's %s",
    (name) => {
      const transaction = TRANSACTIONS.find((candidate) => candidate.name === name)!;
      const rows = afterEdit(transaction.source, transaction.changes);
      expect(rows.cold).toEqual([]);
      expect(rows.incremental).toEqual([]);
    },
  );
});
