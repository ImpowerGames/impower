import { beforeAll, describe, expect, test } from "vitest";
import { recordedScript, storyBeats } from "../program/programHarness";
import { memoryStory, runText } from "../memory/memoryRecordingHarness";
import { MAIN_FILE } from "../corpus/caseFormat";
import { runConformanceSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

const NAME = `function() return debug.info(1, "n") end`;

const FORMS: [title: string, name: string, snippet: string][] = [
  ["a field of a table names its function", "foo", `local t = { foo = ${NAME} }\nprint(t.foo())`],
  ["a field of a nested table names its function", "deep", `local t = { a = { deep = ${NAME} } }\nprint(t.a.deep())`],
  [
    "a function in a function that is a field has its own field's name",
    "inner",
    `local t = { outer = function() return { inner = ${NAME} } end }\nprint(t.outer().inner())`,
  ],
  [
    "a function declared on a field has the field's name",
    "foo",
    `local t = {}\nfunction t.foo() return debug.info(1, "n") end\nprint(t.foo())`,
  ],
  [
    "a function declared on a nested field has the last field's name",
    "c",
    `local a = { b = {} }\nfunction a.b.c() return debug.info(1, "n") end\nprint(a.b.c())`,
  ],
  [
    "a method has the name after its colon",
    "foo",
    `local t = {}\nfunction t:foo() return debug.info(1, "n") end\nprint(t:foo())`,
  ],
  ["a function assigned to a field has no name", "", `local t = {}\nt.foo = ${NAME}\nprint(t.foo())`],
  ["a function assigned to a nested field has no name", "", `local a = { b = {} }\na.b.c = ${NAME}\nprint(a.b.c())`],
  ["a function assigned to a variable key has no name", "", `local t, k = {}, "foo"\nt[k] = ${NAME}\nprint(t[k]())`],
  ["a function assigned to a written key has no name", "", `local t = {}\nt["foo"] = ${NAME}\nprint(t.foo())`],
  ["a function under a key in brackets has no name", "", `local t = { ["foo"] = ${NAME} }\nprint(t.foo())`],
  ["a function in parentheses in a field has no name", "", `local t = { foo = (${NAME}) }\nprint(t.foo())`],
  ["a function after an operator in a field has no name", "", `local t = { foo = nil or ${NAME} }\nprint(t.foo())`],
  ["a function in a call's argument has no name", "", `local function id(f) return f end\nlocal t = { foo = id(${NAME}) }\nprint(t.foo())`],
  ["a function given to a local has no name", "", `local foo = ${NAME}\nprint(foo())`],
];

describe("the name of a function in a table, as Luau gives it (I-5002)", () => {
  test.for(FORMS.filter(([, name]) => name))("%s", ([, name, snippet], context) => {
    expect(vm(snippet)).toMatchObject({ status: "ok", prints: [name] });
    const result = runConformanceSource(snippet, context);
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toEqual([name]);
  });

  test.for(FORMS.filter(([, name]) => !name))("%s", ([, , snippet], context) => {
    expect(vm(snippet)).toMatchObject({ status: "ok", prints: [""] });
    const shown = snippet.replace(/print\((.*)\(\)\)$/, "print(tostring($1))");
    expect(shown).not.toBe(snippet);
    const result = runConformanceSource(shown, context, "story");
    expect(result.errorMessages).toEqual([]);
    expect(result.printed).toEqual([expect.stringMatching(/^function: (\w+\.)?<anonymous>$/)]);
  });
});

const beats = (context: Parameters<typeof recordedScript>[1], script: string) =>
  storyBeats(recordedScript(script, context)).beats.map((beat) => beat.text.trimEnd());

describe("what a story shows for a function in a table (I-5002)", () => {
  test("tostring and a traceback name it by its field", (context) => {
    expect(
      beats(
        context,
        `scene start
  Shown {probe()}.
  done
end
function probe()
  local t = { foo = function() return debug.traceback("x") end }
  local function named() end
  local held = string.find(t.foo(), "foo", 1, true) ~= nil
  return tostring(t.foo) .. ", " .. tostring(named) .. ", " .. tostring(held)
end
`,
      ),
    ).toEqual(["Shown function: probe.foo, function: probe.named, true."]);
  });

  test("the methods and the fields of a definition name theirs", (context) => {
    expect(
      beats(
        context,
        `define pet {
  handler = function() return debug.info(1, "n") end
  nested = { inner = function() return debug.info(1, "n") end }
  ["bracketed"] = function() return 1 end
  function speak()
    return debug.info(1, "n")
  end
}
scene start
  Calls {pet:speak()}, {pet.handler()}, {pet.nested.inner()}.
  Shown {pet.speak}, {pet.handler}, {pet.nested.inner}, {pet.bracketed}.
  done
end
`,
      ),
    ).toEqual([
      "Calls speak, handler, inner.",
      "Shown function: speak, function: handler, function: inner, function: <anonymous>.",
    ]);
  });

  test("a renamed field shows its new name and keeps the function a story holds", (context) => {
    const script = (field: string) => `store held = nil
store reached = 0
scene start
  held = make()
  First {held} {held()}.
  Second {held} {held()}.
  done
end
function make()
  local n = 40
  local t = {
    ${field} = function()
      reached = reached + 1
      return n + reached
    end,
  }
  local _, made = next(t)
  return made
end
`;
    const story = memoryStory(script("foo"), context);
    expect(runText(story)).toBe("First function: make.foo 41.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "first" });
    story.edit(new Map([[MAIN_FILE, script("renamed")]]));
    expect(story.perform({ op: "restore", snapshot: "first" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toBe("Second function: make.renamed 42.");
  });
});
