import { describe, expect, test } from "vitest";
import { script, vmOf } from "./storyVmHarness";
import { plainText } from "../../src/display/storyParts";

const STORY = script(
  'store suffix = "!"',
  'store plain = { name = "Ada" }',
  'store named = setmetatable({ name = "Ada" }, { __tostring = function(t) return t.name .. suffix end })',
  "store bad = setmetatable({}, { __tostring = function() return {} end })",
  "store worse = setmetatable({}, { __tostring = function() return suffix and {} end })",
  "scene start",
  "  Done.",
  "end",
  "",
  "function get(name)",
  "  if name == 'plain' then return plain end",
  "  if name == 'named' then return named end",
  "  if name == 'bad' then return bad end",
  "  if name == 'worse' then return worse end",
  "  return get",
  "end",
);

const refOf = (vm: ReturnType<typeof vmOf>["vm"], name: string) => {
  const called = vm.callTracked("get", [{ kind: "value", value: name }]);
  if (!called.ok) throw new Error(`get ${name} failed`);
  return called.values[0]!;
};

describe("textTracked writes a value as an interpolation writes it (I-3417)", () => {
  test("writes nil, a boolean, a number and a string as tostring does", () => {
    const { vm } = vmOf(STORY);
    const text = (value: null | boolean | number | string) => {
      const written = vm.textTracked({ kind: "value", value });
      return written.ok ? written.text : written.failure.kind;
    };
    expect([text(null), text(true), text(5), text(0.25), text(1e300), text("s")]).toEqual([
      "nil",
      "true",
      "5",
      "0.25",
      "1e+300",
      "s",
    ]);
  });

  test("writes a table with __tostring as the metamethod returns it, and tracks what it read", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");
    const named = refOf(vm, "named");
    if (named.kind !== "table") throw new Error("named is not a table");
    const written = vm.textTracked(named);
    expect(written).toMatchObject({ ok: true, text: "Ada!" });
    if (!written.ok) throw new Error("textTracked failed");
    expect(written.reads.globals).toContain("suffix");
    expect(written.reads.tables).toContain(named.table);
  });

  test("running __tostring counts no visit, as a binding's function counts none", () => {
    const { vm } = vmOf(STORY);
    const named = refOf(vm, "named");
    vm.trackWrites("on");
    expect(vm.textTracked(named)).toMatchObject({ ok: true, text: "Ada!" });
    expect(vm.takeWriteSummary().visits).toEqual([]);
  });

  test("writes a plain table as its identity and a function by its name", () => {
    const { vm } = vmOf(STORY);
    const plain = vm.textTracked(refOf(vm, "plain"));
    expect(plain).toMatchObject({ ok: true, ambientReads: 0 });
    expect(plain.ok && plain.text).toMatch(/^table: 0x[0-9a-f]{8}$/);
    expect(vm.textTracked(refOf(vm, "get"))).toMatchObject({ ok: true, text: "function: get" });
  });

  test("raises when __tostring returns no string", () => {
    const { vm } = vmOf(STORY);
    const written = vm.textTracked(refOf(vm, "bad"));
    expect(written.ok).toBe(false);
    if (written.ok) throw new Error("textTracked passed");
    expect(written.failure.kind).toBe("raised");
    expect(
      written.failure.kind === "raised" && written.failure.diagnostics.map((d) => d.message).join("\n"),
    ).toContain("'__tostring' must return a string");
  });

  test("a raise keeps what __tostring read before it raised", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");
    const written = vm.textTracked(refOf(vm, "worse"));
    expect(written.ok).toBe(false);
    if (written.ok || written.failure.kind !== "raised") throw new Error("textTracked did not raise");
    expect(written.failure.reads.globals).toContain("suffix");
  });

  test("declines a table once a run has left the scene, and still writes a scalar", () => {
    const { vm } = vmOf(STORY);
    const plain = refOf(vm, "plain");
    expect(vm.run({ within: "elsewhere" }).stop.kind).toBe("left");
    expect(vm.textTracked(plain)).toEqual({ ok: false, failure: { kind: "paused" } });
    expect(vm.textTracked({ kind: "value", value: 1 / 0 })).toMatchObject({ ok: true, text: "inf" });
  });

  test("refuses a stale table id", () => {
    const { vm } = vmOf(STORY);
    expect(vm.textTracked({ kind: "table", table: 987654 })).toEqual({
      ok: false,
      failure: { kind: "staleArgument", index: 0 },
    });
  });
});

describe("the story's own interpolation still counts what it runs (I-3417)", () => {
  test("interpolating a table counts the metamethod's visit and the identity's ambient read", () => {
    const { vm } = vmOf(
      script(
        'store plain = { name = "Ada" }',
        "store named = setmetatable({}, { __tostring = function() return \"Ada\" end })",
        "scene start",
        "  Hi {named} {plain}.",
        "end",
      ),
    );
    vm.trackWrites("on");
    vm.takeWriteSummary();
    const first = vm.run();
    if (first.stop.kind !== "beat") throw new Error(`the story stopped with ${first.stop.kind}`);
    expect(plainText(first.stop.beat.parts).trim()).toMatch(/^Hi Ada table: 0x[0-9a-f]{8}\.$/);
    expect(first.ambientReads).toBe(1);
    expect(vm.takeWriteSummary().visits).toHaveLength(2);
  });

  test("calling tostring on a table counts the metamethod's visit and the identity's ambient read", () => {
    const { vm } = vmOf(
      script(
        'store plain = { name = "Ada" }',
        "store named = setmetatable({}, { __tostring = function() return \"Ada\" end })",
        "scene start",
        "  Hi {tostring(named) .. ' ' .. tostring(plain)}.",
        "end",
      ),
    );
    vm.trackWrites("on");
    vm.takeWriteSummary();
    const first = vm.run();
    if (first.stop.kind !== "beat") throw new Error(`the story stopped with ${first.stop.kind}`);
    expect(plainText(first.stop.beat.parts).trim()).toMatch(/^Hi Ada table: 0x[0-9a-f]{8}\.$/);
    expect(first.ambientReads).toBe(1);
    expect(vm.takeWriteSummary().visits).toHaveLength(2);
  });
});

describe("textTracked runs a callable __tostring uncounted too (I-3417)", () => {
  test("a __tostring that is a table with __call counts no visit", () => {
    const { vm } = vmOf(
      script(
        'store shout = setmetatable({}, { __call = function(self, t) return "Ada!" end })',
        "store named = setmetatable({}, { __tostring = shout })",
        "scene start",
        "  Done.",
        "end",
        "",
        "function get()",
        "  return named",
        "end",
      ),
    );
    const called = vm.callTracked("get", []);
    if (!called.ok) throw new Error("get failed");
    vm.trackWrites("on");
    vm.takeWriteSummary();
    expect(vm.textTracked(called.values[0]!)).toMatchObject({ ok: true, text: "Ada!", ambientReads: 0 });
    expect(vm.takeWriteSummary().visits).toEqual([]);
  });
});
