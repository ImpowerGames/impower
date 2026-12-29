import { describe, expect, test } from "vitest";
import { inScene, reports, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

const LIMIT = 240_000;

const block = (header: string, ...body: string[]) => lines(`${header} {`, ...body.map((line) => `  ${line}`), "}");
const KEYFRAMES = 'keyframes { (from) { screen { state = "off" } }; (to) { screen { state = "on" } } }';
const MORPHS =
  block("define morph.grow", 'method = "match"', KEYFRAMES) +
  block("define morph.full", 'method = "match"', 'rest { screen { state = "off" } }', "replay { chance = 1 }", KEYFRAMES) +
  block("define hero", "p = morph.full", "q: morph = morph.full") +
  block("define hero.ann");

const missing = (key: string, table: string, meant?: string) => `${key}: Key \`${key}\` not found in table \`${table}\`${meant ? `. Did you mean \`${meant}\`?` : ""}`;
const added = (key: string, name: string, meant: string) => `${key}: Cannot add property \`${key}\` to morph \`${name}\`. Did you mean \`${meant}\`?`;

const inBothModes = async (text: string, expected: readonly string[]) => {
  for (const mode of ["", STRICT]) expect(await reports(mode + text), mode).toEqual(expected);
};
const read = (...paths: string[]) => MORPHS + inScene(`& print(${paths.join(", ")})`);

describe("reading the settings of a morph in script code (I-4804)", { timeout: LIMIT }, () => {
  test("a setting is known on a definition, set or not, and on the kind itself", async () => {
    const settings = ["method", "spread", "when", "unless", "rest", "replay", "default", "timing.sync", "timing.iteration_delay_min", "timing.iteration_delay_max"];
    await inBothModes(read(...["morph.grow", "morph.full", "morph"].flatMap((holder) => settings.map((setting) => `${holder}.${setting}`))), []);
  });

  test("a wrong name on the kind itself is reported with the right one", async () => {
    await inBothModes(read("morph.metod", "morph.replya", "morph.bogus"), [missing("metod", "morph", "method"), missing("replya", "morph", "replay"), missing("bogus", "morph")]);
  });

  test("a setting of a block that is read beside the block is suggested in it", async () => {
    await inBothModes(read("morph.grow.chance", "morph.grow.sync"), [missing("chance", "grow", "replay.chance"), missing("sync", "grow", "timing.sync")]);
  });

  test.each([
    ["morph.full.replay", "chance", "chnce", "full"],
    ["morph.full.replay[1]", "delay_min", "dely_min", "full"],
    ["morph.full.rest.screen", "state", "stat", "full"],
    ['morph.full.rest["left eye"]', "state", "stat", "full"],
    ["morph.grow.replay", "chance", "chnce", "grow"],
    ["hero.ann.p.replay", "chance", "chnce", "morph"],
    ["hero.ann.q.rest.screen", "state", "stat", "morph"],
  ])("in `%s`, `%s` is known and `%s` is reported", async (holder, right, wrong, table) => {
    await inBothModes(read(`${holder}.${right}`, `${holder}.${wrong}`), [missing(wrong, table, right)]);
  });

  test("a wrong name is reported through a local, a loop and an `override`", async () => {
    await inBothModes(MORPHS + inScene("& local again = morph.full.replay", "& print(again.chance, again.chnce)"), [missing("chnce", "full", "chance")]);
    const loops = lines(
      "function show()",
      "  for _, range in ipairs(morph.full.replay) do",
      "    print(range.chance, range.chnce)",
      "  end",
      "  for group, pose in pairs(morph.full.rest) do",
      "    print(group, pose.state, pose.stat)",
      "  end",
      "end",
    );
    await inBothModes(MORPHS + loops + inScene("& show()"), [missing("chnce", "full", "chance"), missing("stat", "full", "state")]);
    for (const header of ["override morph", "override morph.grow"])
      await inBothModes(MORPHS + block(header, "replay { chance = 1, count = 2 }") + inScene("& print(morph.grow.replay.count, morph.grow.replay.chance, morph.grow.replay.cont)"), [missing("cont", "grow", "count")]);
  });

  test("a wrong name is reported where it is written", async () => {
    const writes = ["& morph.full.replay.chance = 1", '& morph.full.rest.screen.state = "on"', "& morph.full.replay.chnce = 1", '& morph.full.rest.screen.stat = "on"'];
    await inBothModes(MORPHS + inScene(...writes), [added("chnce", "full", "chance"), added("stat", "full", "state")]);
  });

  test("a setting that is a block takes a table, a list and `nil`, and may be tested", async () => {
    const writes = ["& morph.grow.replay = { chance = 1 }", "& morph.grow.replay = { { chance = 1 }, { chance = 2 } }", "& morph.grow.replay = nil", '& morph.grow.rest = { screen = { state = "off" } }', "& morph.grow.rest = nil"];
    await inBothModes(MORPHS + inScene(...writes, "& print(if morph.grow.replay then morph.grow.replay.chance else 1, morph.grow.rest == nil, #morph.full.replay)"), []);
  });

  test("a table without them is still a morph", async () => {
    const timing = 'timing = { trigger = "appear", delay = 0, duration = 1, easing = "ease", frame_rate = 60, iterations = 1, direction = "normal" }';
    const table = `{ blend = "morph", fallback = "fade", depth = "rest", layers = {}, keyframes = {}, clips = {}, paints = {}, ${timing} }`;
    await inBothModes(MORPHS + inScene(`& local made: morph = ${table}`, "& print(made)"), []);
  });
});
