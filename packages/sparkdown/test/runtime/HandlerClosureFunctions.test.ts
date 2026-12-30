import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { coded } from "../reportText";

describe("a function in a handler of a layout in a function", () => {
  test.for([
    ["a function value", "local h = function() a = 2 end h()"],
    ["a local function", "local function h() a = 2 end h()"],
    ["a const function", "const function h() a = 2 end h()"],
  ])("%s fails nothing but the layout's own placement", ([_label, handler], context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  Go {f()}.
end

function f()
  local a = 1
  layout form {
    button "Go" @click={ ${handler} }
  }
  return a
end
`, context);
    const text = ctx.story.Continue();
    expect([...ctx.errorMessages]).toEqual([
      coded("declaration-inside-body", { body: "function", declaration: "layout" }),
    ]);
    expect(text).toBe("Go 1.\n");
  });
});
