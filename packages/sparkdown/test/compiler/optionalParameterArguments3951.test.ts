import { describe, expect, it, test, vi } from "vitest";
import {
  compileScript,
  errorsOf,
  MAIN_URI,
  programCompiler,
  recordedScript,
  storyBeats,
} from "../program/programHarness";

const callOf = (params: string, call: string, types = "") =>
  `${types}function g(${params})\n  return x == nil\nend\nscene start\n  is {${call}}.\nend\n`;

const divertTo = (params: string, divert: string, end = "fin") =>
  `scene start\n  ${divert}\n  back.\n  fin\nend\nscene two(${params})\n  a {a}, b {b}, x {x}.\n  ${end}\nend\n`;

const errors = (text: string) =>
  errorsOf(compileScript(text).program).map(([, message]) => message);

const raised = (text: string) => {
  const spies = (["log", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  try {
    const shown = errors(text);
    const logged = spies.flatMap((spy) => spy.mock.calls.flat());
    return [...shown, ...logged].filter(
      (message) => typeof message === "string" && message.includes("requires"),
    );
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
};

const none = (count: string) =>
  `Function call to \`g\` requires ${count}, but there weren't any passed to it`;

const TICKET =
  "function f()\n  score = 1\n  return score\nend\n\nfunction g(x: typeof(score)?)\n  return x\nend\n\nscene start\n  & f()\n  & g()\n  Hello.\nend\n";

describe("a call may leave out trailing parameters whose type admits nil (I-3951)", () => {
  it("accepts the ticket's script", () => {
    expect(errors(TICKET)).toEqual([]);
  });

  test.for([
    ["x: number?", "g()"],
    ["x: number | nil", "g()"],
    ["x: (number?)", "g()"],
    ["x: nil", "g()"],
    ["x: any", "g()"],
    ["x: unknown", "g()"],
    ["a: number, x: number?", "g(1)"],
    ["a: number, b: string?, x: number?", "g(1)"],
  ] as const)("function g(%s) called as %s binds nil", ([params, call], context) => {
    const text = callOf(params, call);
    expect(errors(text)).toEqual([]);
    const played = storyBeats(recordedScript(text, context));
    expect(played.errors).toEqual([]);
    expect(played.beats.map((beat) => beat.text)).toEqual(["is true.\n"]);
  });

  test.for([
    ["x: number", "g()", none("1 argument")],
    ["x", "g()", none("1 argument")],
    ["x: { a: number? }", "g()", none("1 argument")],
    ["x: (number?) -> nil", "g()", none("1 argument")],
    ["a: number, x: number?", "g()", none("2 arguments")],
    ["x: number?, b: number", "g()", none("2 arguments")],
    ["x: number?, b: number", "g(1)", "Function call to `g` requires 2 arguments, but only got 1"],
    ["x: number?", "g(1, 2)", "Function call to `g` requires 1 argument, but got 2"],
  ] as const)("function g(%s) called as %s still reports", ([params, call, message]) => {
    expect(errors(callOf(params, call))).toEqual([message]);
  });

  test.for([
    ["number?", "number", [], [none("1 argument")]],
    ["number", "number?", [none("1 argument")], []],
  ] as const)("an edit of the type from %s to %s checks the call again", ([before, after, first, second]) => {
    const text = callOf(`x: ${before}`, "g()");
    const { compiler, compile } = programCompiler({ [MAIN_URI]: text });
    const messages = () => errorsOf(compile().program).map(([, message]) => message);
    expect(messages()).toEqual(first);
    const character = text.indexOf(before);
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: 0, character },
            end: { line: 0, character: character + before.length },
          },
          text: after,
        },
      ],
    });
    expect(messages()).toEqual(second);
  });
});

describe("a divert still has to pass the parameters that do not admit nil (I-3951)", () => {
  test.for([
    ["a: number, x: number?", "-> two", "2 arguments, but there weren't any passed to it"],
    ["x: number", "-> two()", "1 argument, but there weren't any passed to it"],
    ["x", "-> two", "1 argument, but there weren't any passed to it"],
    ["x: number?, b: number", "-> two(1)", "2 arguments, but only got 1"],
    ["a: number, x: number?", "-> two(1, 2, 3)", "2 arguments, but got 3"],
    ["a: number, x: number?", "-> two ->", "2 arguments, but there weren't any passed to it"],
  ] as const)("scene two(%s) reached by %s", ([params, divert, message]) => {
    expect(raised(divertTo(params, divert))).toEqual([
      expect.stringContaining(`Divert to \`two\` requires ${message}`),
    ]);
  });

  test.for([
    ["a: number, x: number?", "-> two(1)"],
    ["x: number?", "-> two"],
  ] as const)("scene two(%s) reached by %s raises nothing", ([params, divert]) => {
    expect(raised(divertTo(params, divert))).toEqual([]);
  });
});

describe("a divert binds nil to the parameters it leaves out (I-3951)", () => {
  const params = "a: number, b: string?, x: number?";
  const branch = `scene start\n  -> two(5)\n  branch two(${params})\n    a {a}, b {b}, x {x}.\n    fin\n  end\nend\n`;
  const onward = `scene start\n  -> mid ->\n  back.\n  fin\nend\nscene mid\n  ->-> two(5)\nend\nscene two(${params})\n  a {a}, b {b}, x {x}.\n  fin\nend\n`;

  test.for([
    ["a scene passed one of three", divertTo(params, "-> two(5)"), ["a 5, b nil, x nil.\n"]],
    ["a scene passed two of three", divertTo(params, "-> two(5, 'k')"), ["a 5, b k, x nil.\n"]],
    ["a scene passed all three", divertTo(params, "-> two(5, 'k', 7)"), ["a 5, b k, x 7.\n"]],
    ["a scene passed none", divertTo("a: number?, b: any, x: nil", "-> two"), ["a nil, b nil, x nil.\n"]],
    ["a tunnel", divertTo(params, "-> two(5) ->", "->->"), ["a 5, b nil, x nil.\n", "back.\n"]],
    ["an onward return", onward, ["a 5, b nil, x nil.\n"]],
    ["a branch", branch, ["a 5, b nil, x nil.\n"]],
  ] as const)("%s", ([, text, beats], context) => {
    expect(errors(text)).toEqual([]);
    const played = storyBeats(recordedScript(text, context));
    expect(played.errors).toEqual([]);
    expect(played.beats.map((beat) => beat.text)).toEqual(beats);
  });
});
