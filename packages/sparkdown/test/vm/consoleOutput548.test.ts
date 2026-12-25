import { describe, expect, test } from "vitest";
import type { LogLevel } from "../../src/vm";
import { fixedHost } from "../engineUnderTest";
import { compileScript } from "../program/programHarness";
import { withTypes } from "../typecheck/compiledTypes";
import { rootOf, script, vmOf } from "./storyVmHarness";

const messagesOf = async (text: string): Promise<string[]> => {
  const { compiler, program } = compileScript(text);
  return Object.values((await withTypes(compiler, program)).program.diagnostics ?? {})
    .flat()
    .map(({ message }: any) => String(message?.value ?? message));
};

const played = (...lines: string[]) => {
  const text = script(...lines);
  const logged: { level: LogLevel; text: string; line: number | undefined }[] = [];
  const root = rootOf(text);
  const lineAt = (at: number | null) => (at === null ? undefined : root.locationOf(at)?.startLine);
  const { vm } = vmOf(text, {}, fixedHost({ log: (level, said, at) => logged.push({ level, text: said, line: lineAt(at) }) }));
  vm.start({ kind: "flow", name: "start" });
  const displays: unknown[] = [];
  const warnings: { text: string; line: number | undefined }[] = [];
  const texts: string[] = [];
  for (let guard = 0; guard < 50; guard += 1) {
    const { stop, diagnostics } = vm.run();
    for (const { severity, message, address } of diagnostics) {
      expect(severity).toBe("warning");
      warnings.push({ text: message, line: lineAt(address ?? null) });
    }
    if (stop.kind === "beat") {
      displays.push(...stop.beat.display);
      texts.push(stop.beat.parts.map((part) => ("text" in part ? part.text : "")).join("").trim());
    }
    if (stop.kind === "ended") {
      return { displays, logged, texts, warnings };
    }
  }
  throw new Error("The story did not end.");
};

const inFunction = (statement: string, line = "& f()") => [
  "scene start",
  `  ${line}`,
  "  After.",
  "end",
  "",
  "function f()",
  `  ${statement}`,
  "end",
];

describe("print", () => {
  test("logs its arguments joined by a space at the call, and shows nothing", () => {
    const { displays, logged, texts } = played(...inFunction('print("a", 1)'));
    expect(logged).toEqual([{ level: "info", text: "a 1", line: 6 }]);
    expect(texts).toEqual(["After."]);
    expect(displays).toHaveLength(1);
  });

  test("writes each argument as tostring writes it", () => {
    const { logged } = played(...inFunction("print(nil, true, 1.5, @`*b*`)"));
    expect(logged.map(({ text }) => text)).toEqual(["nil true 1.5 b"]);
  });

  test("adds nothing to a line it is called in", () => {
    const { logged, texts } = played(...inFunction('print("aside")', "Said{f()}."));
    expect(texts).toEqual(["Said.", "After."]);
    expect(logged.map(({ text }) => text)).toEqual(["aside"]);
  });
});

describe("warn", () => {
  test("warns with its arguments joined by a space at the call, and the story goes on", () => {
    const { texts, warnings } = played(...inFunction('warn("low on", 2)'));
    expect(warnings.map(({ text }) => text)).toEqual([expect.stringMatching(/low on 2$/)]);
    expect(warnings[0]!.line).toBe(6);
    expect(texts).toEqual(["After."]);
  });

  test("is not caught by pcall, and is a value a local can hold", () => {
    const { warnings } = played(...inFunction('local w = warn pcall(w, "x")'));
    expect(warnings.map(({ text }) => text)).toEqual([expect.stringMatching(/x$/)]);
  });

  test("is found by a closure that calls it", () => {
    const { warnings } = played(...inFunction('local g = function() warn("inner") end g()'));
    expect(warnings).toHaveLength(1);
  });
});

describe("display with text", () => {
  test.each([
    ["a string", '"Hi *there*"'],
    ["story text", "@`Hi *there*`"],
  ])("shows %s as display({ text = ... }) does", (_, value) => {
    const short = played(...inFunction(`display(${value})`));
    const long = played(...inFunction(`display({ text = ${value} })`));
    expect(short.displays).toEqual(long.displays);
    expect(short.displays).toHaveLength(2);
    expect(short.texts).toEqual(long.texts);
  });

  test("joins several values with a space, as print does", () => {
    expect(played(...inFunction('display("score:", 42)')).texts).toEqual(["score: 42", "After."]);
    expect(played(...inFunction('display("Hi", "you")', "Oh. {f()}!")).texts).toEqual(["Oh. Hi you!", "After."]);
    const styled = played(...inFunction("display(@`*Ace*`, 42)"));
    expect(styled.displays).toEqual(played(...inFunction("display(@`*Ace* 42`)")).displays);
  });

  test("is found by a closure that calls it", () => {
    expect(played(...inFunction('local g = function() display("inner") end g()')).texts).toEqual(["inner", "After."]);
  });

  test("shows a number as tostring writes it", () => {
    expect(played(...inFunction("display(1.5)")).texts).toEqual(["1.5", "After."]);
  });

  test("adds its text to the string being built, with no line break", () => {
    expect(played(...inFunction('display("Hi")', "Oh. {f()}!")).texts).toEqual(["Oh. Hi!", "After."]);
  });
});

describe("the names a script cannot take", () => {
  test("log is not a builtin", async () => {
    expect((await messagesOf(script(...inFunction('log("x")')))).join("\n")).toContain("log");
    const own = script("scene start", "  {log(1)}", "end", "", "function log(x)", "  return x + 1", "end");
    expect(await messagesOf(own)).toEqual([]);
  });

  test.each(["print", "warn"])("%s is reported when a script assigns it", async (name) => {
    expect(await messagesOf(script(...inFunction(`${name} = nil`)))).toEqual(
      (await messagesOf(script(...inFunction("print = nil")))).map((message) => message.replaceAll("print", name)),
    );
    expect(await messagesOf(script(...inFunction(`${name} = nil`)))).not.toEqual([]);
  });

  test("a function named warn draws the reports a function named print draws", async () => {
    const own = (name: string) =>
      messagesOf(script("scene start", "  Hi.", "end", "", `function ${name}(x)`, "  return x", "end"));
    expect(await own("warn")).toEqual((await own("print")).map((message) => message.replaceAll("print", "warn")));
    expect(await own("warn")).not.toEqual([]);
  });
});
