import { describe, expect, it } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { loweredOutsideRebuilt } from "./memoLowering";
import { describeRoot, MAIN_URI, programCompiler, programSession, storyBeats } from "./programHarness";

const quietly = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

type Session = ReturnType<typeof programSession>;

const padding = (indent: string) =>
  Array.from({ length: 10 }, (_, i) => `${indent}local p${i} = ${i}`);

const script = (ending: readonly string[]) =>
  [
    "function run()",
    '  function foo(n, ...) return n + select("#", ...) end',
    "  local function g()",
    "    local x = 1",
    "    do local bar = 1 end",
    ...padding("    "),
    ...ending.map((line) => `    ${line}`),
    "  end",
    "  return g()",
    "end",
    "scene start",
    "  Got {run()}.",
    "end",
    "",
  ].join("\n");

const sameAsCold = (s: Session) => {
  const cold = quietly(() => programCompiler({ [MAIN_URI]: s.text }).compile().program);
  expect(describeRoot(s.program.chunks!)).toEqual(describeRoot(cold.chunks!));
  expect(s.program.diagnostics).toEqual(cold.diagnostics);
};

const shown = (s: Session): string[] => {
  const { beats, errors } = storyBeats(new ProgramStory(s.program.chunks!));
  return [beats.map((beat) => beat.text.trim()).join(" "), ...errors];
};

const messages = (s: Session): string[] =>
  Object.values(s.program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : String((d.message as { value?: string }).value)));

describe("a return in a function's body (I-1423)", () => {
  it.each([
    ["a return", ["return foo(1, 2)"], "Got 2."],
    ["a return of several values", ["return foo(1, 2), 3"], "Got 2."],
    ["a return inside an `if` block", ["if true then return foo(1, 2) end", "return 0"], "Got 2."],
    ["a local the return returns", ["local r = foo(1, 2)", "return r"], "Got 2."],
  ])("is served from its memo after an edit elsewhere in the function: %s", (_, ending, result) => {
    const s = programSession(script(ending));
    s.edit("local p0 = 0", "local p0 = 10");
    for (const value of ["2", "3", "4"]) {
      s.edit(/local x = \d+/.exec(s.text)![0], `local x = ${value}`);
      expect(loweredOutsideRebuilt(s.compiler.memoStats(MAIN_URI)!, s.text)).toEqual([]);
      sameAsCold(s);
      expect(shown(s)).toEqual([result]);
    }
  });

  it("is lowered again when an edit changes what it reads", () => {
    const s = programSession(script(["return foo(1, 2)"]));
    s.edit("local p0 = 0", "local p0 = 10");
    s.edit("local x = 1", "local x = 2");
    s.edit('function foo(n, ...) return n + select("#", ...) end', "local function foo(n) return n * 100 end");
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got 100."]);
  });
});

describe("a return outside a function's body (I-1423)", () => {
  it("is still reported after an edit elsewhere in its scene", () => {
    const s = programSession(
      ["scene start", "  & local x = 1", ...padding("  & "), "  if true then", "    & return 5", "  end", "end", ""].join("\n"),
    );
    const reported = messages(s).filter((m) => /Return statements can only/.test(m));
    expect(reported).toHaveLength(1);
    s.edit("local p0 = 0", "local p0 = 10");
    for (const value of ["2", "3"]) {
      s.edit(/local x = \d+/.exec(s.text)![0], `local x = ${value}`);
      expect(messages(s).filter((m) => /Return statements can only/.test(m))).toEqual(reported);
      sameAsCold(s);
    }
  });
});

const callsTopLevel = (foo: string, between: readonly string[] = []) =>
  [
    foo,
    ...between,
    "function run()",
    "  local x = 1",
    "  do local bar = 1 end",
    ...padding("  "),
    "  local r = foo(1, 2)",
    "  return r",
    "end",
    "scene start",
    "  Got {run()}.",
    "end",
    "",
  ].join("\n");

const FOO = "function foo(n, m) return n + m end";

describe("a call of a top-level function, in another top-level function's body (I-1564)", () => {
  it.each([
    ["a function of fixed parameters", FOO, [], "Got 3."],
    ["a variadic function", 'function foo(n, ...) return n + select("#", ...) end', [], "Got 2."],
    ["a function with prose after it", FOO, ["", "Hello.", ""], "Got 3."],
  ])("is served from its memo after an edit elsewhere in the body: %s", (_, foo, between, result) => {
    const s = programSession(callsTopLevel(foo, between));
    s.edit("local p0 = 0", "local p0 = 10");
    for (const value of ["2", "3", "4"]) {
      s.edit(/local x = \d+/.exec(s.text)![0], `local x = ${value}`);
      expect(loweredOutsideRebuilt(s.compiler.memoStats(MAIN_URI)!, s.text)).toEqual([]);
      sameAsCold(s);
      expect(shown(s)).toEqual([result]);
    }
  });

  it.each([
    ["takes a parameter fewer", "function foo(n) return n * 100 end", "Got 100."],
    ["takes a parameter more", "function foo(n, m, o) return n + m + 10 end", "Got 13."],
    ["becomes variadic", 'function foo(n, ...) return n + select("#", ...) end', "Got 2."],
    ["returns otherwise", "function foo(n, m) return n * m * 7 end", "Got 14."],
  ])("compiles as a cold compile does once the function called %s", (_, foo, result) => {
    const s = programSession(callsTopLevel(FOO));
    s.edit("local p0 = 0", "local p0 = 10");
    s.edit("local x = 1", "local x = 2");
    s.edit(FOO, foo);
    sameAsCold(s);
    expect(shown(s)).toEqual([result]);
    s.edit("local x = 2", "local x = 3");
    sameAsCold(s);
    s.edit(foo, FOO);
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got 3."]);
  });

  it("compiles as a cold compile does once the function called goes, and once it is back", () => {
    const s = programSession(callsTopLevel(FOO));
    s.edit("local p0 = 0", "local p0 = 10");
    s.edit("local x = 1", "local x = 2");
    s.edit(FOO, "");
    sameAsCold(s);
    s.edit("function run()", `${FOO}\nfunction run()`);
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got 3."]);
  });

  it("compiles as a cold compile does once the function called moves, as it was, into another function", () => {
    const s = programSession(
      callsTopLevel([FOO, "function other()", "  local y = 1", "  return y", "end"].join("\n")),
    );
    s.edit("local p0 = 0", "local p0 = 10");
    s.edit("local x = 1", "local x = 2");
    s.edit(`${FOO}\nfunction other()\n`, `function other()\n  ${FOO}\n`);
    sameAsCold(s);
    s.edit(`function other()\n  ${FOO}\n`, `${FOO}\nfunction other()\n`);
    sameAsCold(s);
    expect(shown(s)).toEqual(["Got 3."]);
  });
});
