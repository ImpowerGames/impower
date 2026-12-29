import { expect, test } from "vitest";
import { loadProgram } from "../../src/program/loadProgram";
import { packProgram } from "../../src/program/packProgram";
import { programListing } from "../programListing";
import { firstDifference } from "./packedProgramHarness";
import { programSession } from "./programHarness";

const SCRIPT = "scene start\n  I said <pitch*=2>*no*</pitch>, <pitch*>twice.\nend\n";

test("a pitch* tag and its closing tag survive packing and loading (I-4661)", () => {
  const { root } = programSession(SCRIPT);
  const packed = packProgram(root);
  const loaded = loadProgram(packed);
  expect(loaded.table.tags.filter(({ name }) => name.startsWith("pitch"))).toEqual([
    { name: "pitch*", argument: "2", value: 2 },
    { name: "pitch", closes: true },
    { name: "pitch*", value: 1 },
  ]);
  expect(programListing(loaded)).toEqual(programListing(root));
  expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
});
