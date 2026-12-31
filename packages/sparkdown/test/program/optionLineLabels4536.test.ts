import { describe, expect, it } from "vitest";
import { divergedFields, fieldSig } from "../compiler/programSignature";
import { coded } from "../reportText";
import { compileScript, placedErrorsOf, placedProblemsOf, placeOf, programSession, recordedScript, storyRun, type RecordingContext } from "./programHarness";

const indented = (lines: string[], by = "  ") => lines.map((line) => `${by}${line}`);

const script = (menu: string[]) =>
  [
    "define character.ada {",
    '  name = "ADA"',
    "}",
    "store yes = true",
    "store one = 1",
    "scene start",
    "  choose",
    ...indented(menu, "    "),
    "  end",
    "  After {count.visits(-> spot)}.",
    "end",
    "",
  ].join("\n");

const cleanScript = (menu: string[]) => {
  const text = script(menu);
  expect(placedProblemsOf(compileScript(text).program)).toEqual([]);
  return text;
};

const played = (text: string, context: RecordingContext, picks: number[] = [], from = "start") => {
  const { beats, menus, errors } = storyRun(recordedScript(text, context), picks, { from });
  expect(errors).toEqual([]);
  return { beats: beats.map((beat) => beat.text.trim()), menus: menus.map((menu) => menu.choices.map((choice) => choice.text)) };
};

const NAMED = ['* label spot', '  "Damn right[."] I\'m sore.', "  He nods.", "* Other"];

describe("a `label` after an option's mark (impower-internal#4536)", () => {
  it.for([
    ["a menu", NAMED],
    ["an `if`", ["if yes then", ...indented(NAMED), "end"]],
    ["a loop", ["for i = 1, 1 do", ...indented(NAMED), "end"]],
    ["an arm", ["cycle", "  |", ...indented(NAMED, "    "), "end"]],
    ["an arm whose option follows its `|`", ["cycle", ...indented(NAMED.map((line, i) => (i === 0 ? `| ${line}` : `  ${line}`))), "end"]],
    ["an arm whose option follows its key", ["match one", ...indented(NAMED.map((line, i) => (i === 0 ? `| 1 => ${line}` : `       ${line}`))), "end"]],
  ] as [string, string[]][])("names the option whose text is on the next line, in %s", ([, menu], context) => {
    const text = cleanScript(menu);
    const beats = ['"Damn right I\'m sore.', "He nods.", "After 1."];
    expect(played(text, context, [0])).toEqual({ beats, menus: [['"Damn right."', "Other"]] });
    expect(played(text, context, [], "start.spot")).toEqual({ beats, menus: [] });
  });

  it.for([
    ["a cue", ["ADA [send]: Pick the lock"], "Pick the lock", "Pick the lock"],
    ["only bracketed text", ["[Wait]"], "Wait", null],
    ["a tag", ["Go # quick"], "Go", "Go"],
    ["text after a comment line", ["// a note", "Go"], "Go", "Go"],
    ["text after an empty line", ["", "Go"], "Go", "Go"],
    ["text after comment lines and empty lines", ["", "// a note", "   ", "// another", "Go"], "Go", "Go"],
    ["an escaped keyword", ["\\if you dare"], "if you dare", "if you dare"],
  ] as [string, string[], string, string | null][])("takes %s below it", ([, lines, menu, echo], context) => {
    const text = cleanScript(["* label spot // a note", ...indented(lines), "  He nods."]);
    const beats = [...(echo === null ? [] : [echo]), "He nods.", "After 1."];
    expect(played(text, context, [0])).toEqual({ beats, menus: [[menu]] });
    expect(played(text, context, [], "start.spot").beats).toEqual(beats);
  });

  it("counts one pick once for a label after the mark and once for one under the option", (context) => {
    const text = cleanScript(["* label spot", "  Ask", "  label under", "  Asked {count.visits(-> under)}.", "* Other"]);
    expect(played(text, context, [0]).beats).toEqual(["Ask", "Asked 1.", "After 1."]);
    expect(played(text, context, [1]).beats).toEqual(["Other", "After 0."]);
    expect(played(text, context, [], "start.under").beats).toEqual(["Asked 1.", "After 0."]);
  });

  it("names an option that only jumps, which the menu never shows", (context) => {
    const text = script(["if not yes then", "  * Never", "end", "* label spot", "  -> elsewhere"]).concat("scene elsewhere\n  There {count.visits(-> start.spot)}.\nend\n");
    expect(placedProblemsOf(compileScript(text).program)).toEqual([]);
    expect(played(text, context)).toEqual({ beats: ["There 1."], menus: [] });
  });

  it("is text in brackets and after a backslash", (context) => {
    const text = script(["* (sore) Text", "* \\label maker", "* if you dare", "* done", "  label spot"]);
    expect(placedErrorsOf(compileScript(text).program)).toEqual([]);
    expect(played(text, context, [1])).toEqual({ beats: ["label maker", "After 0."], menus: [["(sore) Text", "label maker", "if you dare", "done"]] });
  });
});

