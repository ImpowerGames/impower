import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { luauInputs } from "../compiler/luauFixtures";
import { loweredOutsideRebuilt } from "./memoLowering";
import { describeRoot, MAIN_URI, programCompiler, programSession } from "./programHarness";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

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

const reported = (program: SparkProgram): string[] =>
  (program.diagnostics?.[MAIN_URI] ?? [])
    .map(({ code, data, range, message }) => {
      const text = reportText({ code, message, data });
      return `${range.start.line + 1}:${range.start.character + 1} ${text}`;
    })
    .sort();

const newCompile = (text: string): SparkProgram =>
  quietly(() => programCompiler({ [MAIN_URI]: text }).compile().program);

const expectSameAsNewCompile = (s: Session): string[] => {
  const cold = newCompile(s.text);
  expect(reported(s.program)).toEqual(reported(cold));
  expect(s.program.diagnostics).toEqual(cold.diagnostics);
  expect(!!s.program.chunks).toBe(!!cold.chunks);
  if (cold.chunks) {
    expect(describeRoot(s.program.chunks!)).toEqual(describeRoot(cold.chunks));
  }
  return reported(s.program);
};

const relowered = (s: Session): string[] =>
  loweredOutsideRebuilt(s.compiler.memoStats(MAIN_URI)!, s.text);

const STORY = ["", "scene start", "  Hello.", "end", ""];

const script = (...lines: string[]) => [...lines, ...STORY].join("\n");

const UNREAD = Array.from({ length: 6 }, (_, i) => `  local p${i} = ${i}`);

const sumScript = (parameters: string) =>
  script(
    `function sum(${parameters})`,
    ...UNREAD,
    "  local total = a",
    "  total = total + b",
    "  print(total)",
    "  return total",
    "end",
    "",
    "function other(b)",
    "  print(b)",
    "end",
  );

describe("an edit to a function's parameters reports what a new compile of the text reports (I-3931)", () => {
  it("an edit that leaves the header unfinished", () => {
    const s = programSession(
      script(
        "function i(x: number",
        "  | string)",
        "  local u: number --[=[a]b]=] print(u)",
        "  local c, d = 1,",
        "    if x then",
        "      2",
        "end",
      ),
    );
    s.edit("function i(", "scene intro\n  Hi.\nend\n\nfunction i(");
    expectSameAsNewCompile(s);
    s.edit("(x: number", "");
    expect(expectSameAsNewCompile(s)).toContain(`9:8 ${coded("unresolved-variable", { name: "x" })}`);
  });

  it.each([
    ["renamed", "a, b", "a, c", [`9:19 ${coded("unresolved-variable", { name: "b" })}`]],
    ["removed", "a, b", "a", [`9:19 ${coded("unresolved-variable", { name: "b" })}`]],
    ["added", "a", "a, b", []],
  ])("a parameter %s, and put back", (_, before, after, expected) => {
    const s = programSession(sumScript(before));
    const missing = (lines: string[]) => lines.filter((line) => isUnresolved(line));
    const first = missing(expectSameAsNewCompile(s));
    s.edit(`sum(${before})`, `sum(${after})`);
    expect(missing(expectSameAsNewCompile(s))).toEqual(expected);
    s.edit(`sum(${after})`, `sum(${before})`);
    expect(missing(expectSameAsNewCompile(s))).toEqual(first);
  });

  it("a parameter that hides a library", () => {
    const s = programSession(
      script("function first(table)", ...UNREAD, "  print(table.x)", "end"),
    );
    s.edit("first(table)", "first(list)");
    expect(expectSameAsNewCompile(s)).toContain(`8:9 ${coded("unresolved-path", { path: "table.x" })}`);
    s.edit("first(list)", "first(table)");
    expect(expectSameAsNewCompile(s)).not.toContain(`8:9 ${coded("unresolved-path", { path: "table.x" })}`);
  });

  it("a parameter of a nested function that hides a library", () => {
    const s = programSession(
      script(
        "function outer(value)",
        "  local function inner(math)",
        ...UNREAD.map((line) => `  ${line}`),
        "    print(math)",
        "    return value",
        "  end",
        "  return inner",
        "end",
      ),
    );
    const missing = `9:11 ${coded("unresolved-variable", { name: "math" })}`;
    s.edit("inner(math)", "inner(list)");
    expect(expectSameAsNewCompile(s)).toContain(missing);
    s.edit("inner(list)", "inner(math)");
    expect(expectSameAsNewCompile(s)).not.toContain(missing);
  });

  it("a parameter of a define's method", () => {
    const s = programSession(
      script(
        "define foo with",
        "  function bar(self, n)",
        ...UNREAD.map((line) => `  ${line}`),
        "    print(n)",
        "  end",
        "end",
      ),
    );
    const missing = `9:11 ${coded("unresolved-variable", { name: "n" })}`;
    s.edit("self, n", "self, m");
    expect(expectSameAsNewCompile(s)).toContain(missing);
    s.edit("self, m", "self, n");
    expect(expectSameAsNewCompile(s)).not.toContain(missing);
  });

  it("a parameter lost when its function is renamed back", () => {
    const s = programSession(script("function sum(a, c)", ...UNREAD, "  print(b)", "end"));
    const missing = `8:9 ${coded("unresolved-variable", { name: "b" })}`;
    expect(expectSameAsNewCompile(s)).toContain(missing);
    s.edit("sum(a, c)", "add(a, b)");
    expect(expectSameAsNewCompile(s)).not.toContain(missing);
    s.edit("add(a, b)", "sum(a, c)");
    expect(expectSameAsNewCompile(s)).toContain(missing);
  });

  it("lowers again only the statements that read the parameter", () => {
    const s = programSession(sumScript("a, b"));
    s.edit("local p0 = 0", "local p0 = 10");
    s.edit("sum(a, b)", "sum(a, c)");
    expect(relowered(s)).toEqual(["total = total + b"]);
    s.edit("local p0 = 10", "local p0 = 20");
    expect(relowered(s)).toEqual([]);
    expectSameAsNewCompile(s);
  });
});

