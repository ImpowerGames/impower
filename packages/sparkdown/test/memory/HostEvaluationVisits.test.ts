import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

const METAMETHODS = [
  "function m_add(x, y)",
  "  return 1",
  "end",
  "function m_concat(x, y)",
  "  return 'joined'",
  "end",
  "function m_eq(x, y)",
  "  return true",
  "end",
  "function m_lt(x, y)",
  "  return true",
  "end",
  "function m_le(x, y)",
  "  return true",
  "end",
  "function m_unm(x)",
  "  return 2",
  "end",
  "function m_len(x)",
  "  return 3",
  "end",
  "function m_index(t, k)",
  "  return 4",
  "end",
  "function m_newindex(t, k, v)",
  "end",
  "function m_call(self, n)",
  "  return n",
  "end",
  "function m_tostring(t)",
  "  return 'named'",
  "end",
  "function m_less(x, y)",
  "  return false",
  "end",
  "function m_iter(t)",
  "  return next, { 5 }",
  "end",
  "function m_nested(x)",
  "  return a + 1",
  "end",
  "function m_shown(x)",
  "  return 'shown ' .. (a + 1)",
  "end",
  "function m_broken(x)",
  "  error('no')",
  "end",
  "function by_less(x, y)",
  "  return x < y",
  "end",
  "",
  "store meta = {",
  "  __add = m_add,",
  "  __concat = m_concat,",
  "  __eq = m_eq,",
  "  __lt = m_lt,",
  "  __le = m_le,",
  "  __unm = m_unm,",
  "  __len = m_len,",
  "  __index = m_index,",
  "  __newindex = m_newindex,",
  "  __call = m_call,",
  "  __tostring = m_tostring,",
  "}",
  "store a = setmetatable({}, meta)",
  "store b = setmetatable({}, meta)",
  "store low = setmetatable({}, { __lt = m_less })",
  "store high = setmetatable({}, { __lt = m_less })",
  "store walked = setmetatable({}, { __iter = m_iter })",
  "store nested = setmetatable({}, { __unm = m_nested })",
  "store shown = setmetatable({}, { __tostring = m_shown })",
  "store broken = setmetatable({}, { __unm = m_broken })",
  "store shout = setmetatable({}, { __call = m_call })",
  "store called = setmetatable({}, { __tostring = shout })",
  "store plain = { name = 'Ada' }",
];

interface Evaluated {
  readonly title: string;
  readonly body: readonly string[];
  readonly expression?: string;
  readonly value: number | string | boolean;
  readonly counted: readonly string[];
}

const expressed = (title: string, expression: string, value: number | string | boolean, counted: readonly string[]): Evaluated => ({
  title,
  body: [`  return ${expression}`],
  expression,
  value,
  counted,
});

const EVALUATED: readonly Evaluated[] = [
  expressed("__add in a + 1", "a + 1", 1, ["m_add"]),
  expressed("__concat in a .. 'x'", "a .. 'x'", "joined", ["m_concat"]),
  expressed("__eq in a == b", "a == b", true, ["m_eq"]),
  expressed("__eq in a ~= b", "a ~= b", false, ["m_eq"]),
  expressed("__eq in table.find", "table.find({ b }, a)", 1, ["m_eq"]),
  expressed("__lt in a < b", "a < b", true, ["m_lt"]),
  expressed("__lt in a > b", "a > b", true, ["m_lt"]),
  expressed("__lt standing in for __le", "low <= high", true, ["m_less"]),
  expressed("__le in a <= b", "a <= b", true, ["m_le"]),
  expressed("__unm in -a", "-a", 2, ["m_unm"]),
  expressed("__len in #a", "#a", 3, ["m_len"]),
  expressed("__index in a.missing", "a.missing", 4, ["m_index"]),
  expressed("__call in a(6)", "a(6)", 6, ["m_call"]),
  expressed("__call through pcall", "select(2, pcall(a, 8))", 8, ["m_call"]),
  expressed("__tostring through tostring", "tostring(a)", "named", ["m_tostring"]),
  expressed("a metamethod that triggers another", "-nested", 1, ["m_nested", "m_add"]),
  { title: "__newindex in an assignment", body: ["  a.field = 1", "  return 7"], value: 7, counted: ["m_newindex"] },
  {
    title: "__iter in a for loop",
    body: ["  local sum = 0", "  for _, v in walked do", "    sum += v", "  end", "  return sum"],
    value: 5,
    counted: ["m_iter"],
  },
  { title: "__lt in table.sort", body: ["  local list = { low, high }", "  table.sort(list)", "  return #list"], value: 2, counted: ["m_less"] },
  {
    title: "a comparator in table.sort",
    body: ["  local list = { 2, 1 }", "  table.sort(list, by_less)", "  return list[1]"],
    value: 1,
    counted: ["by_less"],
  },
];

const storyOf = (scene: readonly string[], body: readonly string[]): string =>
  lines(...METAMETHODS, "", "scene start", ...scene.map((line) => `  ${line}`), "  Done.", "end", "", "function f()", ...body, "end");

const visitsTaken = (story: CorpusStory): readonly string[] => story.perform({ op: "takeWriteSummary" }).visits;

const countOf = (visits: readonly string[], name: string): number => visits.filter((key) => key === `visits:${name}`).length;

const expectCounted = (visits: readonly string[], counted: readonly string[]): void => {
  for (const name of new Set(counted)) {
    expect(countOf(visits, name), name).toBe(counted.filter((other) => other === name).length);
  }
};

