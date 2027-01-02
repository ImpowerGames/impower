import { describe, expect, test } from "vitest";
import { dumpTree, stripAnsi } from "../compiler/grammarSnapshot";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";

const run = (context: RecordingContext, source: string) => {
  const ctx = makeRuntimeStoryFromSource(source, context);
  return { errors: ctx.errorMessages, output: runToEnd(ctx.story) };
};

describe("a repeat loop whose body ends with a local declaration", () => {
  test("a function runs the loop and returns after it", (context) => {
    const r = run(context,
      "function f()\n  local n = 0\n  repeat n = n + 1 local z = 1 until true\n  return n\nend\n\nscene start\n  Result {f()}.\nend\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Result 1.\n");
  });

  test("a body of only the declaration still runs its loop", (context) => {
    const r = run(context,
      "function g()\n  local n = 0\n  repeat local z = 1 n = n + 1 until true\n  repeat local z = 1 until true\n  return n\nend\n\nscene start\n  Result {g()}.\nend\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Result 1.\n");
  });

  test("the upstream conformance line keeps the return after it", (context) => {
    const r = run(context,
      "function h()\n  repeat local a = 5 until a - 4 < 0 or a - 4 >= 0\n  return 7\nend\n\nscene start\n  Value {h()}.\nend\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Value 7.\n");
  });

  test("the loop repeats until the condition reads the declared local", (context) => {
    const r = run(context,
      "function k()\n  local n = 0\n  repeat n = n + 1 local done = n >= 3 until done\n  return n\nend\n\nscene start\n  Result {k()}.\nend\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Result 3.\n");
  });

  test("a loop nested in a block inside another loop runs without an error", (context) => {
    const r = run(context,
      "function f()\n  local n = 0\n  repeat\n    do repeat n = n + 1 local z = 1 until true end\n  until true\n  return n\nend\n\nscene start\n  Result {f()}.\nend\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Result 1.\n");
  });

  test("a scene shows the line after the loop", (context) => {
    const r = run(context,
      "store n = 0\nscene start\n  repeat\n    n = n + 1 local z = 1\n  until true\n  Count {n}.\nend\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Count 1.\n");
  });

  test("the until clause is the top-level loop's own, and its condition the loop's sibling", () => {
    const tree = stripAnsi(
      dumpTree("store n = 0\nrepeat\n  n = n + 1 local z = 1\nuntil true\nCount {n}.\n"),
    );
    expect(tree).not.toContain("ERROR_INCOMPLETE");
    expect(tree).toMatch(/^ [├└]─ LuauSparkdownRepeatLoop \[12\.\.48\]$/m);
    expect(tree).toMatch(/─ LuauSparkdownRepeatLoop_end_c\d+ \[43\.\.48\]\n.*─ LuauUntilKeyword \[43\.\.48\]: "until"$/m);
    expect(tree).toMatch(/^ [├└]─ LuauSparkdownExplicitUntilCondition \[48\.\.53\]$/m);
  });
});

describe("a repeat loop whose until follows a statement on its line", () => {
  test("inside a block left without its end, reports Luau's error at the until", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "function f()\n  repeat\n    if true then\n      local z = 1 until true\n    end\nend\n\nscene start\nend\n", context,
    );
    expect([...ctx.errorMessages].sort()).toEqual([
      "Expected 'end' (to close 'then' at line 3), got 'until'",
      "Expected <eof>, got 'end'",
    ]);
  });

  test("in a scene, runs the loop", (context) => {
    const r = run(context, "store n = 0\nscene start\n  repeat\n    & n = n + 1\n  until n >= 3\n  Count {n}.\nend\n");
    expect(r.errors).toEqual([]);
    expect(r.output).toBe("Count 3.\n");
  });
});
