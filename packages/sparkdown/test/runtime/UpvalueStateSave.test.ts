import { describe, expect, test } from "vitest";
import { testStory } from "../engineUnderTest";
import { makeRuntimeStoryFromSource as makeRecordedStory, type RecordingContext } from "./runtimeRecordingHarness";
import { makeRuntimeStoryFromSource } from "./runtimeTestHarness";

function straight(source: string): { output: string; errors: string[] } {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source);
  const errors = [...errorMessages];
  story.onError = (m: string) => errors.push(m);
  const output = story.ContinueMaximally();
  return { output, errors };
}

function straightRecorded(context: RecordingContext, source: string): { output: string; errors: string[] } {
  const { story, errorMessages } = makeRecordedStory(source, context);
  const errors = [...errorMessages];
  story.onError = (m: string) => errors.push(m);
  const output = story.ContinueMaximally();
  return { output, errors };
}

function restored(source: string): {
  output: string;
  errors: string[];
  savedJson: string;
} {
  const { story, errorMessages, root } =
    makeRuntimeStoryFromSource(source);
  const errors = errorMessages.map((m) => `[compile] ${m}`);
  story.onError = (m: string) => errors.push(`[before save] ${m}`);
  const first = story.Continue();
  const savedJson = story.state.ToJson();

  const again = testStory(root);
  again.onError = (m: string) => errors.push(`[after load] ${m}`);
  again.state.LoadJson(savedJson);
  let rest = "";
  try {
    rest = again.ContinueMaximally();
  } catch (e) {
    errors.push(`[after load] ${String(e)}`);
  }
  return { output: (first ?? "") + rest, errors, savedJson };
}

function restoredRecorded(context: RecordingContext, source: string): { output: string; errors: string[] } {
  const { story, errorMessages } = makeRecordedStory(source, context);
  const errors = errorMessages.map((m) => `[compile] ${m}`);
  story.onError = (m: string) => errors.push(`[before save] ${m}`);
  const first = story.Continue();
  const savedJson = story.state.ToJson();

  const again = makeRecordedStory(source, context).story;
  again.onError = (m: string) => errors.push(`[after load] ${m}`);
  again.state.LoadJson(savedJson);
  const rest = again.ContinueMaximally();
  return { output: first + rest, errors };
}

function cellsIn(
  savedJson: string,
): Map<number, { closed: boolean; occurrences: number; listed: boolean }> {
  const cells = new Map<
    number,
    { closed: boolean; occurrences: number; listed: boolean }
  >();
  const visit = (node: unknown, listed: boolean): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, listed);
      return;
    }
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    if (obj["^var"] !== undefined && typeof obj["cell"] === "number") {
      const cell = cells.get(obj["cell"]) ?? {
        closed: false,
        occurrences: 0,
        listed: false,
      };
      cell.closed ||= obj["closed"] === 1;
      cell.occurrences++;
      cell.listed ||= listed;
      cells.set(obj["cell"], cell);
    }
    for (const [key, value] of Object.entries(obj)) {
      visit(value, key === "upvalues");
    }
  };
  visit(JSON.parse(savedJson), false);
  return cells;
}

function expectSameAcrossSave(source: string, expected: string): string {
  const run = straight(source);
  expect(run.errors).toEqual([]);
  expect(run.output).toBe(expected);
  const resumed = restored(source);
  expect(resumed.errors).toEqual([]);
  expect(resumed.output).toBe(expected);
  return resumed.savedJson;
}

const REFUSED_VALUE = "Initial value must be a number, string, boolean, or reference";

function expectSameAcrossRecordedSave(
  context: RecordingContext,
  source: string,
  expected: string,
  refusals: readonly string[] = [],
): void {
  const run = straightRecorded(context, source);
  expect(run.errors).toEqual(refusals);
  expect(run.output).toBe(expected);
  const resumed = restoredRecorded(context, source);
  expect(resumed.errors).toEqual(refusals.map((message) => `[compile] ${message}`));
  expect(resumed.output).toBe(expected);
}

