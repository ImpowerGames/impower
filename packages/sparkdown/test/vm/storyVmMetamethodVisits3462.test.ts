import { describe, expect, test } from "vitest";
import { script, vmOf } from "./storyVmHarness";
import { plainText } from "../../src/display/storyParts";

const DECLARATIONS = [
  "store meta = {",
  "  __add = function(x, y) return 1 end,",
  "  __concat = function(x, y) return 'joined' end,",
  "  __eq = function(x, y) return true end,",
  "  __lt = function(x, y) return true end,",
  "  __le = function(x, y) return true end,",
  "  __unm = function(x) return 2 end,",
  "  __len = function(x) return 3 end,",
  "  __index = function(t, k) return 4 end,",
  "  __newindex = function(t, k, v) end,",
  "  __call = function(self, n) return n end,",
  "  __tostring = function(t) return 'named' end,",
  "}",
  "store a = setmetatable({}, meta)",
  "store b = setmetatable({}, meta)",
  "store only_less = { __lt = function(x, y) return false end }",
  "store low = setmetatable({}, only_less)",
  "store high = setmetatable({}, only_less)",
  "store walked = setmetatable({}, { __iter = function(t) return next, { 5 } end })",
  "store nested = setmetatable({}, { __unm = function(x) return a + 1 end })",
  "store shown = setmetatable({}, { __tostring = function(x) return 'shown ' .. (a + 1) end })",
  "store broken = setmetatable({}, { __unm = function(x) error('no') end })",
];

const EXPRESSIONS: readonly [name: string, expression: string, value: unknown][] = [
  ["__add", "a + 1", 1],
  ["__concat", "a .. 'x'", "joined"],
  ["__eq", "a == b", true],
  ["__eq under ~=", "a ~= b", false],
  ["__lt", "a < b", true],
  ["__lt under >", "a > b", true],
  ["__le", "a <= b", true],
  ["__lt standing in for __le", "low <= high", true],
  ["__unm", "-a", 2],
  ["__len", "#a", 3],
  ["__index", "a.missing", 4],
  ["__call", "a(6)", 6],
  ["__tostring", "tostring(a)", "named"],
  ["a metamethod that triggers another", "-nested", 1],
  ["__eq in table.find", "table.find({ b }, a)", 1],
];

const storyOf = (body: readonly string[], line = "Done.") =>
  script(...DECLARATIONS, "scene start", `  ${line}`, "  Last.", "end", "", "function f()", ...body, "end");

const visitsOfCall = (body: readonly string[]) => {
  const { vm } = vmOf(storyOf(body));
  vm.trackWrites("on");
  const called = vm.callTracked("f", []);
  return { called, visits: vm.takeWriteSummary().visits };
};

describe("a metamethod a layout binding triggers counts no visit (I-3462)", () => {
  test.each(EXPRESSIONS)("%s", (_name, expression, value) => {
    const { called, visits } = visitsOfCall([`  return ${expression}`]);
    expect(called).toMatchObject({ ok: true, values: [{ kind: "value", value }] });
    expect(visits).toEqual([]);
  });

  test("__newindex", () => {
    const { called, visits } = visitsOfCall(["  a.field = 1", "  return 7"]);
    expect(called).toMatchObject({ ok: true, values: [{ kind: "value", value: 7 }] });
    expect(visits).toEqual([]);
  });

  test("__iter", () => {
    const { called, visits } = visitsOfCall([
      "  local sum = 0",
      "  for _, v in walked do",
      "    sum += v",
      "  end",
      "  return sum",
    ]);
    expect(called).toMatchObject({ ok: true, values: [{ kind: "value", value: 5 }] });
    expect(visits).toEqual([]);
  });

  test("__lt in table.sort, and __call through pcall", () => {
    const { called, visits } = visitsOfCall([
      "  table.sort({ low, high })",
      "  local ok, n = pcall(a, 8)",
      "  return n",
    ]);
    expect(called).toMatchObject({ ok: true, values: [{ kind: "value", value: 8 }] });
    expect(visits).toEqual([]);
  });

  test("a metamethod triggered by the __tostring that textTracked runs", () => {
    const { vm } = vmOf(storyOf(["  return shown"]));
    const called = vm.callTracked("f", []);
    if (!called.ok) throw new Error("f failed");
    vm.trackWrites("on");
    expect(vm.textTracked(called.values[0]!)).toMatchObject({ ok: true, text: "shown 1" });
    expect(vm.takeWriteSummary().visits).toEqual([]);
  });
});

describe("a metamethod the story's own code triggers counts its visit (I-3462)", () => {
  const visitsOfLine = (line: string, body: readonly string[], before?: (vm: ReturnType<typeof vmOf>["vm"]) => void) => {
    const { vm } = vmOf(storyOf(body, line));
    before?.(vm);
    vm.trackWrites("on");
    const ran = vm.run();
    if (ran.stop.kind !== "beat") throw new Error(`the story stopped with ${ran.stop.kind}`);
    const visits = vm.takeWriteSummary().visits;
    vm.run();
    return { text: plainText(ran.stop.beat.parts).trim(), visits: visits.length, plain: vm.takeWriteSummary().visits.length };
  };

  test.each(EXPRESSIONS.filter(([, expression]) => expression !== "tostring(a)"))("%s in a story line", (_name, expression) => {
    const metamethods = expression === "-nested" ? 2 : 1;
    expect(visitsOfLine(`Got {${expression}}.`, ["  return 0"]).visits).toBe(
      visitsOfLine("Got nothing.", ["  return 0"]).visits + metamethods,
    );
  });

  test("in a function a scene calls", () => {
    const counted = visitsOfLine("Got {f()}.", ["  return a + 1"]);
    expect(counted.text).toBe("Got 1.");
    expect(counted.visits).toBe(visitsOfLine("Got {f()}.", ["  return 1"]).visits + 1);
  });

  test("after a tracked call that returned and one that raised", () => {
    const fresh = visitsOfLine("Got {a + 1}.", ["  return -a"]);
    const returned = visitsOfLine("Got {a + 1}.", ["  return -a"], (vm) => {
      expect(vm.callTracked("f", []).ok).toBe(true);
    });
    expect(returned).toEqual(fresh);
    const visitsAfterRaise = (line: string) => {
      const { vm } = vmOf(storyOf(["  return -broken"], line));
      expect(vm.callTracked("f", []).ok).toBe(false);
      vm.start({ kind: "beginning" });
      vm.trackWrites("on");
      expect(vm.run().stop).toMatchObject({ kind: "beat" });
      return vm.takeWriteSummary().visits.length;
    };
    expect(visitsAfterRaise("Got {a + 1}.")).toBe(visitsAfterRaise("Got nothing.") + 1);
  });
});
