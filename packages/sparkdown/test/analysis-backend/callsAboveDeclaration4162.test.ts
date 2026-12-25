import { afterEach, describe, expect, test, vi } from "vitest";
import { AnalysisSession, disposeAnalyses, URI, type Step } from "./analysisSession";

vi.setConfig({ testTimeout: 60000 });
afterEach(disposeAnalyses);

const script = (mode: string, ...parts: string[]) => `---\ntypecheck: ${mode}\n---\n\n${parts.join("")}`;

const GREET = `function greet(name: string): string
  return "Hello " .. name
end
`;

const OTHER = "inmemory:///other.sd";

async function warnings(source: string | Record<string, string>): Promise<string[]> {
  const session = await AnalysisSession.start(source);
  const { warm } = await session.step();
  return warm.diagnostics[URI]!;
}

function movedBy(lines: number, reported: readonly string[]): string[] {
  return reported.map((line) => line.replace(/^(\d+):(\d+)-(\d+):/, (_all, from, column, to) => `${Number(from) + lines}:${column}-${Number(to) + lines}:`));
}

const mismatch = (range: string, expected: string, got: string) => `${range} TypeMismatch: Expected this to be '${expected}', but got '${got}'`;
const ABS = "CheckedFunctionCallError: the function 'math.abs' expects to get a number as its 1st argument, but is being given a string";

const inBody = (statement: string) => `function caller()\n  ${statement}\nend\n`;

describe("a call above the function it calls is checked as the same call below it (I-4162)", () => {
  test.each([
    ["an argument, in a function", "strict", inBody("greet(5)"), [mismatch("5:8-5:9", "string", "number")]],
    ["an argument, in a store", "strict", "store a = greet(5)\n", [mismatch("4:16-4:17", "string", "number")]],
    ["an argument, in a scene", "strict", "scene start\n  & greet(5)\nend\n", [mismatch("5:10-5:11", "string", "number")]],
    ["the result, in a function", "strict", inBody('return math.abs(greet("a"))'), [mismatch("5:18-5:28", "number", "string")]],
    ["the result, in a store", "strict", 'store a = math.abs(greet("a"))\n', [mismatch("4:19-4:29", "number", "string")]],
    ["the result, in an annotated local", "strict", inBody('local s: number = greet("a")'), [mismatch("5:20-5:30", "number", "string")]],
    ["the result, in a function", "nonstrict", inBody('return math.abs(greet("a"))'), [`5:18-5:28 ${ABS}`]],
    ["the result, in a store", "nonstrict", 'store a = math.abs(greet("a"))\n', [`4:19-4:29 ${ABS}`]],
    ["a right call", "strict", inBody('local s: string = greet("a")'), []],
  ])("%s, %s", async (_name, mode, call, expected) => {
    expect(await warnings(script(mode, call, GREET))).toEqual(expected);
    expect(await warnings(script(mode, GREET, call))).toEqual(movedBy(3, expected));
  });

  test("a function without annotations is known by what it returns, in both orders", async () => {
    const plain = "function twice(x)\n  return tostring(x)\nend\n";
    const call = inBody("local n: number = twice(2)");
    const expected = [mismatch("5:20-5:28", "number", "string")];
    expect(await warnings(script("strict", call, plain))).toEqual(expected);
    expect(await warnings(script("strict", plain, call))).toEqual(movedBy(3, expected));
  });
});

const placed = (source: string, reported: readonly string[]): string[] => {
  const lines = source.split("\n");
  return reported.map((line) => `${lines[Number(line.slice(0, line.indexOf(":")))]!.trim()} | ${line.slice(line.indexOf(" ") + 1)}`).sort();
};

async function inBothOrders(first: string, second: string, others: Record<string, string> = {}): Promise<string[]> {
  const [above, below] = [script("strict", first, second), script("strict", second, first)];
  const reported = placed(above, await warnings({ [URI]: above, ...others }));
  expect(placed(below, await warnings({ [URI]: below, ...others }))).toEqual(reported);
  return reported;
}

const wrong = (statement: string, expected: string, got: string) => `${statement} | TypeMismatch: Expected this to be '${expected}', but got '${got}'`;
const CALLER = 'function caller()\n  greet(5)\n  local s: number = greet("a")\nend\n';
const CALLER_WARNINGS = [wrong("greet(5)", "string", "number"), wrong('local s: number = greet("a")', "number", "string")];