const counter = `function make()
  local n = 10
  return function()
    n = n + 1
    return n
  end
end

scene start
  & local inc = make()
  & local a = inc()
  First {a}.
  & local b = inc()
  Second {b}.
  fin
end
`;

function blockLocal(open: string, close: string): string {
  return `store out = ""
scene start
  & local x = "outer"
  & local f = nil
  ${open}
    local x = "inner"
    f = function() return x end
    Mid line.
  ${close}
  & out = f()
  Result {out}.
  fin
end
`;
}

describe("closures across a save and load", () => {
  test("a closed upvalue keeps its value and stays writable", () => {
    const saved = expectSameAcrossSave(counter, "First 11.\nSecond 12.\n");
    expect([...cellsIn(saved).values()]).toEqual([
      { closed: true, occurrences: 1, listed: false },
    ]);
  });

  test.each([
    ["do", "do", "end"],
    ["if", "if true then", "end"],
    ["while", "while true do", "break end"],
  ])(
    "an upvalue open in a %s block closes when the block ends after the load",
    (_name, open, close) => {
      const saved = expectSameAcrossSave(
        blockLocal(open, close),
        "Mid line.\nResult inner.\n",
      );
      expect([...cellsIn(saved).values()]).toEqual([
        { closed: false, occurrences: 2, listed: true },
      ]);
    },
  );

  test("two closures sharing an open upvalue still share it after the load", () => {
    const source = `store out = ""
scene start
  & local inc = nil
  & local get = nil
  do
    local n = 0
    inc = function() n = n + 1 end
    get = function() return n end
    Mid line.
  end
  & inc()
  & inc()
  & out = get()
  Result {out}.
  fin
end
`;
    const saved = expectSameAcrossSave(source, "Mid line.\nResult 2.\n");
    expect([...cellsIn(saved).values()]).toEqual([
      { closed: false, occurrences: 3, listed: true },
    ]);
  });

  test("two closures sharing a closed upvalue still share it after the load", () => {
    const source = `store out = ""
function make()
  local n = 0
  return function() n = n + 1 end, function() return n end
end

scene start
  & local inc, get = make()
  & inc()
  First line.
  & inc()
  & out = get()
  Result {out}.
  fin
end
`;
    const saved = expectSameAcrossSave(source, "First line.\nResult 2.\n");
    expect([...cellsIn(saved).values()]).toEqual([
      { closed: true, occurrences: 2, listed: false },
    ]);
  });

  test("a recursive local function whose closed upvalue holds itself survives the load", () => {
    const source = `function make()
  local function fact(k)
    if k <= 1 then
      return 1
    end
    return k * fact(k - 1)
  end
  return fact
end

scene start
  & local fact = make()
  First {fact(3)}.
  Second {fact(4)}.
  fin
end
`;
    const saved = expectSameAcrossSave(source, "First 6.\nSecond 24.\n");
    expect([...cellsIn(saved).values()]).toEqual([
      { closed: true, occurrences: 1, listed: false },
    ]);
    expect(saved).toContain(`"objref"`);
  });

  test("an upvalue open in the scene frame still reads the live variable after the load", () => {
    const source = `store out = ""
scene start
  & local x = 1
  & local get = function() return x end
  First line.
  & x = 5
  & out = get()
  Result {out}.
  fin
end
`;
    const saved = expectSameAcrossSave(source, "First line.\nResult 5.\n");
    expect([...cellsIn(saved).values()]).toEqual([
      { closed: false, occurrences: 2, listed: true },
    ]);
  });

  test("an upvalue open in a block stays open across a choice and closes at the block end, with and without a save at the choice", (context) => {
    const source = `store out = ""
scene start
  & local x = "outer"
  & local f = nil
  do
    local x = "inner"
    f = function() return x end
    Ready {f()}.
    choose
      * Pick
    end
    x = "changed"
  end
  & out = f()
  Result {out}.
  fin
end
`;
    const { story, errorMessages } = makeRecordedStory(source, context);
    const errors = [...errorMessages];
    story.onError = (m: string) => errors.push(`[straight] ${m}`);
    expect(story.ContinueMaximally()).toBe("Ready inner.\n");
    expect(story.currentChoices.map((c) => c.text)).toEqual(["Pick"]);
    const savedJson = story.state.ToJson();
    story.ChooseChoiceIndex(0);
    expect(story.ContinueMaximally()).toBe("Pick\nResult changed.\n");

    const again = makeRecordedStory(source, context).story;
    again.onError = (m: string) => errors.push(`[after load] ${m}`);
    again.state.LoadJson(savedJson);
    expect(again.ContinueMaximally()).toBe("");
    expect(again.currentChoices.map((c) => c.text)).toEqual(["Pick"]);
    again.ChooseChoiceIndex(0);
    expect(again.ContinueMaximally()).toBe("Pick\nResult changed.\n");
    expect(errors).toEqual([]);
  });

  test("a `<-` thread's own local does not close the cell its parent thread still binds", (context) => {
    const source = `scene start
  & local x = 1
  & local get = function() return x end
  <- side
  & x = 5
  Result {get()}.
  fin
end
scene side
  & local x = 2
  done
end
`;
    const run = straightRecorded(context, source);
    expect(run.errors).toEqual([]);
    expect(run.output).toBe("Result 5.\n");
  });

  test("a closed upvalue of a closure held by a store keeps its value", (context) => {
    const source = `function make()
  local n = 10
  return function()
    n = n + 1
    return n
  end
end
store inc = make()

scene start
  First {inc()}.
  Second {inc()}.
  fin
end
`;
    expectSameAcrossRecordedSave(context, source, "First 11.\nSecond 12.\n");
  });

  test("a store closure a saved local shares keeps one cell after the load", (context) => {
    const source = `function make()
  local n = 10
  return function()
    n = n + 1
    return n
  end
end
store inc = make()

scene start
  & local alias = inc
  First.
  A {inc()}.
  B {alias()}.
  fin
end
`;
    expectSameAcrossRecordedSave(context, source, "First.\nA 11.\nB 12.\n");
  });

  test("a define a store closure captured is the live define after the load", (context) => {
    const source = `define Hero {
  title = "wanderer"
}

function make()
  local alias = Hero
  return function() return alias end
end

store get = make()

scene start
  First.
  & local got = get()
  Result {got.title} {rawequal(got, Hero)}.
  fin
end
`;
    expectSameAcrossRecordedSave(context, source, "First.\nResult wanderer true.\n");
  });

  test("a saved closure keeps sharing its cell with a closure a define holds from init", (context) => {
    const source = `function make()
  local n = 0
  return {
    inc = function() n = n + 1 return n end,
    get = function() return n end
  }
end
define Holder {
  pair = make()
}
scene start
  & local inc = Holder.pair.inc
  First {inc()}.
  Second {inc()} {Holder.pair.get()}.
  fin
end
`;
    expectSameAcrossRecordedSave(context, source, "First 1.\nSecond 2 2.\n", [REFUSED_VALUE]);
  });

  test("a save written without upvalue cells still loads", () => {
    const source = `store out = ""
scene start
  & local x = 1
  & local get = function() return x end
  First line.
  & x = 5
  & out = get()
  Result {out}.
  fin
end
`;
    const { story, root } = makeRuntimeStoryFromSource(source);
    story.Continue();
    const saved = JSON.parse(story.state.ToJson());
    const stripCells = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(stripCells);
      if (node && typeof node === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node)) {
          if (["cell", "closed", "cv", "upvalues"].includes(k)) continue;
          out[k] = stripCells(v);
        }
        return out;
      }
      return node;
    };
    const again = testStory(root);
    const errors: string[] = [];
    again.onError = (m: string) => errors.push(m);
    again.state.LoadJson(JSON.stringify(stripCells(saved)));
    expect(again.ContinueMaximally()).toBe("Result 5.\n");
    expect(errors).toEqual([]);
  });
});
