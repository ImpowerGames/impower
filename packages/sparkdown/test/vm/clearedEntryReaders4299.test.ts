import { describe, expect, test } from "vitest";
import { METHOD_DISPATCH } from "../../src/ts-vm/MethodDispatch";
import { STDLIB } from "../../src/ts-vm/StdLib";
import { continueBeats, makeRuntimeStoryFromSource } from "../runtime/runtimeTestHarness";
import { script, vmOf } from "./storyVmHarness";

const NO_TABLE_GROUPS = ["bit32", "buffer", "coroutine", "count", "debug", "math", "os", "plural", "string", "task", "utf8", "vector"];
const NO_TABLE = new Set("assert collectgarbage copyOf display error gcinfo getfenv getmetatable loadstring newproxy pcall print read require setfenv tonumber tostring type typeof warn xpcall".split(" "));
const FUNCTIONS = [...STDLIB.keys()].filter((name) => !name.startsWith("__") && !NO_TABLE.has(name) && name !== "props" && !NO_TABLE_GROUPS.includes(name.split(".")[0]!));
const METHODS = Object.keys(METHOD_DISPATCH);

const FUNCTION_ARGUMENTS = ["", "1", "2", "1, 3", "'power'", "'weight'", "','", "1, 3, 1, {}", "function(k, v) table.insert(met, text(k) .. text(v)) end"];
const METHOD_ARGUMENTS = ["", "1", "-1", "22", "','", "1, 2", "{ 22, 7 }", "'weight'"];

const HELPERS = `store met = {}
function text(v)
  if type(v) == "table" then return "table" end
  if type(v) == "function" then return "function" end
  return tostring(v)
end
function entries(t)
  local out = {}
  for k, v in pairs(t) do table.insert(out, text(k) .. "=" .. text(v)) end
  table.sort(out)
  return "<" .. table.concat(out, " ") .. " #" .. #t .. ">"
end
function told(call, t)
  met = {}
  local results = table.pack(pcall(call, t))
  local out = {}
  for i = 1, results.n do
    if type(results[i]) == "table" then
      table.insert(out, entries(results[i]))
    else
      table.insert(out, text(results[i]))
    end
  end
  return table.concat(out, " ") .. " met " .. table.concat(met, " ") .. " left " .. entries(t)
end
`;

const DEFINITIONS = `define weapon {
  [1] = 10
  [2] = 20
  [3] = 30
  power = 1
  weight = 3
}
define weapon.axe { power = 4 }
define bag { item = weapon.axe }
`;

const HELD = [
  ["the last number and a name", "[1] = 11, [2] = 22, [3] = nil, power = nil, weight = 6", "{ 11, 22, weight = 6 }"],
  ["the first number and a name", "[1] = nil, [2] = 22, power = nil, weight = 6", "{ [2] = 22, weight = 6 }"],
  ["only names", "power = nil, weight = nil", "{}"],
] as const;

function answersOf(calls: readonly string[], cleared: string, never: string): [string, string, string][] {
  const holders = calls.map((_, i) => `define bag.b${i} { item = weapon.axe }\noverride bag.b${i} { item { ${cleared} } }\n`).join("");
  const lines = calls.map((call, i) => `  {told(function(t) return ${call} end, bag.b${i}.item)}\n  {told(function(t) return ${call} end, ${never})}\n`).join("");
  const { story, errorMessages } = makeRuntimeStoryFromSource(`${HELPERS}${DEFINITIONS}${holders}scene start\n${lines}end\n`);
  const beats = continueBeats(story).map(({ text }) => text.trim());
  expect(errorMessages).toEqual([]);
  expect(beats).toHaveLength(calls.length * 2);
  return calls.map((call, i) => [call, beats[i * 2]!, beats[i * 2 + 1]!]);
}

describe("a name that `nil` cleared is absent for every function of the library that takes a table (I-4299)", () => {
  test("which are named here from the library's own tables", () => {
    expect(FUNCTIONS).toEqual(expect.arrayContaining(["table.concat", "table.maxn", "next", "pairs", "rawlen", "select", "unpack"]));
    expect(METHODS).toEqual(expect.arrayContaining(["len", "remove", "keys", "ipairs"]));
  });

  test.for(HELD)("in a copy without %s", { timeout: 600_000 }, ([, cleared, never]) => {
    const functions = FUNCTIONS.flatMap((name) => FUNCTION_ARGUMENTS.map((given) => `${name}(t${given && `, ${given}`})`));
    const methods = METHODS.filter((name) => name !== "random").flatMap((name) => METHOD_ARGUMENTS.map((given) => `t:${name}(${given})`));
    const operators = ["#t", "rawget(t, 1) == nil", "rawget(t, 3) == nil"];
    const answers = answersOf([...operators, ...functions, ...methods], cleared, never);
    expect(answers.filter(([, held, plain]) => held !== plain)).toEqual([]);
  });

  test("and for a host that lists the entries of the table", () => {
    const { vm } = vmOf(script(`${DEFINITIONS}define bag.b { item = weapon.axe }`, "override bag.b { item { power = nil, weight = 6 } }", "function held()", "  return bag.b.item", "end", "scene start", "  One.", "end"));
    const called = vm.callTracked("held", []);
    const value = called.ok ? called.values[0] : null;
    if (value?.kind !== "table") throw new Error("no table");
    expect(vm.entries(value.table)).toEqual([{ key: "weight", value: { kind: "value", value: 6 } }]);
  });

  test("while `props` shows what the definition has, without the cleared name", () => {
    const walk = "function shown(t)\n  local out = {}\n  for k, v in props(t) do table.insert(out, text(k) .. '=' .. text(v)) end\n  table.sort(out)\n  return table.concat(out, ' ')\nend\n";
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `${HELPERS}${walk}${DEFINITIONS}define bag.b { item = weapon.axe }\noverride bag.b { item { [1] = nil, power = nil, weight = 6 } }\nscene start\n  {shown(bag.b.item)}\n  {shown(weapon.axe)}\nend\n`,
    );
    const beats = continueBeats(story).map(({ text }) => text.trim());
    expect(errorMessages).toEqual([]);
    expect(beats).toEqual(["2=20 3=30 axe=table weight=6", "1=10 2=20 3=30 axe=table power=4 weight=3"]);
  });
});
