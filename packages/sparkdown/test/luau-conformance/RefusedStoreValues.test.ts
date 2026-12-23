import { describe, expect, it } from "vitest";
import {
  compileScript,
  describeRoot,
  errorsOf,
  programSession,
  recordedScript,
  storyBeats,
  warningsOf,
  type RecordingContext,
} from "../program/programHarness";

const BUMP = "store z = 0\nfunction bump()\n  z = z + 1\n  return 6\nend\n";
const PAIR = "function pair()\n  z = z + 1\n  return 3, 4\nend\n";

const script = (stores: string, shown = "Value {z} {a} {b}.") =>
  `${BUMP}${PAIR}store a = 1\n${stores}\n\nscene start\n  ${shown}\nend\n`;

const duplicates = (text: string) =>
  errorsOf(compileScript(text).program).map(([line, message]) => [
    line,
    message.replace(/ A .*$/, ""),
  ]);

const play = (text: string, context: RecordingContext) =>
  storyBeats(recordedScript(text, context)).beats.map((b) => b.text);

const LINE = 10;

describe("a store whose name is refused as a duplicate evaluates its values", () => {
  it.for<[string, string]>([
    ["store b, a = 5, bump(), bump()", "Value 2 1 5.\n"],
    ["store a, b = bump(), 5", "Value 1 1 5.\n"],
    ["store b, a = 5, bump()", "Value 1 1 5.\n"],
    ["store a, b = pair()", "Value 1 1 4.\n"],
    ["store b, a = pair()", "Value 1 1 3.\n"],
    ["store b, a = bump(), z + bump()", "Value 2 1 6.\n"],
  ])("%s", ([stores, expected], context) => {
    const text = script(stores);
    expect(duplicates(text)).toEqual([[LINE, "Duplicate identifier `a`."]]);
    expect(play(text, context)).toEqual([expected]);
  });

  it("when every name of the store is refused", (context) => {
    const text = script("store b = 2\nstore a, b = bump(), bump(), bump()");
    expect(duplicates(text)).toEqual([
      [LINE + 1, "Duplicate identifier `a`."],
      [LINE + 1, "Duplicate identifier `b`."],
    ]);
    expect(play(text, context)).toEqual(["Value 3 1 2.\n"]);
  });

  it("when its one name is refused", (context) => {
    const text = script("store a = bump(), bump()", "Value {z} {a}.");
    expect(duplicates(text)).toEqual([[LINE, "Duplicate identifier `a`."]]);
    expect(play(text, context)).toEqual(["Value 2 1.\n"]);
  });

  it("when the name repeats a const", (context) => {
    const text = `const K = 9\n${BUMP}store b, K = 5, bump()\n\nscene start\n  Value {z} {K} {b}.\nend\n`;
    expect(duplicates(text)).toEqual([[6, "Duplicate identifier `K`."]]);
    expect(play(text, context)).toEqual(["Value 1 9 5.\n"]);
  });

  it("when the refused value is a function that is never called", (context) => {
    const text = script("store b, a = 5, function() return bump() end");
    expect(duplicates(text)).toEqual([[LINE, "Duplicate identifier `a`."]]);
    expect(play(text, context)).toEqual(["Value 0 1 5.\n"]);
  });
});

describe("a function among a store's values after its last name", () => {
  it.for<[string, string, number, string]>([
    ["of a declared name", "store b = 5, function() return bump() end", 0, "Value 0 1 5.\n"],
    ["of a declared name, called", "store b = 5, (function() return bump() end)()", 0, "Value 1 1 5.\n"],
    ["of a refused name", "store b, a = 5, 6, function() return bump() end", 1, "Value 0 1 5.\n"],
    [
      "beside a function the name is given",
      "store b = (function() return bump() end)(), (function() return bump() end)()",
      0,
      "Value 2 1 6.\n",
    ],
  ])("%s", ([_, stores, errors, expected], context) => {
    const text = script(stores);
    expect(duplicates(text)).toHaveLength(errors);
    expect(compileScript(text).program.chunks === undefined).toBe(false);
    expect(play(text, context)).toEqual([expected]);
  });

  it("is built again when an edit changes it", () => {
    const session = programSession(script("store b = 5, (function() return bump() end)()"));
    const edited = session.edit("(function() return bump() end)()", "(function() return pair() end)()");
    const cold = compileScript(session.text).program;
    expect(errorsOf(session.program)).toEqual([]);
    expect(describeRoot(edited)).toEqual(describeRoot(cold.chunks!));
  });
});

describe("an issue a refused store's value raises", () => {
  const TRIGGER =
    'function trigger()\n  display({text = "A", continues = true})\n  return 0\nend\n';

  it.each([
    ["one refused name", "store b, a = 5, trigger()"],
    ["only refused names", "store a = trigger()"],
  ])("is a warning at a store of %s", (_, stores) => {
    const text = `${TRIGGER}store a = 1\n${stores}\n\nscene start\n  Hello.\nend\n`;
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    expect(
      warningsOf(program)
        .filter(([, message]) => message.startsWith("This starting value raised a warning"))
        .map(([line]) => line),
    ).toEqual([5]);
  });
});

describe("an edit that changes whether a store's name is refused", () => {
  const free = script("store b, a = 5, bump()").replace("store a = 1", "store c = 1");
  const refused = script("store b, a = 5, bump()");

  it.for<[string, string, string, string, string, string]>([
    ["refuses it", free, "store c = 1", "store a = 1", refused, "Value 1 1 5.\n"],
    ["frees it", refused, "store a = 1", "store c = 1", free, "Value 1 6 5.\n"],
  ])("%s", ([_, before, from, to, after, expected], context) => {
    const session = programSession(before);
    const edited = session.edit(from, to);
    expect(session.text).toBe(after);
    const cold = compileScript(after).program;
    expect(errorsOf(session.program)).toEqual(errorsOf(cold));
    expect(describeRoot(edited)).toEqual(describeRoot(cold.chunks!));
    expect(play(after, context)).toEqual([expected]);
  });
});
