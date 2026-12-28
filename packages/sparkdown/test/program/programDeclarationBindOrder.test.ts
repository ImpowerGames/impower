import { describe, expect, it } from "vitest";
import { STORE_INSIDE_FUNCTION_MESSAGE } from "../../src/compiler/syntax/declarationPlacement";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import {
  MAIN_URI,
  compileScript,
  describeRoot,
  errorsOf,
  programSession,
  recordedScript,
  storyBeats,
  warningsOf,
  type RecordingContext,
} from "./programHarness";

const errorsBesidePlacement = (program: Parameters<typeof errorsOf>[0]) =>
  errorsOf(program).filter(([, message]) => message !== STORE_INSIDE_FUNCTION_MESSAGE);

const play = (text: string, context: RecordingContext) => {
  const { program } = compileScript(text);
  expect(errorsBesidePlacement(program)).toEqual([]);
  return storyBeats(recordedScript(text, context)).beats.map((b) => b.text);
};

const declarationCode = (root: ProgramRoot): string[][] => {
  const reader = new BinaryProgramReader(root);
  return root.declarations(MAIN_URI)!.arrays.chunks.map((chunk) =>
    [...reader.instructions(chunk)].map(({ offset }) =>
      describeInstruction(chunk, offset, root.table),
    ),
  );
};

const READ_X = ["function readX()", "  return tostring(x)", "end", ""].join("\n");

describe("a multiple declaration binds after its values", () => {
  it("for a store", (context) => {
    expect(play(`${READ_X}store x, y = 1, readX()\n\nscene start\n  Value {y} then {x}.\nend\n`, context)).toEqual([
      "Value nil then 1.\n",
    ]);
  });

  it("for a store whose last value is a spread call", (context) => {
    const script = [
      READ_X,
      "function g()",
      "  return readX(), 7",
      "end",
      "",
      "store x, y, z = 1, g()",
      "",
      "scene start",
      "  Value {x}, {y} and {z}.",
      "end",
      "",
    ].join("\n");
    expect(play(script, context)).toEqual(["Value 1, nil and 7.\n"]);
  });

  it("for a store whose earlier value is a call cut to one value", (context) => {
    const script = [
      READ_X,
      "function pair()",
      "  return 2, 3",
      "end",
      "",
      "store x, y, z = pair(), 1, readX()",
      "",
      "scene start",
      "  Value {x}, {y} and {z}.",
      "end",
      "",
    ].join("\n");
    expect(play(script, context)).toEqual(["Value 2, 1 and nil.\n"]);
  });

  it("keeps the order when an edit adds a name to the list", (context) => {
    const before = `${READ_X}store x = 1\n\nscene start\n  Value {x}.\nend\n`;
    const after = `${READ_X}store x, y = 1, readX()\n\nscene start\n  Value {y} then {x}.\nend\n`;
    const session = programSession(before);
    session.edit("store x = 1", "store x, y = 1, readX()");
    const edited = session.edit("Value {x}.", "Value {y} then {x}.");
    expect(errorsOf(session.program)).toEqual([]);
    expect(session.text).toBe(after);
    expect(describeRoot(edited)).toEqual(describeRoot(compileScript(after).program.chunks!));
    expect(play(after, context)).toEqual(["Value nil then 1.\n"]);
  });

  it("loads a save taken before an edit adds a name to the list", (context) => {
    const before = `${READ_X}store x = 1\n\nscene start\n  Value {x}.\n\n  More {x}.\nend\n`;
    const after = `${READ_X}store x, y = 1, readX()\n\nscene start\n  Value {x}.\n\n  More {x} {y}.\nend\n`;
    const old = recordedScript(before, context);
    expect(old.Continue()).toBe("Value 1.\n");
    const save = old.state.toJson();
    const { program } = compileScript(after);
    expect(errorsOf(program)).toEqual([]);
    const story = recordedScript(after, context);
    story.state.LoadJson(save);
    expect(story.Continue()).toBe("More 1 nil.\n");
  });

  it.for<[string, string, string]>([
    [
      "a scene's local list",
      "scene start\n  local a, b = 1, a\n\n  Value {b}.\nend\n",
      "Value nil.\n",
    ],
    [
      "a local list in a function",
      "function f()\n  local a = 0\n  local a, b = 1, a\n  return b\nend\nscene start\n  Value {f()}.\nend\n",
      "Value 0.\n",
    ],
    [
      "a const list in a function",
      "function f()\n  const a, b = 1, a\n  return b\nend\nscene start\n  Value {f()}.\nend\n",
      "Value nil.\n",
    ],
  ])("for %s", ([_, script, expected], context) => {
    expect(play(script, context)).toEqual([expected]);
  });
});

