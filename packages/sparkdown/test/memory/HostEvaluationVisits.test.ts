import { describe, expect, test } from "vitest";
import type { ValueRefRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

type Scalar = number | string | boolean;

const functionOf = (header: string, ...body: readonly string[]): string[] => [`function ${header}`, ...body.map((line) => `  ${line}`), "end"];

const ADD = functionOf("m_add(x, y)", "return 1");
const LT = functionOf("m_lt(x, y)", "return true");
const BY_K = "return x.k < y.k";
const CALL = functionOf("m_call(self, n)", "return n");

const twoWith = (metamethod: string, handler: string, names: readonly [string, string] = ["a", "b"]): string[] => [
  `store meta = { ${metamethod} = ${handler} }`,
  ...names.map((name) => `store ${name} = setmetatable({}, meta)`),
];

const oneWith = (name: string, metamethod: string, handler: string): string => `store ${name} = setmetatable({}, { ${metamethod} = ${handler} })`;

const countsOf = (names: readonly string[]): string[] => functionOf("counts()", `return ${names.map((name) => `count.visits(-> ${name})`).join(", ")}`);

const countsRead = (story: CorpusStory): readonly unknown[] => {
  const read = story.perform({ op: "call", name: "counts", args: [] });
  if (!read.ok) {
    throw new Error(`counts failed with ${read.failure.kind}`);
  }
  return read.values;
};

interface Evaluated {
  readonly title: string;
  readonly declared: readonly string[];
  readonly body: readonly string[];
  readonly expression: string | null;
  readonly value: Scalar;
  readonly counted: readonly string[];
}

const expression = (title: string, declared: readonly string[], text: string, value: Scalar, ...counted: readonly string[]): Evaluated => ({
  title,
  declared,
  body: [`return ${text}`],
  expression: text,
  value,
  counted,
});

const statements = (title: string, declared: readonly string[], body: readonly string[], value: Scalar, ...counted: readonly string[]): Evaluated => ({
  title,
  declared,
  body,
  expression: null,
  value,
  counted,
});

const EVALUATED: readonly Evaluated[] = [
  expression("__add of a + 1", [...ADD, ...twoWith("__add", "m_add")], "a + 1", 1, "m_add"),
  expression("__concat of a .. 'x'", [...functionOf("m_concat(x, y)", "return 'joined'"), ...twoWith("__concat", "m_concat")], "a .. 'x'", "joined", "m_concat"),
  expression("__eq of a == b", [...functionOf("m_eq(x, y)", "return true"), ...twoWith("__eq", "m_eq")], "a == b", true, "m_eq"),
  expression("__eq of a not equal to b", [...functionOf("m_eq(x, y)", "return true"), ...twoWith("__eq", "m_eq")], "a ~= b", false, "m_eq"),
  expression("__eq that table.find triggers", [...functionOf("m_eq(x, y)", "return true"), ...twoWith("__eq", "m_eq")], "table.find({ b }, a)", 1, "m_eq"),
  expression("__lt of a less than b", [...LT, ...twoWith("__lt", "m_lt")], "a < b", true, "m_lt"),
  expression("__lt of a greater than b", [...LT, ...twoWith("__lt", "m_lt")], "a > b", true, "m_lt"),
  expression("__lt standing in for __le", [...functionOf("m_less(x, y)", "return false"), ...twoWith("__lt", "m_less", ["low", "high"])], "low <= high", true, "m_less"),
  expression("__le of a at most b", [...functionOf("m_le(x, y)", "return true"), ...twoWith("__le", "m_le")], "a <= b", true, "m_le"),
  expression("__unm of -a", [...functionOf("m_unm(x)", "return 2"), oneWith("a", "__unm", "m_unm")], "-a", 2, "m_unm"),
  expression("__len of #a", [...functionOf("m_len(x)", "return 3"), oneWith("a", "__len", "m_len")], "#a", 3, "m_len"),
  expression("__index of a.missing", [...functionOf("m_index(t, k)", "return 4"), oneWith("a", "__index", "m_index")], "a.missing", 4, "m_index"),
  expression("__call of a(6)", [...CALL, oneWith("a", "__call", "m_call")], "a(6)", 6, "m_call"),
  expression("__call that pcall triggers", [...CALL, oneWith("a", "__call", "m_call")], "select(2, pcall(a, 8))", 8, "m_call"),
  expression("__tostring that tostring triggers", [...functionOf("m_tostring(t)", "return 'named'"), oneWith("a", "__tostring", "m_tostring")], "tostring(a)", "named", "m_tostring"),
  expression(
    "a metamethod that triggers another",
    [...ADD, ...functionOf("m_nested(x)", "return a + 1"), oneWith("a", "__add", "m_add"), oneWith("nested", "__unm", "m_nested")],
    "-nested",
    1,
    "m_nested",
    "m_add",
  ),
  statements(
    "__newindex of an assignment",
    [...functionOf("m_newindex(t, k, v)"), oneWith("a", "__newindex", "m_newindex")],
    ["a.field = 1", "return 7"],
    7,
    "m_newindex",
  ),
  statements(
    "__iter of a for loop",
    [...functionOf("m_iter(t)", "return next, { 5 }"), oneWith("walked", "__iter", "m_iter")],
    ["local sum = 0", "for _, v in walked do", "  sum += v", "end", "return sum"],
    5,
    "m_iter",
  ),
];

const visitedStory = ({ declared, body, expression, counted }: Evaluated, context: Parameters<typeof memoryStory>[1]): CorpusStory =>
  memoryStory(
    lines(
      ...declared,
      "",
      "scene start",
      "  Got {f()}.",
      ...(expression === null ? [] : [`  Saw {${expression}}.`]),
      "  Done.",
      "end",
      "",
      ...functionOf("f()", ...body),
      "",
      ...countsOf(["f", ...counted]),
    ),
    context,
  );

describe("a host evaluation counts no visit, and story code counts one", () => {
  test.for(EVALUATED)("$title", (evaluated, context) => {
    const { expression, value, counted } = evaluated;
    const story = visitedStory(evaluated, context);
    const uncounted = [0, ...counted.map(() => 0)];

    expect(story.perform({ op: "callTracked", name: "f", args: [], as: "tracked" })).toMatchObject({
      ok: true,
      values: [{ kind: "value", value }],
    });
    expect(countsRead(story)).toEqual(uncounted);

    expect(story.perform({ op: "call", name: "f", args: [] })).toMatchObject({ ok: true, values: [value] });
    expect(countsRead(story)).toEqual(uncounted);

    expect(runText(story)).toBe(`Got ${String(value)}.`);
    expect(countsRead(story)).toEqual([1, ...counted.map(() => 1)]);

    if (expression !== null) {
      expect(runText(story)).toBe(`Saw ${String(value)}.`);
      expect(countsRead(story)).toEqual([1, ...counted.map(() => 2)]);
    }
  });
});

const sortingStory = (declared: readonly string[], sort: string, compared: string, context: Parameters<typeof memoryStory>[1]): CorpusStory =>
  memoryStory(
    lines(
      ...declared,
      "store seen = 0",
      "",
      "scene start",
      "  Got {f()}.",
      "  Done.",
      "end",
      "",
      ...functionOf("f()", "local list = { { k = 2 }, { k = 1 } }", sort, "return list[1].k"),
      "",
      ...functionOf(
        "counts()",
        `local visits = count.visits(-> ${compared})`,
        "local counted = visits > seen",
        "seen = visits",
        "return count.visits(-> f), counted",
      ),
    ),
    context,
  );

const expectSorted = (story: CorpusStory, hostCounts: boolean): void => {
  expect(story.perform({ op: "callTracked", name: "f", args: [], as: "tracked" })).toMatchObject({ ok: true, values: [{ kind: "value", value: 1 }] });
  expect(countsRead(story)).toEqual([0, hostCounts]);
  expect(story.perform({ op: "call", name: "f", args: [] })).toMatchObject({ ok: true, values: [1] });
  expect(countsRead(story)).toEqual([0, hostCounts]);
  expect(runText(story)).toBe("Got 1.");
  expect(countsRead(story)).toEqual([1, true]);
};

describe("a sort counts its comparisons' visits as the caller of each has it, however many it makes", () => {
  test("__lt that table.sort triggers counts from story code alone", (context) => {
    const declared = [...functionOf("m_lt(x, y)", BY_K), "store meta = { __lt = m_lt }"];
    expectSorted(sortingStory(declared, "for _, item in list do setmetatable(item, meta) end table.sort(list)", "m_lt", context), false);
  });

  test("a comparator that table.sort calls counts from the host too", (context) => {
    expectSorted(sortingStory(functionOf("by_k(x, y)", BY_K), "table.sort(list, by_k)", "by_k", context), true);
  });
});

test("a host evaluation counts the visit of a function its function calls", (context) => {
  const story = visitedStory(statements("", functionOf("helper()", "return 5"), ["return helper()"], 5, "helper"), context);
  expect(story.perform({ op: "callTracked", name: "f", args: [], as: "tracked" })).toMatchObject({ ok: true, values: [{ kind: "value", value: 5 }] });
  expect(countsRead(story)).toEqual([0, 1]);
  expect(story.perform({ op: "call", name: "f", args: [] })).toMatchObject({ ok: true, values: [5] });
  expect(countsRead(story)).toEqual([0, 2]);
  expect(runText(story)).toBe("Got 5.");
  expect(countsRead(story)).toEqual([1, 3]);
});

const TEXTS = lines(
  ...ADD,
  ...functionOf("m_tostring(t)", "return 'named'"),
  ...functionOf("m_shown(x)", "return 'shown ' .. (a + 1)"),
  ...functionOf("m_shout(self, t)", "return 'shouted'"),
  ...functionOf("m_broken(x)", "error('no')"),
  ...functionOf("m_bad(t)", "return {}"),
  "",
  oneWith("a", "__add", "m_add"),
  oneWith("named", "__tostring", "m_tostring"),
  oneWith("shown", "__tostring", "m_shown"),
  oneWith("shout", "__call", "m_shout"),
  oneWith("called", "__tostring", "shout"),
  oneWith("broken", "__unm", "m_broken"),
  oneWith("bad", "__tostring", "m_bad"),
  "store plain = { name = 'Ada' }",
  "store other = { name = 'Bo' }",
  "",
  "scene start",
  "  Got {named}.",
  "  Saw {shown}.",
  "  Heard {called}.",
  "  Done.",
  "end",
  "",
  ...functionOf(
    "get(which)",
    "if which == 'named' then return named end",
    "if which == 'shown' then return shown end",
    "if which == 'called' then return called end",
    "if which == 'bad' then return bad end",
    "if which == 'plain' then return plain end",
    "if which == 'other' then return other end",
    "if which == 'sum' then return a + 1 end",
    "if which == 'broken' then return -broken end",
    "return get",
  ),
  "",
  ...countsOf(["m_tostring", "m_shown", "m_add", "m_shout", "m_broken", "m_bad"]),
);

const got = (story: CorpusStory, which: string) =>
  story.perform({ op: "callTracked", name: "get", args: [{ kind: "value", value: which }], as: which });

const refOf = (story: CorpusStory, which: string): ValueRefRecord => {
  const called = got(story, which);
  if (!called.ok) {
    throw new Error(`get ${which} failed with ${called.failure.kind}`);
  }
  return called.values[0]!;
};

describe("textTracked counts no visit, and story code counts one", () => {
  test.for([
    ["a __tostring", "named", "named", "Got named.", [1, 0, 0, 0, 0, 0]],
    ["a __tostring that triggers another metamethod", "shown", "shown 1", "Saw shown 1.", [1, 1, 1, 0, 0, 0]],
    ["a __tostring that is a table with __call", "called", "shouted", "Heard shouted.", [1, 1, 1, 1, 0, 0]],
  ] as const)("%s", ([, which, text, line, counted], context) => {
    const story = memoryStory(TEXTS, context);
    const value = refOf(story, which);
    expect(story.perform({ op: "textTracked", value })).toMatchObject({ ok: true, text, ambientReads: 0 });
    expect(countsRead(story)).toEqual([0, 0, 0, 0, 0, 0]);
    let shown = runText(story);
    while (shown !== line && shown !== "Done.") {
      shown = runText(story);
    }
    expect(shown).toBe(line);
    expect(countsRead(story)).toEqual(counted);
  });

  test("a __tostring after a tracked call that ran a metamethod and returned", (context) => {
    const story = memoryStory(TEXTS, context);
    const named = refOf(story, "named");
    expect(got(story, "sum")).toMatchObject({ ok: true, values: [{ kind: "value", value: 1 }] });
    expect(story.perform({ op: "textTracked", value: named })).toMatchObject({ ok: true, text: "named" });
    expect(countsRead(story)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(runText(story)).toBe("Got named.");
    expect(countsRead(story)).toEqual([1, 0, 0, 0, 0, 0]);
  });

  test("a __tostring after a tracked call that raised in a metamethod", (context) => {
    const story = memoryStory(TEXTS, context);
    const named = refOf(story, "named");
    expect(got(story, "broken")).toMatchObject({ ok: false, failure: { kind: "raised" } });
    expect(story.perform({ op: "textTracked", value: named })).toMatchObject({ ok: true, text: "named" });
    expect(countsRead(story)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(story.perform({ op: "start", target: { kind: "beginning" } })).toMatchObject({ ok: true });
    expect(runText(story)).toBe("Got named.");
    expect(countsRead(story)).toEqual([1, 0, 0, 0, 0, 0]);
  });
});

describe("textTracked gives what a __tostring read, and counts no visit when it raises", () => {
  test("a __tostring that reads a global while changes are tracked", (context) => {
    const story = memoryStory(TEXTS, context);
    const shown = refOf(story, "shown");
    story.perform({ op: "trackChanges", tracking: "on" });
    expect(story.perform({ op: "textTracked", value: shown })).toMatchObject({ ok: true, text: "shown 1", reads: { globals: ["a"] } });
  });

  test("a __tostring that returns a table", (context) => {
    const story = memoryStory(TEXTS, context);
    const bad = refOf(story, "bad");
    expect(story.perform({ op: "textTracked", value: bad })).toMatchObject({ ok: false, failure: { kind: "raised" } });
    expect(countsRead(story)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe("textTracked writes what has no __tostring", () => {
  test("plain tables as identities numbered in the order they are first written, with no ambient read", (context) => {
    const story = memoryStory(TEXTS, context);
    const plain = refOf(story, "plain");
    const other = refOf(story, "other");
    for (const [value, text] of [
      [other, "table: 0x00000001"],
      [plain, "table: 0x00000002"],
      [other, "table: 0x00000001"],
    ] as const) {
      expect(story.perform({ op: "textTracked", value })).toMatchObject({ ok: true, text, ambientReads: 0 });
    }
  });

  test("a function by its name", (context) => {
    const story = memoryStory(TEXTS, context);
    const get = refOf(story, "get");
    expect(get.kind).toBe("function");
    expect(story.perform({ op: "textTracked", value: get })).toMatchObject({ ok: true, text: "function: get" });
  });

  test("a scalar as tostring writes it", (context) => {
    const story = memoryStory(TEXTS, context);
    for (const [value, text] of [
      [null, "nil"],
      [true, "true"],
      [0.25, "0.25"],
      ["Ada", "Ada"],
    ] as const) {
      expect(story.perform({ op: "textTracked", value: { kind: "value", value } })).toMatchObject({ ok: true, text, ambientReads: 0 });
    }
  });
});
