import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { NullValue, StringValue } from "../../src/ts-vm/Value";
import { MAIN_URI, errorsOf, programCompiler, programSession, scriptFiles } from "./programHarness";
import { coded } from "../reportText";

const MOST_STEPS = 10_500_000;
const TOO_LONG = "it ran for too long without finishing. Check it for a loop that never ends.";
const ENDLESS = coded("error-in-starting-value", { raised: TOO_LONG });

const step = ProgramStory.prototype.Step;
let steps = 0;

beforeEach(() => {
  steps = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  ProgramStory.prototype.Step = function (this: ProgramStory) {
    steps += 1;
    if (steps > MOST_STEPS) {
      throw new TypeError("the test stopped it");
    }
    step.call(this);
  };
});

afterEach(() => {
  ProgramStory.prototype.Step = step;
  vi.restoreAllMocks();
});

const script = (body: string, value = "spin()") =>
  [
    "function spin()",
    ...body.split("\n").map((line) => `  ${line}`),
    "  return 1",
    "end",
    "store before = 2",
    `store x = ${value}`,
    "scene start",
    "  Hello.",
    "end",
    "",
  ].join("\n");

const previewErrors = (
  s: ReturnType<typeof programSession>,
  version: number,
  start: { line: number; character: number },
  end: { line: number; character: number },
  text: string,
) =>
  errorsOf(
    s.compiler.previewCompile({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start, end }, text }],
      root: { uri: MAIN_URI },
      startFrom: { file: MAIN_URI, line: 0 },
    }).program!,
  );

const STORE_LINE = (text: string) => text.split("\n").findIndex((line) => line.startsWith("store x"));

describe("a declaration that never ends", () => {
  it("is reported at the line that runs the file holding the loop, and at the loop", () => {
    const main = 'store before = 2\nrun "spin"\nscene start\n  Hello.\nend\n';
    const compileWith = (text: string) => {
      steps = 0;
      return programCompiler(
        {},
        {
          files: [
            ...scriptFiles({ [MAIN_URI]: main }),
            { uri: "inmemory:///spin.sdm", type: "script", name: "spin", ext: "sdm", text, version: 1, languageId: "luau" },
          ] as never,
        },
      ).compile().program;
    };
    expect(errorsOf(compileWith("local a = 1\n"))).toEqual([]);
    const program = compileWith("while true do end\n");
    expect(errorsOf(program)).toEqual([
      [1, coded("error-in-statement", { raised: TOO_LONG })],
      [0, coded("error-on-line", { raised: TOO_LONG })],
    ]);
    expect(program.chunks).toBeDefined();
  });

  it.each([
    ["a while loop", "while true do end"],
    ["a loop that traps its own errors", "while true do pcall(function() while true do end end) end"],
  ])("is reported at the starting value it belongs to: %s", (_, body) => {
    const text = script(body);
    const s = programSession(text);
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(text), ENDLESS]]);
  });

  it("is told apart from a long loop that ends", () => {
    vi.spyOn(performance, "now").mockReturnValue(0);
    const s = programSession(script("local a = 0\nfor i = 1, 100000 do a = a + i end"));
    expect(errorsOf(s.program)).toEqual([]);
    expect(steps).toBeGreaterThan(1_000_000);
    expect(new ProgramStory(s.root).variablesState.$("x")).toBe(1);
  });

  it("does not run again for an edit that changes no declaration, and follows its line", () => {
    const text = script("local f = function() return true end\nwhile f() do end");
    const s = programSession(text);
    const store = s.compiler.chunkStore!;
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(text), ENDLESS]]);
    for (const [find, replace] of [
      ["Hello.", "Hello there."],
      ["function spin", "\n\nfunction spin"],
      ["scene start", "scene other\n  Elsewhere.\nend\nscene start"],
    ] as const) {
      const runs = store.initializerRuns;
      steps = 0;
      s.edit(find, replace);
      expect(store.initializerRuns, replace).toBe(runs);
      expect(steps, replace).toBe(0);
      expect(errorsOf(s.program), replace).toEqual([[STORE_LINE(s.text), ENDLESS]]);
    }
    steps = 0;
    const top = { line: 0, character: 0 };
    expect(previewErrors(s, 4, top, top, "\n")).toEqual([[STORE_LINE(s.text) + 1, ENDLESS]]);
    expect(steps).toBe(0);
  });

  it("is not run by a story of a program whose compile found it, nor of the next program", () => {
    const s = programSession(script("while true do end"));
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(s.text), ENDLESS]]);
    steps = 0;
    const story = new ProgramStory(s.root);
    expect(story.variablesState.$("before")).toBe(2);
    expect(story.variablesState.GetVariableWithName("x")).toBeInstanceOf(NullValue);
    new ProgramStory(s.edit("Hello.", "Hello there."));
    expect(steps).toBeLessThan(1_000);
  });

  it("leaves a computed key's own code to run each time when the value under the key never ends", () => {
    const s = programSession(
      [
        "store keys = 0",
        "function key()",
        "  keys = keys + 1",
        '  return "k"',
        "end",
        "function spin()",
        "  while true do end",
        "end",
        "define character.hero {",
        "  [key()] = spin()",
        "  mood = 3",
        "}",
        "scene start",
        "  Hello.",
        "end",
        "",
      ].join("\n"),
    );
    expect(errorsOf(s.program).filter(([, message]) => message === ENDLESS)).toEqual([[9, ENDLESS]]);
    steps = 0;
    expect(new ProgramStory(s.root).variablesState.$("keys")).toBe(1);
    expect(steps).toBeLessThan(1_000);
  });

  it("is still remembered after a suggestion that fails another way", () => {
    const s = programSession(script("while true do end"));
    const at = s.text.split("\n").indexOf("store before = 2");
    const failing = previewErrors(s, 1, { line: at, character: 15 }, { line: at, character: 16 }, "nil + 1");
    expect(failing.map(([line]) => line)).toEqual([at, STORE_LINE(s.text)]);
    steps = 0;
    s.edit("Hello.", "Hello there.");
    expect(steps).toBe(0);
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(s.text), ENDLESS]]);
  });

  it("runs again when a declaration, or a function it calls, changes", () => {
    const s = programSession(script("while going() do end").replace("store before", "function going()\n  return true\nend\nstore before"));
    const store = s.compiler.chunkStore!;
    const runs = store.initializerRuns;
    steps = 0;
    s.edit("return true", "return false");
    expect(errorsOf(s.program)).toEqual([]);
    expect(store.initializerRuns).toBe(runs + 1);
    s.edit("return false", "return true");
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(s.text), ENDLESS]]);
    steps = 0;
    s.edit("store x = spin()", "store x = 4");
    expect(errorsOf(s.program)).toEqual([]);
    expect(s.program.chunks).toBeDefined();
  });
});

