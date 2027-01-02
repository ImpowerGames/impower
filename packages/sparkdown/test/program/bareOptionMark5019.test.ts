import { describe, expect, it } from "vitest";
import { divergedFields, fieldSig } from "../compiler/programSignature";
import { coded } from "../reportText";
import { compileScript, placedProblemsOf, programSession, recordedScript, storyRun, type RecordingContext } from "./programHarness";

const script = (menu: string[]) =>
  ["store yes = true", "store no = false", "scene start", "  choose", ...menu.map((line) => `    ${line}`), "  end", "  After.", "end", ""].join("\n");

const played = (text: string, context: RecordingContext, picks: number[] = []) => {
  const { beats, menus, errors } = storyRun(recordedScript(text, context), picks);
  expect(errors).toEqual([]);
  return { beats: beats.map((beat) => beat.text.trim()), menus: menus.map((menu) => menu.choices.map((choice) => choice.text)) };
};

const problemsIn = (text: string) => placedProblemsOf(compileScript(text).program).map(([severity, place, message]) => [severity, Number(place.split(":")[0]), message]);

const lineOf = (text: string, line: string) => text.split("\n").findIndex((written) => written.trim() === line);

describe("a mark alone on its line, above a line of the menu around it (impower-internal#5019)", () => {
  it.for([
    ["another option", ["*", "* Other", "  Others."], ["Other"], ["Other", "Others.", "After."]],
    ["another option that stays on offer", ["+", "+ Other", "  Others."], ["Other"], ["Other", "Others.", "After."]],
    ["the menu's `end`", ["* Other", "  Others.", "*"], ["Other"], ["Other", "Others.", "After."]],
    ["`then`", ["* Other", "  Others.", "*", "then", "  Joined."], ["Other"], ["Other", "Others.", "Joined.", "After."]],
    ["`then` and a comment", ["* Other", "*", "then // note", "  Joined."], ["Other"], ["Other", "Joined.", "After."]],
    ["`else`", ["if no then", "  *", "else", "  * Other", "end"], ["Other"], ["Other", "After."]],
    ["an `elseif`", ["if no then", "  *", "elseif yes then", "  * Other", "end"], ["Other"], ["Other", "After."]],
    ["the `end` of an `if`", ["if no then", "  *", "end", "* Other"], ["Other"], ["Other", "After."]],
    ["an arm", ["match 2", "  | 1 => *", "  | 2 => * Other", "end"], ["Other"], ["Other", "After."]],
    ["an empty line", ["*", "", "* Other", "  Others."], ["Other"], ["Other", "Others.", "After."]],
  ] as [string, string[], string[], string[]][])("takes nothing from %s, and is an option without text", ([, menu, offered, beats], context) => {
    const text = script(menu);
    const bare = text.split("\n").findIndex((line) => /(?:^|=>)\s*[*+]$/.test(line));
    expect(problemsIn(text)).toEqual([["warning", bare, coded("empty-choice")]]);
    expect(played(text, context, [0])).toEqual({ beats, menus: [offered] });
  });

  it("leaves `else if … then` its own error and its block", () => {
    const text = script(["if no then", "  *", "else if yes then", "  * Other", "end"]);
    expect(problemsIn(text)).toEqual([
      ["warning", lineOf(text, "*"), coded("empty-choice")],
      ["error", lineOf(text, "else if yes then"), coded("if-after-else")],
    ]);
  });

  it.for(["if you dare", "end of the road", "then we run", "else nothing", "elseif you go", "endless rain", "done", "label maker", "do not go", "plain text"])(
    "has the line below as its text: `%s`",
    (line, context) => {
      const text = script(["*", `  ${line}`, "* Other"]);
      expect(problemsIn(text)).toEqual([]);
      expect(played(text, context, [0])).toEqual({ beats: [line, "After."], menus: [[line, "Other"]] });
    },
  );
});

it("has a line that starts with `label` as its text at the start of the line too", (context) => {
  const text = "scene start\nchoose\n*\nlabel maker\n* Other\nend\nend\n";
  expect(problemsIn(text)).toEqual([]);
  expect(played(text, context)).toEqual({ beats: ["label maker"], menus: [["label maker", "Other"]] });
});

describe("a mark as it is typed above a line of the menu (impower-internal#5019)", () => {
  it.each([
    ["another option", ["* First", "@", "* Other", "  Others."]],
    ["the menu's `end`", ["* First", "* Other", "  Others.", "@"]],
    ["`then`", ["* First", "* Other", "  Others.", "@", "then", "  Joined."]],
    ["`else`", ["if yes then", "  * First", "  * Other", "    Others.", "  @", "else", "  * Never", "end"]],
    ["an arm", ["match 1", "  | 1 =>", "    * First", "    * Other", "      Others.", "    @", "  | 2 =>", "    * Never", "end"]],
  ])("leaves the lines below as they are, above %s", (_, menu) => {
    const marked = script(menu);
    const at = marked.indexOf("@");
    const session = programSession(marked.replace("@", ""));
    const WRITTEN = "* Third[.] way";
    const check = (typed: string) => {
      expect(divergedFields(fieldSig(compileScript(session.text).program), fieldSig(session.program)), session.text).toEqual([]);
      const problems = placedProblemsOf(session.program).map(([, , message]) => message);
      expect(problems, session.text).toEqual(typed.trim() === "*" ? [coded("empty-choice")] : []);
    };
    for (let typed = 0; typed < WRITTEN.length; typed++) {
      session.replace(at + typed, at + typed, WRITTEN[typed]!);
      check(WRITTEN.slice(0, typed + 1));
    }
    for (let left = WRITTEN.length - 1; left >= 0; left--) {
      session.replace(at + left, at + left + 1, "");
      check(WRITTEN.slice(0, left));
    }
  });
});
