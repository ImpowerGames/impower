import { expect, test } from "vitest";
import { captureProgramAssets } from "../../src/program/programSceneAssets";
import { programSession } from "../program/programHarness";

const beatsOf = (line: string) => {
  const session = programSession(`scene start\n  ${line}\nend\nscene away\n  Away.\nend\n`);
  return captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
};

test.each([
  ["an option that only diverts stands first", '{cycle | -> away | "b" end}'],
  ["words stand before the option that diverts", 'Line {cycle | -> away | "b" end}'],
  ["no option diverts", '{cycle | "a" | "b" end}'],
])("a line has text in its scene's capture when %s", (_when, line) => {
  expect(beatsOf(line).map(({ text }) => text)).toEqual([true]);
});
