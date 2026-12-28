import { describe, expect, test } from "vitest";
import { MAIN_FILE, type Files } from "../corpus/caseFormat";
import { lines, mainFile, memoryStory, playOn, runText } from "./memoryRecordingHarness";

const WEAPONS = lines("define weapon { power = 1, weight = 3 }", "define weapon.axe { power = 4 }", "define weapon.bow { power = 2 }");
const OWN = lines("define soldier { equipped = weapon.bow }", "define soldier.max { equipped = weapon.axe }", "define soldier.ann { equipped = weapon.axe }");
const INHERITED = lines("define soldier { equipped = weapon.axe }", "define soldier.max { }", "define soldier.ann { }");
const NIL = lines("override soldier.max { equipped { power = nil } }");
const TWICE = NIL + lines("override soldier.max { equipped { weight = nil } }");
const scene = (...writes: string[]) =>
  lines("scene start", "  One.", ...writes.map((write) => `  & ${write}`), "  Two.", "  {soldier.max.equipped.power} {soldier.max.equipped.weight} {soldier.max.equipped['$name']}; {soldier.ann.equipped.power}; {weapon.axe.power}.", "end");

const NOTHING: string[] = [];

describe("a `nil` for a property of the definition that a property holds (I-4299)", () => {
  test.for<[string, Files, string]>([
    ["below the definitions", mainFile(WEAPONS + OWN + NIL + scene()), "nil 3 axe; 4; 4."],
    ["above the definitions", mainFile(NIL + OWN + WEAPONS + scene()), "nil 3 axe; 4; 4."],
    ["with the definitions in another file", new Map([[MAIN_FILE, OWN + NIL + scene()], ["weapons.sd", WEAPONS]]), "nil 3 axe; 4; 4."],
    ["for a definition that inherits the property", mainFile(WEAPONS + INHERITED + NIL + scene()), "nil 3 axe; 4; 4."],
    ["after a second one", mainFile(WEAPONS + OWN + TWICE + scene()), "nil nil axe; 4; 4."],
    ["when a scene wrote to the definition", mainFile(WEAPONS + OWN + NIL + scene("weapon.axe.power = 6", "weapon.axe.weight = 7")), "nil 7 axe; 6; 6."],
    ["when a scene gave the property a value", mainFile(WEAPONS + OWN + NIL + scene("soldier.max.equipped.power = 8")), "8 3 axe; 4; 4."],
    ["when a scene gave another property a value", mainFile(WEAPONS + OWN + NIL + scene("soldier.max.equipped.weight = 8")), "nil 8 axe; 4; 4."],
    ["when the property is a `store`", mainFile(WEAPONS + OWN.replaceAll("{ equipped", "{ store equipped") + TWICE + scene("soldier.max.equipped.weight = 8")), "nil 8 axe; 4; 4."],
  ])("is kept by a save and its load, %s", ([, files, shown], context) => {
    const story = memoryStory(files, context);
    expect([runText(story), runText(story)]).toEqual(["One.", "Two."]);
    expect(story.perform({ op: "toSave", gameVersion: "", as: "at-two" })).toEqual({ op: "toSave", ok: true });
    expect(playOn(story).beats).toEqual([shown]);
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true });
    expect(playOn(story).beats).toEqual([shown]);
  });

  test("comes and goes with the line in a running story", (context) => {
    const story = memoryStory(WEAPONS + OWN + scene(), context);
    for (const [change, shown] of [[NIL, "nil 3 axe; 4; 4."], [TWICE, "nil nil axe; 4; 4."], ["", "4 3 axe; 4; 4."]] as const) {
      expect(story.edit(mainFile(WEAPONS + OWN + change + scene(...NOTHING)))).toMatchObject({ ok: true });
      story.perform({ op: "reset" });
      expect(playOn(story).beats).toEqual(["One.", "Two.", shown]);
    }
  });
});
