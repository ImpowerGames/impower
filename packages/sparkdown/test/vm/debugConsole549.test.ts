import { describe, expect, test } from "vitest";
import { fixedHost } from "../engineUnderTest";
import { compileScript } from "../program/programHarness";
import { script, vmOf } from "./storyVmHarness";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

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
  "function shadowedColon()",
  "  local debug = { console = { open = function(self) return self.name end, name = 'mine' } }",
  "  return debug.console:open()",
  "end",
  "",
  "function shadowedString()",
  "  local string = 'abc'",
  "  return string:upper()",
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

  test("a colon call on a local named after a library calls the local's own member", () => {
    const { result, toggles } = called("shadowedColon");
    expect(result).toMatchObject({ ok: true, values: ["mine"] });
    expect(toggles).toEqual([]);
    expect(called("shadowedString").result).toMatchObject({ ok: true, values: ["ABC"] });
  });

  test("a name it does not have is reported by its whole path, and calls nil", () => {
    const unresolved = Object.values(compileScript(CALLS).program.diagnostics ?? {})
      .flat()
      .map(({ code, data, message }) => (reportText({ code, message, data })))
      .filter((message) => isUnresolved(message));
    expect(unresolved).toEqual([coded("unresolved-path", { path: "debug.console.opne" })]);
    const { result, toggles } = called("misspelled");
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain("attempt to call a nil value");
    expect(toggles).toEqual([]);
  });
});