describe("functions that call each other", () => {
  const minus = (statement: string) =>
    `${statement} | UninhabitedTypeFunction: Operator '-' could not be applied to operands of types unknown and number; there is no corresponding overload for __sub`;

  test("are checked by their annotations, two of them and three in a ring", async () => {
    const pair = await inBothOrders(
      'function even(n: number): boolean\n  return odd("a")\nend\n',
      'function odd(n: number): boolean\n  return even("b")\nend\n',
    );
    expect(pair).toEqual([wrong('return even("b")', "number", "string"), wrong('return odd("a")', "number", "string")]);
    const ring = await inBothOrders(
      'function one(n: number): number\n  return two("a")\nend\n',
      'function two(n: number): number\n  return three("b")\nend\nfunction three(n: number): number\n  return one("c")\nend\n',
    );
    expect(ring).toEqual([
      wrong('return one("c")', "number", "string"),
      wrong('return three("b")', "number", "string"),
      wrong('return two("a")', "number", "string"),
    ]);
  });

  test("have only Luau's own warnings about their unknown arguments without annotations", async () => {
    const even = "function even(n)\n  if n == 0 then return true end\n  return odd(n - 1)\nend\n";
    const odd = "function odd(n)\n  if n == 0 then return false end\n  return even(n - 1)\nend\n";
    expect(await inBothOrders(even, odd)).toEqual([minus("return even(n - 1)"), minus("return odd(n - 1)")]);
    const ring = await inBothOrders(
      "function one(n)\n  return two(n - 1)\nend\n",
      "function two(n)\n  return three(n - 1)\nend\nfunction three(n)\n  if n == 0 then return 1 end\n  return one(n - 1)\nend\n",
    );
    expect(ring).toEqual([minus("return one(n - 1)"), minus("return three(n - 1)"), minus("return two(n - 1)")]);
  });

  test("finish when each only returns the other's result, and do not hide a wrong call beside them", async () => {
    const endless = "function a()\n  return b()\nend\nfunction b()\n  return a()\nend\n";
    expect(await inBothOrders(CALLER, endless + GREET)).toEqual(CALLER_WARNINGS);
  });
});

describe("a name with more than one value", () => {
  const NUMERIC = "function greet(n: number): number\n  return n\nend\n";
  const OTHER_FUNCTION = "function other(name: string): string\n  return name\nend\n";

  test("a function declared twice is the last one", async () => {
    expect(await inBothOrders(CALLER, NUMERIC + GREET)).toEqual(CALLER_WARNINGS);
    expect(await inBothOrders(CALLER, GREET + NUMERIC)).toEqual([wrong('local s: number = greet("a")', "number", "string")]);
  });

  test("a function that a function or a scene replaces has no new warning", async () => {
    const right = 'function caller()\n  local s: string = greet("a")\nend\n';
    for (const replaced of ["function swap()\n  greet = other\nend\n", "scene start\n  & greet = other\nend\n"]) {
      expect(await inBothOrders(right, GREET + OTHER_FUNCTION + replaced)).toEqual([]);
      expect(await inBothOrders(CALLER, GREET + OTHER_FUNCTION + replaced)).toEqual(CALLER_WARNINGS);
    }
  });

  test.each([
    ["store", 'store greet = "x"\n'],
    ["function", NUMERIC],
  ])("a function that is a %s in another file is this file's own here", async (_name, other) => {
    expect(await inBothOrders(CALLER, GREET, { [OTHER]: other })).toEqual(CALLER_WARNINGS);
  });
});