it.for<[string, string, number, number, string]>([
  ["a spread call", "function pair()\n  return 3, 4\nend\nstore a = 1\nstore b, a = pair()\n\nscene start\n  Value {a} {b}.\nend\n", 4, 4, "Value 1 3.\n"],
  ["its own value", "store a = 1\nstore b, a = 5, 6\n\nscene start\n  Value {a} {b}.\nend\n", 1, 1, "Value 1 5.\n"],
])("drops the value of a duplicate name given by %s", ([_, script, line, firstLine, expected], context) => {
  const { program } = compileScript(script);
  expect(errorsOf(program)).toEqual([
    [line, `Duplicate identifier \`a\`. A store named \`a\` already exists on line ${firstLine} of 'main'`],
  ]);
  expect(storyBeats(recordedScript(script, context)).beats.map((b) => b.text)).toEqual([
    expected,
  ]);
});

describe("separate declarations bind one after another", () => {
  it.for<[string, string, string]>([
    [
      "stores in a function",
      "function holder()\n  store c = 1\n  store d = c + 1\n  return 0\nend\nscene start\n  Value {d}.\nend\n",
      "Value 2.\n",
    ],
    [
      "a store after a store of several names",
      "function holder()\n  store a, b = 1, 2\n  store c = a + b\n  return 0\nend\nscene start\n  Value {c}.\nend\n",
      "Value 3.\n",
    ],
  ])("for %s", ([_, script, expected], context) => {
    expect(play(script, context)).toEqual([expected]);
  });
});

describe("the declaration code", () => {
  it("is unchanged for declarations of one name", () => {
    expect(declarationCode(compileScript("store x = 1\nconst Y = 2\n\nscene start\n  Hello.\nend\n").program.chunks!)).toEqual([
      ["Int 1", "SetVar x flags 3"],
      ["Int 2", "SetVar Y flags 3"],
    ]);
    expect(
      declarationCode(
        compileScript("function holder()\n  store a = 1\n  store b = 2\n  return 0\nend\nscene start\n  Hello.\nend\n")
          .program.chunks!,
      ),
    ).toEqual([["Int 1", "SetVar a flags 3", "Int 2", "SetVar b flags 3"]]);
  });

  it("evaluates a store's values before it declares, and names each later value's global", () => {
    expect(
      declarationCode(
        compileScript(
          "function holder()\n  store c = 0\n  store a, b = 1, 2\n  store d = 3\n  return 0\nend\nscene start\n  Hello.\nend\n",
        ).program.chunks!,
      ),
    ).toEqual([
      [
        "Int 0",
        "SetVar c flags 3",
        "Int 1",
        "DeclareValue 2",
        "Int 2",
        "SetVar b flags 3",
        "SetVar a flags 3",
        "DeclareValue 3",
        "Int 3",
        "SetVar d flags 3",
      ],
    ]);
  });
});

describe("an issue a store's value raises", () => {
  const errorLinesOf = (text: string) => {
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    return errorsBesidePlacement(program).map(([line]) => line);
  };

  const warningLinesOf = (text: string) => {
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    expect(errorsBesidePlacement(program)).toEqual([]);
    return warningsOf(program)
      .filter(([, message]) => message === JOIN_WARNING)
      .map(([line]) => line);
  };

  const JOIN_WARNING =
    "This starting value raised a warning when it ran: This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.";

  const FAIL = "1 // nil";
  const WARN = "trigger()";
  const TRIGGER = 'function trigger()\n  display({text = "A", continues = true})\n  return 0\nend\n';

  const holder = (values: string, after = "2") =>
    `${TRIGGER}function holder()\n  store c = 1\n  store a, b, e = ${values}\n  store d = ${after}\n  return 0\nend\nscene start\n  Hello.\nend\n`;

  it.each([
    ["the first value", `${FAIL}, 2, 3`],
    ["a middle value", `1, ${FAIL}, 3`],
    ["the last value", `1, 2, ${FAIL}`],
    ["a value after the last name", `1, 2, 3, ${FAIL}`],
  ])("reports an error in %s at that store", (_, values) => {
    expect(errorLinesOf(holder(values))).toEqual([6]);
  });

  it.each([
    ["the first value", `${WARN}, 2, 3`],
    ["a middle value", `1, ${WARN}, 3`],
    ["the last value", `1, 2, ${WARN}`],
  ])("reports a warning in %s at that store", (_, values) => {
    expect(warningLinesOf(holder(values))).toEqual([6]);
  });

  it("reports an error in the store after it at that store", () => {
    expect(errorLinesOf(holder("1, 2, 3", FAIL))).toEqual([7]);
  });

  it("reports a warning in the store after it at that store", () => {
    expect(warningLinesOf(holder("1, 2, 3", WARN))).toEqual([7]);
  });

  it("reports an error in a spread call's values at that store, and in the store after it there", () => {
    const pair = "function pair()\n  return 3, 4\nend\n";
    const script = (values: string, after: string) =>
      `${pair}function holder()\n  store c = 1\n  store a, b, e = ${values}\n  store d = ${after}\n  return 0\nend\nscene start\n  Hello.\nend\n`;
    expect(errorLinesOf(script(`${FAIL}, pair()`, "2"))).toEqual([5]);
    expect(errorLinesOf(script(`1, pair()`, FAIL))).toEqual([6]);
  });
});
