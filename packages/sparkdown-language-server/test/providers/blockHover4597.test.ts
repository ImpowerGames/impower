import { expect, test } from "vitest";
import { typedDocument } from "./typedCompletionHarness";

const KIND = "define item {\n  stats { strength = 3, twice = function(n: number): number return n * 2 end }\n  notes: { [string]: any } = { first = 1 }\n}\n";
const SCRIPT = `${KIND}define item.axe {
  @1stats { @2strength = 1 }
}
define item.bow {
  @3stats = @4mine
}
store mine = { strength = 1 }
scene start
  local notes = { first = 2 }
  local made = new item { stats = @5mine }
  & item.axe.@6stats = @7mine
  & item.axe.@8notes = @9notes
end
`;

test("a hover on a definition's block, or on a table given to it, shows no type that only the checker has (I-4597)", async () => {
  const { hover } = await typedDocument(SCRIPT);
  const shown: Record<string, string | undefined> = {};
  for (const marker of "123456789") shown[marker] = (await hover(marker))?.value.split("\n")[1];
  expect(shown).toEqual({
    1: undefined,
    2: undefined,
    3: undefined,
    4: "store mine = { strength = 1 }",
    5: "mine: { strength: number }",
    6: "stats: { strength: any, twice: any }",
    7: "mine: { strength: number }",
    8: "notes: { [string]: any }",
    9: "notes: { [string]: any, first: number }",
  });
});
