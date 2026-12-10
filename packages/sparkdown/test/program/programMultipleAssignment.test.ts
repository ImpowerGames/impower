import { describe, expect, it } from "vitest";
import { compileScript, errorsOf, recordedScript, storyBeats, type RecordingContext } from "./programHarness";

const script = (assignment: string, result = 'tostring(a) .. "/" .. tostring(t.x)') =>
  [
    "function run()",
    "  local t = { x = 0 }",
    "  local o = {}",
    "  function o:get() return t end",
    "  local a",
    `  ${assignment}`,
    `  return ${result}`,
    "end",
    "scene start",
    "  Got {run()}.",
    "end",
    "",
  ].join("\n");

const shows = (context: RecordingContext, assignment: string, result?: string) => {
  const { program } = compileScript(script(assignment, result));
  expect(errorsOf(program)).toEqual([]);
  const { beats, errors } = storyBeats(recordedScript(script(assignment, result), context));
  return { lines: beats.map((b) => b.text), errors };
};

describe("a multiple assignment with a target that is not a name (#1299)", () => {
  it.for<[string, string]>([
    ["a, t.x = 1, 2", "Got 1/2.\n"],
    ["t.x, a = 1, 2", "Got 2/1.\n"],
    ["a, o:get().x = 1, 2", "Got 1/2.\n"],
    ["o:get().x, a = 1, 2", "Got 2/1.\n"],
    ["a, (t).x = 1, 2", "Got 1/2.\n"],
    ["(t).x, a = 1, 2", "Got 2/1.\n"],
  ])("stores each value of `%s` into its own target", ([assignment, line], context) => {
    expect(shows(context, assignment)).toEqual({ lines: [line], errors: [] });
  });

  it.for<[string, string]>([
    ["a, o:get()[1] = 1, 2", "Got 1/2.\n"],
    ["o:get()[1], a = 1, 2", "Got 2/1.\n"],
  ])("stores each value of `%s` into its own index", ([assignment, line], context) => {
    expect(
      shows(context, assignment, 'tostring(a) .. "/" .. tostring(t[1])'),
    ).toEqual({ lines: [line], errors: [] });
  });

  it("takes a later target's table before an earlier target replaces it (`t, o:get().x = 2, 1`)", (context) => {
    expect(
      shows(
        context,
        "local u = t\n  t, o:get().x = 2, 1",
        'tostring(u.x) .. "/" .. tostring(t)',
      ),
    ).toEqual({ lines: ["Got 1/2.\n"], errors: [] });
  });

  it("takes a later target's key before an earlier target replaces it (`k, t[k] = \"y\", 1`)", (context) => {
    expect(
      shows(
        context,
        'local k = "x"\n  k, t[k] = "y", 1',
        'k .. "/" .. tostring(t.x) .. "/" .. tostring(t.y)',
      ),
    ).toEqual({ lines: ["Got y/1/nil.\n"], errors: [] });
  });

  it.each([
    ["a, o:get() = 1, 2", "Assigned expression must be a variable or a field"],
    ["a, (t) = 1, 2", "Assigned expression must be a variable or a field"],
    ["(a), t.x = 1, 2", "Assigned expression must be a variable or a field"],
    ["a, 1 = 1, 2", "Expected identifier when parsing expression, got '1'"],
  ])("reports an error on `%s`", (assignment, message) => {
    const { program } = compileScript(script(assignment));
    expect(errorsOf(program)).toEqual([[5, message]]);
  });
});
