import { describe, expect, test } from "vitest";
import { fixedHost } from "../engineUnderTest";
import { compileScript } from "../program/programHarness";
import { script, vmOf } from "./storyVmHarness";

const CALLS = script(
  "scene start",
  "  Hello.",
  "end",
  "",
  "function toggle()",
  "  debug.console.open()",
  "  debug.console.close()",
  "end",
  "",
  "function held()",
  "  local open = debug.console.open",
  "  open()",
  "end",
  "",
  "function shadowed()",
  "  local seen = nil",
  "  local debug = { console = { open = function() seen = 1 end } }",
  "  debug.console.open()",
  "  return seen",
  "end",
  "",
  "function misspelled()",
  "  debug.console.opne()",
  "end",
);

const called = (name: string) => {
  const toggles: boolean[] = [];
  const { vm } = vmOf(CALLS, {}, fixedHost({ toggleConsole: (open) => toggles.push(open) }));
  return { result: vm.call(name, []), toggles };
};

describe("debug.console", () => {
  test("open and close tell the host", () => {
    const { result, toggles } = called("toggle");
    expect(result).toMatchObject({ ok: true });
    expect(toggles).toEqual([true, false]);
  });

  test("open is a value a local can hold and call", () => {
    const { result, toggles } = called("held");
    expect(result).toMatchObject({ ok: true });
    expect(toggles).toEqual([true]);
  });

  test("a local named debug hides it", () => {
    const { result, toggles } = called("shadowed");
    expect(result).toMatchObject({ ok: true, values: [1] });
    expect(toggles).toEqual([]);
  });

  test("a name it does not have is reported by its whole path, and calls nil", () => {
    const messages = Object.values(compileScript(CALLS).program.diagnostics ?? {})
      .flat()
      .map((diagnostic) => String((diagnostic as { message: unknown }).message));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("debug.console.opne");
    const { result, toggles } = called("misspelled");
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain("attempt to call a nil value");
    expect(toggles).toEqual([]);
  });
});
