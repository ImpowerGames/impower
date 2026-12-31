import { describe, expect, test } from "vitest";
import { runConformanceSource } from "./conformanceTestHarness";
import { isCoded } from "../reportText";

describe("self capture in nested anonymous functions", () => {
  test("colon-method body: nested IIFE captures self", (context) => {
    const r = runConformanceSource(`local t = {f=5}
function t:get() return (function() return self.f end)() end
local r = t:get()
assert(r == 5, "got " .. tostring(r))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("dot-method body with self user-param: nested IIFE captures self", (context) => {
    const r = runConformanceSource(`local t = {f=5}
function t.get(self) return (function() return self.f end)() end
local r = t.get(t)
assert(r == 5, "got " .. tostring(r))`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("basic.luau line-3548 exact shape", (context) => {
    const r = runConformanceSource(
      `assert((function() local t = {f=5} function t:get() return (function() return self.f end)() end return t:get() end)() == 5)`, context,
    );
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("regression: direct self.field read in colon body still works", (context) => {
    const r = runConformanceSource(`local t = {f=5}
function t:get() return self.f end
assert(t:get() == 5)`, context);
    expect(r.errorMessages).toEqual([]);
    expect(r.returnedOK).toBe(true);
  });

  test("dot vs colon dispatch — dotted-name fn def: dot does NOT prepend self", (context) => {
    const r = runConformanceSource(`local t = {f=5}
function t.get(self) return self.f end
assert(t.get(t) == 5)`, context);
    const allDiagnostics = [...r.errorMessages, ...r.warningMessages];
    expect(
      allDiagnostics.filter((d) => isCoded(d, "repeated-parameter")),
    ).toEqual([]);
  });
});
