import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SAVE_FORMAT } from "../../src/program/ProgramSave";
import { lines, memoryStory, playOn } from "./memoryRecordingHarness";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "program", "fixtures");

const fixture = (name: string): string => readFileSync(join(FIXTURES, name), "utf-8");

const SCRIPT = fixture("program-save.sd");

const LOCAL_FUNCTION_SCRIPT = lines(
  "store picks = 0",
  "store shared = { 1 }",
  "store alias = nil",
  "store bump = nil",
  "store peek = nil",
  "",
  "scene start",
  "  & alias = shared",
  "  local function cell()",
  "    local n = 10",
  "    bump = function() n = n + 1 end",
  "    peek = function() return n end",
  "  end",
  "  & cell()",
  "  choose",
  "    * [one]",
  "      & picks = picks + 1",
  "      & table.insert(alias, 2)",
  "      & bump()",
  "    * [two]",
  "  end",
  "  Picked {picks} {shared[1]} {#alias} {peek()}.",
  "  & bump()",
  "  Bumped {peek()}.",
  "  The end.",
  "end",
);

describe("a save of each format version that shipped", () => {
  test("covers every version up to the current one", () => {
    expect(SAVE_FORMAT).toBe(3);
  });

  for (let version = 1; version <= SAVE_FORMAT; version += 1) {
    test(`loads the shipped save of format version ${version} and plays on as the game that wrote it did`, (context) => {
      const story = memoryStory(SCRIPT, context);
      const save = story.store(`format-${version}`, fixture(`program-save-v${version}.json`));
      const loaded = story.perform({ op: "loadSave", save });
      expect(loaded).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
      expect(story.perform({ op: "global", name: "picks" })).toEqual({ op: "global", ok: true, value: 1 });
      expect(playOn(story).beats).toEqual(["Bumped 12.", "The end."]);
    });
  }

  for (const version of [1, 2]) {
    test(`of format version ${version} loads with a warning into a program whose closures a scene's local function builds`, (context) => {
      const story = memoryStory(LOCAL_FUNCTION_SCRIPT, context);
      const save = story.store(`format-${version}`, fixture(`program-save-v${version}.json`));
      const loaded = story.perform({ op: "loadSave", save });
      expect(loaded.ok).toBe(true);
      expect(loaded.ok && loaded.report.warnings).toContain(
        "A function value of the save (an anonymous function) names nothing in this program.",
      );
    });
  }

  test("that is not a save at all is refused as unreadable, by a load and by a load of its values", (context) => {
    const story = memoryStory(SCRIPT, context);
    const save = story.store("not-json", "This is not a save.\n");
    expect(story.perform({ op: "loadSave", save })).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(story.perform({ op: "loadSaveValues", save })).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
  });

  test("that another engine wrote is refused as unreadable, by a load and by a load of its values", (context) => {
    const story = memoryStory(SCRIPT, context);
    const save = story.store("other-engine", fixture("program-save-v3.json").replace('"engine": "program"', '"engine": "other"'));
    expect(story.perform({ op: "loadSave", save })).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(story.perform({ op: "loadSaveValues", save })).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
  });

  test("of a newer format version than the VM reads is refused, naming the version", (context) => {
    const story = memoryStory(SCRIPT, context);
    const newer = fixture("program-save-v3.json").replace('"format": 3,', `"format": ${SAVE_FORMAT + 1},`);
    expect(newer).toContain(`"format": ${SAVE_FORMAT + 1},`);
    const save = story.store("newer-format", newer);
    expect(story.perform({ op: "loadSave", save })).toMatchObject({
      ok: false,
      failure: { kind: "newerFormat", format: SAVE_FORMAT + 1 },
    });
  });
});