describe("an edit that changes what a name refers to reports what a new compile of the text reports (I-3931)", () => {
  it.each([
    ["a local that hides a library", "do local table = {}\n  end", "local table = {}", "print(table.x)"],
    ["a local whose method is called", "do local a = {}\n  end", "local a = {}", "print(a:deep(1))"],
    ["a local made constant", "local a = 1", "const a = 1", "a = 2"],
  ])("%s", (_, before, after, reader) => {
    const s = programSession(
      script(
        "function run()",
        `  ${before}`,
        ...UNREAD,
        `  ${reader}`,
        "  if p0 then",
        ...UNREAD.map((line) => `  ${line}`),
        `    ${reader}`,
        "  end",
        "end",
      ),
    );
    for (const [from, to] of [
      [before, after],
      [after, before],
    ]) {
      s.edit(from!, to!);
      expectSameAsNewCompile(s);
    }
  });

  it.each([
    ["a while loop", "while p0 do"],
    ["an if block", "if p0 then"],
  ])("a local that hides a library from %s lowered again since", (_, head) => {
    const closed = "do local table = {}\n  end";
    const s = programSession(
      script(
        "function run()",
        `  ${closed}`,
        ...UNREAD,
        `  ${head}`,
        ...UNREAD.map((_, i) => `    print(${i})`),
        "    print(table.x)",
        "  end",
        "end",
      ),
    );
    const missing = `17:11 ${coded("unresolved-path", { path: "table.x" })}`;
    s.edit("print(0)", "print(10)");
    expect(expectSameAsNewCompile(s)).toContain(missing);
    s.edit(closed, "local table = {}");
    expect(expectSameAsNewCompile(s)).not.toContain(missing.replace("17", "16"));
    s.edit("print(10)", "print(0)");
    s.edit("local table = {}", closed);
    expect(expectSameAsNewCompile(s)).toContain(missing);
  });
});

describe("an edit inside a block's body (I-3931)", () => {
  it.each([
    ["a loop", "while a do"],
    ["an if block", "if a then"],
  ])("emits only the edited statement again, and keeps the chunk of %s around it", (_, head) => {
    const s = programSession(
      script(
        "function run()",
        "  local a = {}",
        ...UNREAD,
        `  ${head}`,
        ...UNREAD.map((_, i) => `    print(${i})`),
        "  end",
        "end",
      ),
    );
    s.edit("print(5)", "print(50)");
    s.edit("print(3)", "print(a:deep(1), a:deep(2))");
    expect(s.compiler.chunkStore!.emittedLastBuild).toBe(1);
    expectSameAsNewCompile(s);
  });
});

describe("an edit that moves a statement into an unfinished function reports what a new compile of the text reports (I-3931)", () => {
  it("a call and an assignment below a header cut before its parameters", () => {
    const rest = "n) return 1 end";
    const s = programSession(
      script(
        "function run(...)",
        `  function deep (${rest}`,
        "  for i = 1, 3 do print(i) end",
        "  assert(b)",
        "  local size = table.getn({})",
        "  assert(math.sin(1, 2) == size)",
        "end",
      ),
    );
    const wrong = "6:10 math.sin should take 1 parameter, got 2";
    const arity = (lines: string[]) => lines.filter((line) => line.includes("math.sin should take"));
    expect(arity(expectSameAsNewCompile(s))).toHaveLength(1);
    s.edit(rest, "");
    expect(expectSameAsNewCompile(s)).not.toContain(wrong);
    expect(arity(reported(s.program))).toEqual([]);
    s.edit("function deep (", `function deep (${rest}`);
    expect(arity(expectSameAsNewCompile(s))).toHaveLength(1);
  });

  it("the vendored calls.luau with a header cut before its parameters", () => {
    const { text } = luauInputs().find(({ name }) => name === "conformance/calls.luau")!;
    const line = text.split("\n")[114]!;
    const head = "function deep (";
    expect(line.startsWith(head)).toBe(true);
    const s = programSession(text);
    s.edit(line, head);
    expect(expectSameAsNewCompile(s).filter((d) => d.includes("math.sin should take"))).toEqual([]);
  });
});