describe("declarations that take too much time", () => {
  it("stop at the statement running when the time is up, and are not run again for an unrelated edit", () => {
    const SLOW = "local a = 0\nfor i = 1, 100 do a = a + i end";
    const s = programSession(script(SLOW, "3"));
    const store = s.compiler.chunkStore!;
    steps = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => steps * 2);
    s.edit("store before = 2", "store before = spin()");
    expect(errorsOf(s.program)).toEqual([]);
    const whole = steps;
    expect(whole * 2).toBeGreaterThan(2_500);
    expect(whole * 2).toBeLessThan(5_000);
    s.edit("store x = 3", "store x = spin()\nstore after = 5");
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(s.text), ENDLESS]]);
    const runs = store.initializerRuns;
    steps = 0;
    s.edit("Hello.", "Hello there.");
    expect(steps).toBe(0);
    expect(store.initializerRuns).toBe(runs);
    expect(errorsOf(s.program)).toEqual([[STORE_LINE(s.text), ENDLESS]]);
    clock.mockRestore();
    s.edit("store after = 5", "store after = 6");
    expect(errorsOf(s.program)).toEqual([]);
    s.edit("store after = 6", "store after = 5");
    expect(errorsOf(s.program)).toEqual([]);
  });
});

describe("a string value's reading of blank text", () => {
  it("is the one a character by character scan gives", () => {
    const scan = (text: string) => text.split("").every((c) => c === " " || c === "\t");
    const parts = ["", " ", "\t", "\n", "\r", "\v", "\f", "a", "\u00a0", "\u2028", "\u3000", "\ud83d\ude00", "\ud83d", "\0"];
    for (const a of parts) {
      for (const b of parts) {
        for (const c of parts) {
          const text = a + b + c;
          const value = new StringValue(text);
          expect([value.isInlineWhitespace, value.isNewline, value.isNonWhitespace], JSON.stringify(text)).toEqual([
            scan(text),
            text === "\n",
            text !== "\n" && !scan(text),
          ]);
        }
      }
    }
    expect(new StringValue(null as never).isInlineWhitespace).toBe(true);
  });
});
