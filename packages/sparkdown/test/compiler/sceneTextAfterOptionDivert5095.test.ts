import { expect, test } from "vitest";
import { captureProgramAssets } from "../../src/program/programSceneAssets";
import { errorsOf, programSession } from "../program/programHarness";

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

test.each([
  ["nothing", "-> away"],
  ["a table of variables", "-> given({ a = x, b = x })"],
])("a picture whose every option only diverts has no text when a divert passes %s", (_what, divert) => {
  const session = programSession(
    [
      "store x = 1",
      "scene start",
      `  [[show backdrop]] .. cycle | ${divert} | -> away ..`,
      "end",
      "scene away",
      "  Away.",
      "end",
      "scene given(what)",
      "  Given.",
      "end",
      "",
    ].join("\n"),
  );
  expect(errorsOf(session.program)).toEqual([]);
  const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
  expect(beats.map(({ text }) => !!text)).toEqual([false]);
});
