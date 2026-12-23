import { describe, expect, test } from "vitest";
import { programSession } from "../program/programHarness";
import { testVm } from "../engineUnderTest";
import { script } from "./storyVmHarness";
import type { ProgramRoot, SequenceRow } from "../../src/program/ProgramRoot";
import { addressOf, blockCount, chunkId, codeWords } from "../../src/program/ProgramChunk";
import { vmBackendUnderTest } from "../vmUnderTest";

const STORY = script(
  "store mood = 1",
  "store twice = function(n)",
  "  if n > 1 then",
  "    return n * 2",
  "  end",
  "  return n",
  "end",
  "",
  "function count(x)",
  "  for i = 1, 2 do",
  "    x = x + i",
  "  end",
  "  return x",
  "end",
  "",
  "scene start",
  "  First.",
  "  if mood == 1 then",
  "    Calm.",
  "  else",
  "    Cross.",
  "  end",
  "  choose",
  "    * [Stay]",
  "      Stayed.",
  "    * [Go]",
  "      Went.",
  "  end",
  "  Last.",
  "end",
  "",
  "scene other",
  "  Elsewhere.",
  "end",
);

const addressesOf = (root: ProgramRoot): number[] => {
  const out: number[] = [];
  const visit = (row: SequenceRow) => {
    for (const chunk of row.arrays.chunks) {
      for (let offset = 0; offset <= codeWords(chunk) + 1; offset += 1) {
        out.push(addressOf(chunkId(chunk), offset));
      }
      for (let k = 0; k < blockCount(chunk); k += 1) {
        const body = root.body(chunk, k);
        if (body) visit(body);
      }
    }
  };
  const uris = new Set<string>();
  for (const row of root.flowSequences()) {
    uris.add(row.uri);
    visit(row);
  }
  for (const uri of uris) {
    const declarations = root.declarations(uri);
    if (declarations) visit(declarations);
  }
  return out;
};

describe("placedInstructions gives the addresses a saved instruction places back unchanged (I-3498)", () => {
  test("in the program the addresses come from, address by address and in bulk", () => {
    const session = programSession(STORY);
    const { vm } = testVm(session.root);
    const addresses = addressesOf(session.root);
    const roundTrip = addresses.filter((address) => {
      const saved = vm.savedInstruction(address);
      return saved !== null && vm.placeSavedInstruction(saved) === address;
    });
    expect(roundTrip.length).toBeGreaterThan(0);
    expect(roundTrip.length).toBeLessThan(addresses.length);
    expect(vm.placedInstructions(addresses)).toEqual(roundTrip);
    for (const address of addresses) {
      expect(vm.placedInstructions([address])).toEqual(roundTrip.includes(address) ? [address] : []);
    }
  });

  test("after an edit, for addresses taken from the program before it", () => {
    const session = programSession(STORY);
    const { vm } = testVm(session.root);
    const before = addressesOf(session.root);
    const placedBefore = vm.placedInstructions(before);
    vmBackendUnderTest.update(vm, session.edit("    Calm.", "    Calm and still."));
    const roundTrip = before.filter((address) => {
      const saved = vm.savedInstruction(address);
      return saved !== null && vm.placeSavedInstruction(saved) === address;
    });
    expect(roundTrip.length).toBeGreaterThan(0);
    expect(roundTrip.length).toBeLessThan(placedBefore.length);
    expect(vm.placedInstructions(before)).toEqual(roundTrip);
    expect(vm.placedInstructions([1e9])).toEqual([]);
  });
});
