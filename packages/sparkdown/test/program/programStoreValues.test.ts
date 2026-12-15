import { describe, expect, it } from "vitest";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/program/ProgramStory";
import {
  compileScript,
  errorsOf,
  programSession,
  recordedScript,
  storyBeats,
  type RecordingContext,
} from "./programHarness";

const shown = (declarations: string, line: string) =>
  `${declarations}\n\nscene start\n  ${line}\nend\n`;

const play = (declarations: string, line: string, context: RecordingContext) => {
  const { program } = compileScript(shown(declarations, line));
  expect(errorsOf(program)).toEqual([]);
  return storyBeats(recordedScript(shown(declarations, line), context)).beats.map((b) => b.text);
};

const FUNCTIONS = [
  "function pair()",
  "  return 3, 4",
  "end",
  "function triple()",
  "  return 5, 6, 7",
  "end",
  "",
].join("\n");

describe("a store with more names than values", () => {
  it("gives a name with no value nil", (context) => {
    expect(play("store a, b", "Value {a} and {b}.", context)).toEqual(["Value nil and nil.\n"]);
    expect(play("store a, b = 1", "Value {a} and {b}.", context)).toEqual(["Value 1 and nil.\n"]);
    expect(play("store a, b = 3, 4", "Value {a} and {b}.", context)).toEqual(["Value 3 and 4.\n"]);
  });

  it("gives the names after a call its further values", (context) => {
    expect(play(`${FUNCTIONS}store a, b = pair()`, "Value {a} and {b}.", context)).toEqual([
      "Value 3 and 4.\n",
    ]);
    expect(
      play(`${FUNCTIONS}store a, b, c = 1, pair()`, "Value {a}, {b} and {c}.", context),
    ).toEqual(["Value 1, 3 and 4.\n"]);
  });

  it("gives nil to the names a call has no value for and drops its extra values", (context) => {
    expect(
      play(`${FUNCTIONS}store a, b, c = pair()`, "Value {a}, {b} and {c}.", context),
    ).toEqual(["Value 3, 4 and nil.\n"]);
    expect(play(`${FUNCTIONS}store a, b = triple()`, "Value {a} and {b}.", context)).toEqual([
      "Value 5 and 6.\n",
    ]);
  });

  it("evaluates the call once", (context) => {
    expect(
      play(
        [
          "store calls = 0",
          "function counted()",
          "  calls = calls + 1",
          "  return calls, calls * 10",
          "end",
          "",
          "store a, b = counted()",
        ].join("\n"),
        "Value {a} and {b} after {calls} call.",
        context,
      ),
    ).toEqual(["Value 1 and 10 after 1 call.\n"]);
  });

  describe("evaluates the values after the last name", () => {
    const BUMP = [
      "store calls = 0",
      "function bump()",
      "  calls = calls + 1",
      "  return 9",
      "end",
      "",
    ].join("\n");
    it.for([
      ["store x = 1, bump()", "Value 1 1.\n"],
      ["store x, y = 1, bump()", "Value 1 1.\n"],
      ["store x = bump(), 1", "Value 9 1.\n"],
      ["store x, y = 1, 2, bump()", "Value 1 1.\n"],
      ["store x = 1, bump(), bump()", "Value 1 2.\n"],
    ])("%s", ([declaration, expected], context) => {
      expect(play(`${BUMP}${declaration}`, "Value {x} {calls}.", context)).toEqual([expected]);
    });

    it("evaluates them in source order", (context) => {
      const ORDERED = [
        "store calls = 0",
        "function first()",
        "  calls = calls * 10 + 1",
        "end",
        "function second()",
        "  calls = calls * 10 + 2",
        "end",
        "",
      ].join("\n");
      expect(play(`${ORDERED}store x = 1, first(), second()`, "Value {calls}.", context)).toEqual([
        "Value 12.\n",
      ]);
      expect(
        play(`${ORDERED}store x, y = 1, 2, first(), second()`, "Value {calls}.", context),
      ).toEqual(["Value 12.\n"]);
    });

    it("keeps evaluating them across later compiles of an edited document", () => {
      const beats = (root: ProgramRoot) =>
        storyBeats(new ProgramStory(root)).beats.map((b) => b.text);
      const session = programSession(shown(`${BUMP}store x = 1`, "Value {x} {calls}."));
      expect(beats(session.root)).toEqual(["Value 1 0.\n"]);
      expect(beats(session.edit("store x = 1", "store x = 1, bump()"))).toEqual([
        "Value 1 1.\n",
      ]);
      expect(errorsOf(session.program)).toEqual([]);
      expect(beats(session.edit("Value", "Now"))).toEqual(["Now 1 1.\n"]);
      expect(beats(session.edit("calls + 1", "calls + 5"))).toEqual(["Now 1 5.\n"]);
      expect(beats(session.edit("store x = 1, bump()", "store x = 1"))).toEqual([
        "Now 1 0.\n",
      ]);
    });
  });

  it("reports a `...` that would give the names after it its further values", () => {
    const { program } = compileScript(shown("store a, b = ...", "Value {a} and {b}."));
    expect(errorsOf(program)).toContainEqual([
      0,
      "A `store` is set when the story starts, outside any function, where `...` has no values: give each name its own value, or call a function that returns them",
    ]);
  });

  it("keeps the spread across later compiles of an edited document", () => {
    const beats = (root: ProgramRoot) =>
      storyBeats(new ProgramStory(root)).beats.map((b) => b.text);
    const session = programSession(
      shown(`${FUNCTIONS}store a, b = 1, 2`, "Value {a} and {b}."),
    );
    expect(beats(session.root)).toEqual(["Value 1 and 2.\n"]);
    expect(beats(session.edit("store a, b = 1, 2", "store a, b = pair()"))).toEqual([
      "Value 3 and 4.\n",
    ]);
    expect(errorsOf(session.program)).toEqual([]);
    expect(beats(session.edit("Value", "Now"))).toEqual(["Now 3 and 4.\n"]);
    expect(beats(session.edit("return 3, 4", "return 5"))).toEqual(["Now 5 and nil.\n"]);
    expect(beats(session.edit("store a, b = pair()", "store a, b = (pair())"))).toEqual([
      "Now 5 and nil.\n",
    ]);
    expect(beats(session.edit("return 5", "return 7, 8"))).toEqual(["Now 7 and nil.\n"]);
    expect(beats(session.edit("store a, b = (pair())", "store a, b = pair()"))).toEqual([
      "Now 7 and 8.\n",
    ]);
  });

  it("takes a parenthesized call's one value without an error", (context) => {
    expect(play(`${FUNCTIONS}store a, b = (pair())`, "Value {a} and {b}.", context)).toEqual([
      "Value 3 and nil.\n",
    ]);
  });
});