const errorsIn = (menu: string[]) => {
  const text = script(menu);
  const lines = text.split("\n");
  return placedErrorsOf(compileScript(text).program).map(([place, message]) => {
    const [start, end] = place.split("-").map((at) => at.split(":").map(Number));
    expect(start![0]).toBe(end![0]);
    return [lines[start![0]!]!.slice(start![1], end![1]), message];
  });
};

describe("what may stand on and below an option's `label` (impower-internal#4536)", () => {
  const NO_TEXT = [["label spot", coded("named-option-without-text", { name: "spot" })]];

  it.each([
    ["another option", ["* label spot", "* Other"]],
    ["the menu's end", ["* Other", "* label spot"]],
    ["the end of an `if`", ["if yes then", "  * label spot", "end", "* Other"]],
    ["`then`", ["* Other", "* label spot", "", "then", "  Joined."]],
    ["`else`", ["if yes then", "  * label spot", "else", "  * Other", "end"]],
    ["an arm", ["cycle", "  | * label spot", "  | * Other", "end"]],
    ["an `if`", ["* label spot", "  if yes then", "    Yes.", "  end"]],
    ["a `label`", ["* label spot", "  label under", "  Text"]],
    ["a statement", ["* label spot", "  & one = 2", "  Text"]],
    ["a declaration", ["* label spot", "  local two = 2", "  Text"]],
    ["`done`", ["* label spot", "  done"]],
  ])("is one error with no text before %s", (_, menu) => {
    expect(errorsIn(menu)).toEqual(NO_TEXT);
  });

  it("leaves the lines below as they are read without it", (context) => {
    const text = script(["* Other", "  Others.", "* label spot", "* Last"]);
    expect(played(text, context, [1])).toEqual({ beats: ["Last", "After 0."], menus: [["Other", "Last"]] });
  });

  it.each([
    ["if you dare, come in.", coded("text-starts-with-if", { escaped: "`\\if you dare, come in.`" })],
    ["done with that.", coded("text-starts-with-done", { escaped: "`\\done with that.`" })],
    ["do not go.", coded("text-starts-with-block-keyword", { keyword: "do", escaped: "`\\do not go.`" })],
  ])("gives a line of text that starts with a keyword its own error alone: %s", (line, message) => {
    expect(errorsIn(["* label spot", `  ${line}`, "* Other"])).toEqual([[line, message]]);
  });

  it.each([
    ["an `if` with text after it", ["  if yes then Hello.", "    Yes.", "  end"], "Hello.", coded("text-after-keyword-part", { part: "then", keyword: "if", text: "`Hello.`" })],
    ["a `label` with a `--` comment", ["  label under -- note", "  Text"], "-- note", coded("comment-after-keyword", { header: "label under", comment: "`// note`" })],
    ["a `done` with a `--` comment", ["  done -- note"], "-- note", coded("comment-after-keyword", { header: "done", comment: "`// note`" })],
    ["a `then` with brackets", ["then (gone)", "  Joined."], "(gone)", coded("text-after-keyword", { header: "then", text: "`(gone)`" })],
  ])("leaves the error of a keyword line below alone: %s", (_, lines, marked, message) => {
    expect(errorsIn(["* label spot", ...lines])).toEqual([[marked, message]]);
  });

  it.each([
    ["* label spot Hello.", "Hello.", coded("text-after-keyword", { header: "label spot", text: "`Hello.`" })],
    ["* label spot [Hello]", "[Hello]", coded("text-after-keyword", { header: "label spot", text: "`[Hello]`" })],
    ["* label spot -> start", "-> start", coded("text-after-keyword", { header: "label spot", text: "`-> start`" })],
    ["+ label spot -- note", "-- note", coded("comment-after-keyword", { header: "label spot", comment: "`// note`" })],
    ["* label spot of land", "label spot of land", coded("text-starts-with-label", { escaped: "`\\label spot of land`" })],
    ["* label", "label", coded("text-starts-with-label", { escaped: "`\\label`" })],
    ["* label 3 boxes", "label 3 boxes", coded("text-starts-with-label", { escaped: "`\\label 3 boxes`" })],
  ])("gives the error of a label's own line: %s", (option, marked, message) => {
    expect(errorsIn([option, "  Text"])).toContainEqual([marked, message]);
  });

  it("reads brackets after `then` as text after the keyword", (context) => {
    const menu = (then: string[]) => script(["* Ask", ...then, "  Joined {spot}."]);
    expect(errorsIn(["* Ask", "  label spot", "then (gone)", "  Joined."])).toEqual([["(gone)", coded("text-after-keyword", { header: "then", text: "`(gone)`" })]]);
    const text = menu(["then", "  label spot"]);
    expect(played(text, context, [0]).beats).toEqual(["Ask", "Joined 1.", "After 1."]);
    expect(played(text, context, [], "start.spot").beats).toEqual(["Joined 1.", "After 1."]);
  });
});