describe("a host evaluation counts no visit, and story code counts the same metamethod's", () => {
  test.for(EVALUATED)("$title", ({ body, expression, value, counted }, context) => {
    const scene = expression === undefined ? ["Got {f()}."] : ["Got {f()}.", `Saw {${expression}}.`];
    const story = memoryStory(storyOf(scene, body), context);
    story.perform({ op: "trackWrites", tracking: "on" });
    visitsTaken(story);

    const tracked = story.perform({ op: "callTracked", name: "f", args: [], as: "tracked" });
    expect(tracked).toMatchObject({ ok: true, values: [{ kind: "value", value }] });
    expect(visitsTaken(story)).toEqual([]);

    const called = story.perform({ op: "call", name: "f", args: [] });
    expect(called).toMatchObject({ ok: true, values: [value] });
    expect(visitsTaken(story)).toEqual([]);

    expect(runText(story)).toBe(`Got ${String(value)}.`);
    const ranF = visitsTaken(story);
    expect(countOf(ranF, "f")).toBe(1);
    expectCounted(ranF, counted);

    if (expression !== undefined) {
      expect(runText(story)).toBe(`Saw ${String(value)}.`);
      const ranLine = visitsTaken(story);
      expect(countOf(ranLine, "f")).toBe(0);
      expectCounted(ranLine, counted);
    }
  });
});

describe("textTracked runs __tostring uncounted, and story code counts it", () => {
  const textStory = (context: Parameters<typeof memoryStory>[1]) =>
    memoryStory(
      lines(
        ...METAMETHODS,
        "",
        "scene start",
        "  Got {a}.",
        "  Saw {shown}.",
        "  Heard {called}.",
        "  Done.",
        "end",
        "",
        "function get(which)",
        "  if which == 'named' then return a end",
        "  if which == 'shown' then return shown end",
        "  if which == 'called' then return called end",
        "  if which == 'plain' then return plain end",
        "  if which == 'broken' then return -broken end",
        "  return get",
        "end",
      ),
      context,
    );
  const refOf = (story: CorpusStory, which: string) => {
    const got = story.perform({ op: "callTracked", name: "get", args: [{ kind: "value", value: which }], as: which });
    if (got.op !== "callTracked" || !got.ok) throw new Error(`get ${which} failed`);
    return got.values[0]!;
  };
  const textOf = (story: CorpusStory, value: ReturnType<typeof refOf>) => {
    const written = story.perform({ op: "textTracked", value });
    if (!written.ok) throw new Error(`textTracked failed with ${written.failure.kind}`);
    return written;
  };

  test("a __tostring that counts, one that triggers another and a callable one", (context) => {
    const story = textStory(context);
    const named = refOf(story, "named");
    const shown = refOf(story, "shown");
    const called = refOf(story, "called");
    story.perform({ op: "trackWrites", tracking: "on" });
    visitsTaken(story);
    expect(textOf(story, named)).toMatchObject({ text: "named", ambientReads: 0 });
    expect(visitsTaken(story)).toEqual([]);
    expect(textOf(story, shown)).toMatchObject({ text: "shown 1", ambientReads: 0 });
    expect(visitsTaken(story)).toEqual([]);
    expect(textOf(story, called)).toMatchObject({ text: "named", ambientReads: 0 });
    expect(visitsTaken(story)).toEqual([]);

    expect(runText(story)).toBe("Got named.");
    expectCounted(visitsTaken(story), ["m_tostring"]);
    expect(runText(story)).toBe("Saw shown 1.");
    expectCounted(visitsTaken(story), ["m_shown", "m_add"]);
    expect(runText(story)).toBe("Heard named.");
    expectCounted(visitsTaken(story), ["m_call"]);
  });

  test("after a tracked call that returned", (context) => {
    const story = textStory(context);
    const named = refOf(story, "named");
    story.perform({ op: "trackWrites", tracking: "on" });
    visitsTaken(story);
    expect(textOf(story, named)).toMatchObject({ text: "named" });
    expect(visitsTaken(story)).toEqual([]);
    expect(runText(story)).toBe("Got named.");
    expectCounted(visitsTaken(story), ["m_tostring"]);
  });

  test("after a tracked call that raised", (context) => {
    const story = textStory(context);
    const named = refOf(story, "named");
    expect(story.perform({ op: "callTracked", name: "get", args: [{ kind: "value", value: "broken" }], as: "broken" })).toMatchObject({ ok: false, failure: { kind: "raised" } });
    story.perform({ op: "trackWrites", tracking: "on" });
    visitsTaken(story);
    expect(textOf(story, named)).toMatchObject({ text: "named" });
    expect(visitsTaken(story)).toEqual([]);
    expect(story.perform({ op: "start", target: { kind: "beginning" } })).toMatchObject({ ok: true });
    visitsTaken(story);
    expect(runText(story)).toBe("Got named.");
    expectCounted(visitsTaken(story), ["m_tostring"]);
  });

  test("a plain table writes its identity uncounted, and a function and a scalar write as tostring does", (context) => {
    const story = textStory(context);
    const plain = refOf(story, "plain");
    const get = refOf(story, "get");
    story.perform({ op: "trackWrites", tracking: "on" });
    visitsTaken(story);
    expect(textOf(story, plain)).toMatchObject({ text: "table: 0x00000001", ambientReads: 0 });
    expect(textOf(story, get)).toMatchObject({ text: "function: get", ambientReads: 0 });
    expect(textOf(story, { kind: "value", value: 0.25 })).toMatchObject({ text: "0.25", ambientReads: 0 });
    expect(textOf(story, { kind: "value", value: null })).toMatchObject({ text: "nil", ambientReads: 0 });
    expect(visitsTaken(story)).toEqual([]);
  });
});
