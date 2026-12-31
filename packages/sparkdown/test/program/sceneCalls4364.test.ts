import { describe, expect, it, vi } from "vitest";
import { unsupportedConstructMessage } from "../../src/compiler/story/unsupportedConstructMessage";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileScript, programSession, recordedScript, storyBeats } from "./programHarness";
import { reportText } from "../reportText";

const OTHER = ["scene other", "  Hello.", "end", ""];
const START = ["scene start", "  A.", "end", ""];
const inStart = (...lines: string[]) => [...OTHER, "scene start", ...lines.map((line) => `  ${line}`), "end", ""];
const inHandler = (handler: string) => [...OTHER, "layout sheet {", `  button "Go" @click=${handler}`, "}", "", ...START];

const errorsIn = (program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map((diagnostic) => {
      const { start, end } = diagnostic.range;
      return `${start.line}:${start.character}-${end.line}:${end.character} ${reportText(diagnostic)}`;
    });

const compiled = (lines: readonly string[]) => compileScript(lines.join("\n")).program;

const on = (lines: readonly string[], marked: string, name: string, message: string): string => {
  const line = lines.findIndex((text) => text.includes(marked));
  const at = lines[line]!.indexOf(marked) + marked.indexOf(name);
  return `${line}:${at}-${line}:${at + name.length} ${message}`;
};

const GO_TO_OTHER = "`other` is a scene, not a function: go to it with `-> other` on a line of its own.";
const NO_TEXT = "`other` is a scene, not a function, so it gives back no value to show in a line. Go to it with `-> other` on a line of its own.";
const NO_VALUE = "`other` is a scene, not a function: it can't be called and gives back no value.";
const NO_HANDLER = "`other` is a scene, not a function, so a handler can't call it.";
const callInstead = (name: string) =>
  `A function can't be diverted to: call \`${name}\` instead, as \`& ${name}()\` on a line of its own or \`{${name}()}\` in a line.`;

const CALLS: [string, string[], string, string][] = [
  ["a statement", inStart("& other()"), "other()", GO_TO_OTHER],
  ["a statement that passes an argument", inStart("& other(1)"), "other(1)", GO_TO_OTHER],
  ["the second statement on a line", inStart("& local x = 1; other()"), "other()", GO_TO_OTHER],
  ["a statement in a block", inStart("if true then", "  & other()", "end"), "other()", GO_TO_OTHER],
  ["story text", inStart("B {other()}."), "other()", NO_TEXT],
  ["the call shorthand in story text", inStart("B {{other}}."), "{{other", NO_TEXT],
  ["an operator in story text", inStart("B {other() + 1}."), "other()", NO_VALUE],
  ["a string", inStart('& x = "a {other()}"'), "other()", NO_VALUE],
  ["an if header", inStart("if other() then", "  A.", "end"), "other()", NO_VALUE],
  ["the condition around a choice", inStart("choose", "  if other() then", "    * Buy", "      A.", "  end", "end"), "other()", NO_VALUE],
  ["another call's arguments", inStart("& print(1, other())"), "other()", NO_VALUE],
  ["a store's value", [...OTHER, "store m = other()", "", ...START], "other()", NO_VALUE],
  ["a function's body", [...OTHER, "function f()", "  other()", "  return 1", "end", "", ...START], "other()", NO_VALUE],
  ["a function's return", [...OTHER, "function f()", "  return other()", "end", "", ...START], "other()", NO_VALUE],
  ["a layout's text", [...OTHER, "layout sheet {", '  text "a {other()}"', "}", "", ...START], "other()", NO_VALUE],
  ["an inline handler", inHandler("{ other() }"), "other()", NO_HANDLER],
  ["a handler", inHandler("other()"), "other()", NO_HANDLER],
  ["a handler that passes an argument", inHandler("other(1)"), "other(1)", NO_HANDLER],
  [
    "a define's field",
    [...OTHER, "define item {", "  price = 0", "}", "", "define item.x {", "  price = other()", "}", "", ...START],
    "other()",
    NO_VALUE,
  ],
  [
    "a divert's arguments",
    [...OTHER, "scene shop(a)", "  {a}", "end", "", "scene start", "  -> shop(other())", "end", ""],
    "other()",
    NO_VALUE,
  ],
];

describe("a call of a scene, a branch or a label (impower-internal#4364)", () => {
  it.each(CALLS)("is one error on the called name in %s", (_, lines, call, message) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const program = compiled(lines);
    expect(errorsIn(program)).toEqual([on(lines, call, "other", message)]);
    expect(program.chunks).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it.each([
    ["a function value", inStart("& g = function() other() end")],
    ["a function value in another", inStart("& g = function() return function() return other() + 1 end end")],
    ["a function value in story text", inStart("A {(function() return other() end)()}.")],
    ["a function value in a handler", inHandler("{ local g = function() other() end; g() }")],
    ["a function value in a store", [...OTHER, "store g = function() return other() end", "", ...START]],
    ["a named function in another", [...OTHER, "function f()", "  local function g() return other() end", "  return g()", "end", "", ...START]],
    ["a define's function", [...OTHER, "define thing {", "  function hit()", "    other()", "  end", "}", "", ...START]],
  ])("is one error on the called name in %s", (_, lines) => {
    expect(errorsIn(compiled(lines))).toEqual([on(lines, "other()", "other", NO_VALUE)]);
  });

  it.each([
    ["a local", inStart("& local other = function() return 1 end", "& g = function() return other() end")],
    ["an assigned global", inStart("& other = function() return 1 end", "& g = function() return other() end")],
    ["the scene as a value", inStart("& g = function() return other end")],
  ])("is no error where a function value reads %s of the scene's name", (_, lines) => {
    expect(errorsIn(compiled(lines))).toEqual([]);
  });

  it("names a branch", () => {
    const lines = ["scene start", "  & spot()", "  branch spot", "    Hi.", "  end", "end", ""];
    expect(errorsIn(compiled(lines))).toEqual([
      on(lines, "spot()", "spot", "`spot` is a branch, not a function: go to it with `-> spot` on a line of its own."),
    ]);
  });

  it("names a label, and a label a divert passes arguments", () => {
    const lines = ["scene start", "  label again", "  A.", "  & again()", "  -> again(1)", "end", ""];
    expect(errorsIn(compiled(lines)).sort()).toEqual([
      on(lines, "again()", "again", "`again` is a label, not a function: go to it with `-> again` on a line of its own."),
      on(lines, "-> again(1)", "-> again(1)", "`again` is a label, which takes no arguments: go to it with `-> again`."),
    ]);
  });

  it("writes the argument list of a scene that takes arguments", () => {
    for (const call of ["shop()", "shop(1)"]) {
      const lines = ["scene shop(a)", "  {a}", "end", "", "scene start", `  & ${call}`, "end", ""];
      expect(errorsIn(compiled(lines))).toEqual([
        on(lines, `& ${call}`, "shop", "`shop` is a scene, not a function: go to it with `-> shop(…)` on a line of its own."),
      ]);
    }
  });

  it("reports each call on its own name", () => {
    const lines = inStart("A {other()} b {other()}.");
    const text = lines[5]!;
    const at = [text.indexOf("other"), text.lastIndexOf("other")];
    expect(errorsIn(compiled(lines))).toEqual(at.map((from) => `5:${from}-5:${from + 5} ${NO_TEXT}`));
  });

  it("follows an edit that turns the function into a scene and back, and lines added above", () => {
    const lines = ["function other()", "  return 1", "end", "", "scene start", "  B {other()}.", "  & g = function() other() end", "  & other()", "end", ""];
    const session = programSession(lines.join("\n"));
    expect(errorsIn(session.program)).toEqual([]);
    session.edit("function other()\n  return 1", "scene other\n  Hello.");
    const expected = () => errorsIn(compileScript(session.text).program);
    expect(expected()).toHaveLength(3);
    expect(errorsIn(session.program)).toEqual(expected());
    session.edit("  B {", "  Another line.\n  B {");
    expect(errorsIn(session.program)).toEqual(expected());
    session.edit("  Hello.", "  Hello.\n  Again.");
    expect(errorsIn(session.program)).toEqual(expected());
    session.edit("scene other\n  Hello.\n  Again.", "function other()\n  return 1");
    expect(errorsIn(session.program)).toEqual([]);
  });

  it("follows an edit that turns the function a define's field calls into a scene and back", () => {
    const lines = ["function other()", "  return 1", "end", "", "define item {", "  price = 0", "}", ""];
    const session = programSession([...lines, "define item.x {", "  price = other()", "}", "", ...START].join("\n"));
    const refused = errorsIn(session.program);
    expect(refused).toEqual([expect.stringMatching(/ unreadable-property-value$/)]);
    session.edit("function other()\n  return 1", "scene other\n  Hello.");
    expect(errorsIn(session.program)).toEqual([expect.stringContaining(NO_VALUE)]);
    session.edit("scene other\n  Hello.", "function other()\n  return 1");
    expect(errorsIn(session.program)).toEqual(refused);
  });

  it.each([
    ["a scene", inStart("-> other")],
    ["a scene that takes an argument", ["scene shop(a)", "  {a}", "end", "", "scene start", "  -> shop(1)", "end", ""]],
    ["a branch", ["scene start", "  -> spot", "  branch spot", "    Hi.", "  end", "end", ""]],
    ["a label", ["scene start", "  label again", "  A.", "  -> again", "end", ""]],
    ["a library function", inStart("& print()", "A {print()} b.")],
  ])("advises a sheet the compiler takes for %s", (_, lines) => {
    expect(errorsIn(compiled(lines))).toEqual([]);
  });
});

describe("a divert to a library function (impower-internal#4364)", () => {
  it.each([
    ["print", "-> print"],
    ["print", "-> print(1)"],
    ["next", "-> next"],
    ["next", "-> next(1)"],
    ["print", "A. -> print(1)"],
  ])("is one error on %s in `%s`", (name, line) => {
    const lines = inStart(line);
    expect(errorsIn(compiled(lines))).toEqual([on(lines, `-> ${name}`, name, callInstead(name))]);
  });

  it("is one error in a choose block", () => {
    const lines = [
      ...["function own()", "  return 1", "end", ""],
      ...inStart("choose", "  * B -> own", "  * C -> print", "end"),
    ];
    expect(errorsIn(compiled(lines))).toEqual([
      on(lines, "-> own", "own", callInstead("own")),
      on(lines, "-> print", "print", callInstead("print")),
    ]);
  });

  it("finds nothing at an engine function no script calls by that name", () => {
    const lines = inStart("-> TURNS_SINCE");
    expect(errorsIn(compiled(lines))).toEqual([on(lines, "-> TURNS_SINCE", "TURNS_SINCE", "target not found: `-> TURNS_SINCE`")]);
  });

  it.for<[string, string[]]>([
    ["scene", ["scene next(a)", "  Next {a}.", "end", "", "scene start", "  -> next(7)", "end", ""]],
    ["branch", ["scene start", "  -> next(7)", "  branch next(a)", "    Next {a}.", "  end", "end", ""]],
  ])("goes to a %s of the function's name and passes its argument", ([, lines], context) => {
    expect(errorsIn(compiled(lines))).toEqual([]);
    const { beats, errors } = storyBeats(recordedScript(lines.join("\n"), context), "start");
    expect(errors).toEqual([]);
    expect(beats.map(({ text }) => text)).toEqual(["Next 7.\n"]);
  });
});

describe("a construct the program cannot build (impower-internal#4364)", () => {
  it.each(["Divert", "DivertTarget", "Expression", "Function", "Knot", "ParsedObject", "an operand of CallStd"])(
    "keeps the name %s out of its message",
    (construct) => {
      expect(unsupportedConstructMessage(construct)).toBe("This statement cannot be compiled as it is written.");
    },
  );

  it("keeps the construct beside the message", () => {
    const { program } = compileScript(
      ["scene start", "  choose", "    for i = 1, 2 do", "      * B {i}", "        break", "    end", "  end", "end", ""].join("\n"),
    );
    const [found] = Object.values(program.diagnostics ?? {}).flat();
    expect(found).toMatchObject({
      construct: "a break or continue inside a choice's body",
      message: { value: expect.stringMatching(/^A `break` or `continue` can't stand in a choice's body/) },
    });
  });

  it("reports a count with no target once in a choose block", () => {
    const errors = errorsIn(compiled(inStart("choose", "  if count.visits() > 0 then", "    * A", "      B.", "  end", "end")));
    expect(errors).toEqual([expect.stringContaining("`count.visits` takes the scene, branch or label to check")]);
  });
});