describe("a `label` at the options' own level directly in a `choose` (impower-internal#4536)", () => {
  it.each([
    ["the next option", ["* Ask", "label spot", "* Other"]],
    ["an `if` that holds the next option", ["* Ask", "label spot", "if yes then", "  * Other", "end"]],
    ["a loop that holds the next option", ["* Ask", "label spot", "for i = 1, 2 do", "  * Other", "end"]],
    ["an alternator that holds the next option", ["* Ask", "label spot", "cycle", "  | * Other", "end"]],
    ["the next option, under a named option", ["* label ask", "  Ask", "label spot", "* Other"]],
  ])("is an error before %s", (_, menu) => {
    expect(errorsIn(menu)).toEqual([["label spot", coded("label-between-options", { name: "spot" })]]);
  });

  it.each([
    ["after the last option", ["* Ask", "* Other", "label spot"]],
    ["after the last option, before `then`", ["* Ask", "* Other", "label spot", "then", "  Joined."]],
    ["before the first option", ["label spot", "* Ask", "* Other"]],
    ["indented under its option", ["* Ask", "  label spot", "* Other"]],
  ])("is no error %s", (_, menu) => {
    cleanScript(menu);
  });
});

describe("an option's `label` as it is typed (impower-internal#4536)", () => {
  const MENU = script(["* First", "  One.", "@", "* Second", "  label spot", "  Two."]);
  const at = MENU.indexOf("@");
  const before = MENU.replace("@", "");
  const WRITTEN = "* label sore // note\n      Sore[.] now";

  it("gives the program and messages of a new compile after every character, and keeps the lines below", () => {
    const session = programSession(before);
    for (let typed = 0; typed < WRITTEN.length; typed++) {
      session.replace(at + typed, at + typed, WRITTEN[typed]!);
      const fresh = compileScript(session.text).program;
      expect(divergedFields(fieldSig(fresh), fieldSig(session.program)), session.text).toEqual([]);
      const errors = placedErrorsOf(session.program);
      expect(errors.length, session.text).toBeLessThanOrEqual(1);
      expect(session.program.chunks, session.text).toBeTruthy();
    }
    for (let left = WRITTEN.length; left > 0; left--) {
      session.replace(at + left - 1, at + left, "");
      expect(divergedFields(fieldSig(compileScript(session.text).program), fieldSig(session.program)), session.text).toEqual([]);
    }
  });

  it.for(["* l", "* label", "* label ", "* label s", "* label sore", "* label sore /", "* label sore //"])("leaves the next option in the menu at `%s`", (typed, context) => {
    const { menus } = played(MENU.replace("@", () => typed), context, [0]);
    expect(menus[0]).toEqual(expect.arrayContaining(["First", "Second"]));
    expect(menus[0]).not.toContain("* Second");
  });

  it("drops and takes the error of a missing text as the line below changes", () => {
    const session = programSession(script(["* label spot", "  if yes then", "    Yes.", "  end", "* Other"]));
    const line = session.text.split("\n").findIndex((text) => text.includes("* label spot"));
    const missing = [placeOf(line, 6, "label spot"), coded("named-option-without-text", { name: "spot" })];
    const codes = () => {
      expect(divergedFields(fieldSig(compileScript(session.text).program), fieldSig(session.program)), session.text).toEqual([]);
      return placedErrorsOf(session.program);
    };
    expect(codes()).toEqual([missing]);
    session.edit("if yes then", "if you dare, go.");
    expect(codes()).not.toContainEqual(missing);
    session.edit("if you dare, go.", "if yes then");
    expect(codes()).toEqual([missing]);
    session.edit("      if yes then", "      Text\n      if yes then");
    expect(codes()).toEqual([]);
  });
});