describe("a warning that only the order would cause", () => {
  const NESTED = "function setup()\n  function g()\n    return 1\n  end\nend\n";

  test.each([
    ["nil", "store g = nil\n", NESTED],
    ["a number, with a function that assigns it", "store g = 5\n", `${NESTED}function other()\n  g = 5\nend\n`],
  ])("a store of %s above a function inside a function that declares its name is a known name", async (_name, store, rest) => {
    expect(await warnings(script("strict", store, rest))).toEqual([]);
  });

  test.each([
    ["a store", "store g = nil\n", "store g = nil"],
    ["an assignment in a function", "function clear()\n  g = nil\nend\n", "g = nil"],
  ])("%s of a function's name is a wrong value and not an unknown name, in both orders", async (_name, assignment, statement) => {
    expect(await inBothOrders(assignment, "function g()\n  return 1\nend\n")).toEqual([wrong(statement, "(...any) -> number", "nil")]);
  });

  const SQUARE = "function square(x)\n  x.value = x.value * x.value\nend\n";
  const TWICE = "function squaresquare(x)\n  square(x)\n  square(x)\nend\n";
  const PRODUCT =
    "x.value = x.value * x.value | WhereClauseNeeded: Type function instance mul<T, T> depends on generic function parameters but does not appear in the function signature; this construct cannot be type-checked at this time";

  test.each([
    ["an argument given twice", TWICE, []],
    ["an argument given twice, two calls deep", `function four(x)\n  squaresquare(x)\nend\n${TWICE}`, []],
    ["an argument with a field of its own", 'function named(x)\n  square(x)\n  x.name = "a"\nend\n', []],
    ["a wrong argument beside it", `${TWICE}function five()\n  square(5)\nend\n`, [wrong("square(5)", "{ value: T }", "number")]],
    ["a wrong argument of the caller", `${TWICE}function none()\n  squaresquare({})\nend\n`, [wrong("squaresquare({})", "{ value: T } & { value: U }", "{  }")]],
  ])("%s to a function without annotations", async (_name, callers, expected) => {
    expect(await inBothOrders(callers, SQUARE)).toEqual([...expected, PRODUCT].sort());
  });
});

describe("names the file does not declare as functions", () => {
  test("a function of another file stays any value", async () => {
    const files = { [URI]: script("strict", inBody("greet(5)")), [OTHER]: script("strict", GREET) };
    expect(await warnings(files)).toEqual([]);
  });

  test("a file's function is its own for its calls, and leaves another file's calls alone", async () => {
    const files = { [URI]: script("strict", inBody("greet(5)"), GREET), [OTHER]: script("strict", inBody("greet(5)").replace("caller", "other")) };
    const session = await AnalysisSession.start(files);
    const { warm } = await session.step();
    expect(warm.diagnostics).toEqual({ [URI]: [mismatch("5:8-5:9", "string", "number")], [OTHER]: [] });
  });

  test("a method on a definition does not make the definition's name a function", async () => {
    const hero = "define hero:\n  level = 1\nend\nfunction hero.greet(self, n: number)\n  return n\nend\n";
    const text = script("strict", 'function caller()\n  hero.greet("a", 5)\n  hero:greet("a")\nend\n', hero);
    expect(placed(text, await warnings(text)).filter((line) => line.startsWith("hero"))).toEqual([]);
  });

  test("a store read above its declaration stays any value", async () => {
    expect(await warnings(script("strict", inBody("return math.abs(title)"), 'store title = "a"\n'))).toEqual([]);
  });
});

describe("the units an edit checks again", () => {
  const work = ({ warm, fresh, checked, reused }: Step) => {
    expect(warm.diagnostics).toEqual(fresh.diagnostics);
    expect(warm.types).toEqual(fresh.types);
    return { checked, reused };
  };
  const STORY = script(
    "strict",
    'function caller(): string\n  return greet("a")\nend\n',
    GREET,
    "function plain()\n  return greet(\"b\")\nend\nscene four\n  & plain()\nend\n\nscene one\n  & greet(\"x\")\nend\n\nscene two\n  & caller()\nend\n\nscene three\n  local n: number = 1\nend\n",
  );

  test("a body, a call and a signature", async () => {
    const session = await AnalysisSession.start(STORY);
    expect(work(await session.edit('"Hello " .. name', '"Hi " .. name'))).toEqual({ checked: 1, reused: 4 });
    const call = await session.edit('greet("a")', "greet(5)");
    expect(work(call)).toEqual({ checked: 1, reused: 4 });
    expect(call.warm.diagnostics[URI]).toEqual([mismatch("5:15-5:16", "string", "number")]);
    const signature = await session.edit("greet(name: string)", "greet(name: number)");
    expect(work(signature)).toEqual({ checked: 2, reused: 3 });
    expect(signature.warm.diagnostics[URI]).not.toContain(mismatch("5:15-5:16", "string", "number"));
    expect(work(await session.edit("(name: number): string", "(name: number): string?"))).toEqual({ checked: 3, reused: 2 });
  });
});
