import { describe, expect, test } from "vitest";
import { STDLIB_SIGNATURES } from "../../src/program/stdlib/StdLibSignatures";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { compileMessages } from "../runtime/runtimeTestHarness";
import { runConformanceSource } from "./conformanceTestHarness";
import { diagnoseDetailed } from "./diagnosticTestHarness";
import { coded } from "../reportText";
import { isUnresolved } from "../missingNames";

const MISUSE = /divert target like that/;
const UNRESOLVED = /^(?:unresolved|refused)-/;

const messages = (source: string, pattern: RegExp) =>
  diagnoseDetailed(source)
    .map((d) => d.message)
    .filter((message) => pattern.test(message));

const inScenes = (body: string) =>
  `scene start
${body
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
end

scene later
  Later.
end
`;

function play(source: string, context: RecordingContext) {
  const { story, program } = recordedStory(
    new Map([[MAIN_FILE, source]]),
    "story",
    context,
  );
  const { errorMessages, warningMessages } = compileMessages(program.program);
  story.onError = (message: string) => errorMessages.push(message);
  return { output: story.ContinueMaximally(), errorMessages, warningMessages };
}

describe("a builtin function read as a value", () => {
  test("runs as Luau does without a warning", (context) => {
    const result = runConformanceSource(
      `print(type(print) .. type(assert) .. type(type) .. type(rawequal))
local f = type
print(f(7))
local held = { say = tostring }
print(held.say(12))`,
      context,
    );
    expect(result.errorMessages).toEqual([]);
    expect(result.warningMessages.filter((m) => isUnresolved(m))).toEqual([]);
    expect(result.returnedOK).toBe(true);
    expect(result.printed).toEqual(["functionfunctionfunctionfunction", "number", "12"]);
  });

  test("reads the function assigned to its name without a warning", (context) => {
    const result = runConformanceSource(
      `local builtin = type
type = function() return "replacement" end
local held = type
assert(builtin(print) == "function" and builtin(type) == "function")
assert(held(1) == "replacement")
type = builtin
assert(type(print) == "function")`,
      context,
    );
    expect(result.errorMessages).toEqual([]);
    expect(result.warningMessages.filter((m) => isUnresolved(m))).toEqual([]);
    expect(result.returnedOK).toBe(true);
  });

  test("shows in a display line without a warning", (context) => {
    const result = play(inScenes("Got {type(print)} {type(assert)}."), context);
    expect(result).toEqual({
      output: "Got function function.\n",
      errorMessages: [],
      warningMessages: [],
    });
  });

  test("reports no global builtin function as unresolved", () => {
    const names = [...STDLIB_SIGNATURES.keys()].filter(
      (name) => !name.includes(".") && !name.startsWith("__"),
    );
    expect(names).toContain("print");
    const reads = names.map((name) => `  & print(type(${name}))`).join("\n");
    expect(messages(`scene start\n${reads}\nend\n`, UNRESOLVED)).toEqual([]);
  });

  test("an unknown name still warns", () => {
    expect(messages(inScenes("Got {type(prnt)}."), UNRESOLVED)).toEqual([
      coded("unresolved-variable", { name: "prnt" }),
    ]);
  });
});

describe("a divert target passed to a function", () => {
  test("called through a table field runs without a warning", (context) => {
    const result = play(
      inScenes(
        "local t = { f = function(target) return type(target) end }\nGot {t.f(-> later)}.",
      ),
      context,
    );
    expect(result).toEqual({
      output: "Got function.\n",
      errorMessages: [],
      warningMessages: [],
    });
  });

  test.each([
    ["a nested field", "local t = { u = { f = function(a, b) return b end } }\n& t.u.f(1, -> later)"],
    ["an index", 'local t = { f = function(a) return a end }\n& t["f"](-> later)'],
    ["a method", "local t = { f = function(self, a) return a end }\n& t:f(-> later)"],
    ["a local", "local f = function(a) return a end\n& f(-> later)"],
  ])("called through %s does not warn", (_name, body) => {
    expect(messages(inScenes(body), MISUSE)).toEqual([]);
  });

  test.each([
    ["an operand in the argument", "local t = { f = function(a) return a end }\n& t.f((-> later) + 1)"],
    ["the function called", "& (-> later)(1)"],
  ])("used as %s still warns", (_name, body) => {
    expect(messages(inScenes(body), MISUSE)).toHaveLength(1);
  });
});
