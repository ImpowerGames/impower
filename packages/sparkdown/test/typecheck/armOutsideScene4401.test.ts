import { afterAll, expect, test } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { check, extended, lines, missing } from "./undeclaredPropertyReports";

afterAll(disposeAnalyses);

const DEFINITIONS = lines("define character.hero {", '  name = "Hero"', "}", "store hp = 1");
const ARM = [
  "queue",
  "|",
  "  & local a = character.hero.one",
  "  & hp = character.hero.two",
  "  & print(character.hero.three)",
  "  & character.hero.four = 2",
  "  Shown {a}{character.hero.five}.",
  "end",
];
const WARNINGS = [missing("one", "hero"), missing("two", "hero"), missing("three", "hero"), extended("four", "character `hero`"), missing("five", "hero")];

test("the properties that an arm's lines read are checked outside a scene as in one", { timeout: 240_000 }, async () => {
  expect(await check(DEFINITIONS + lines("scene start", ...ARM, "end"))).toEqual(WARNINGS);
  expect((await check(DEFINITIONS + lines(...ARM, "scene start", "  Hi.", "end"))).sort()).toEqual([...WARNINGS].sort());
});
