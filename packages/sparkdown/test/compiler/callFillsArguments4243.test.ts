import { beforeAll, describe, expect, test } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { compileWithTypes } from "../../src/typecheck/compileWithTypes";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { loadOfficialLuauVm, type LuauVm } from "../luau-conformance/officialLuauVm";
import {
  compileScript,
  errorsOf,
  MAIN_URI,
  programCompiler,
  recordedScript,
  storyBeats,
  warningsOf,
} from "../program/programHarness";

const FUNCTIONS = `function none() end
function one() return 1 end
function two() return 1, 2 end
function four() return 1, 2, 3, 4 end
function report(a, b) return tostring(a) .. " " .. tostring(b) end
function three(a, b, c) return tostring(a) .. " " .. tostring(b) .. " " .. tostring(c) end
function typed(a: number, b: number) return tostring(a) .. " " .. tostring(b) end
function zero() return "zero" end
`;

const inFunction = (call: string) => `${FUNCTIONS}function run(...)\n  local held = two\n  local t = { m = two }\n  return ${call}\nend\n`;
const ran = (call: string) => `${inFunction(call)}scene start\n  is {run(1, 2)}.\nend\n`;
const inScene = (call: string) => `${FUNCTIONS}scene start\n  is {${call}}.\nend\n`;

const messages = (entries: [number, string][]) => entries.map(([, message]) => message);
const errors = (text: string) => messages(errorsOf(compileScript(text).program));

const requires = (name: string, count: number, got: string) =>
  `Function call to \`${name}\` requires ${count} argument${count === 1 ? "" : "s"}, ${got}`;

const FILLED = [
  ["report(two())", "1 2"],
  ["report(one())", "1 nil"],
  ["report(none())", "nil nil"],
  ["report(four())", "1 2"],
  ["report(pcall(one))", "true 1"],
  ["typed(two())", "1 2"],
  ["three(5, two())", "5 1 2"],
  ["three(two(), two())", "1 1 2"],
  ["report(table.unpack({ 7, 8 }))", "7 8"],
] as const;

const FILLED_IN_SCENE = [
  ["report(two())", "1 2"],
  ["report(pcall(one))", "true 1"],
  ["three(5, two())", "5 1 2"],
] as const;

const FILLED_IN_FUNCTION = [
  ["report(...)", "1 2"],
  ["three(5, ...)", "5 1 2"],
  ["report(held())", "1 2"],
  ["report(t.m())", "1 2"],
  ["report(t:m())", "1 2"],
  ["report((function() return 3, 4 end)())", "3 4"],
] as const;

const REFUSED = [
  ["report(1)", requires("report", 2, "but only got 1")],
  ["report()", requires("report", 2, "but there weren't any passed to it")],
  ["report((two()))", requires("report", 2, "but only got 1")],
  ["three(two(), 1)", requires("three", 3, "but only got 2")],
  ["three(1, (two()))", requires("three", 3, "but only got 2")],
  ["report(two() :: any)", requires("report", 2, "but only got 1")],
  ["report(one() + 1)", requires("report", 2, "but only got 1")],
  ["report(if true then two() else 1)", requires("report", 2, "but only got 1")],
  ["report({ two() })", requires("report", 2, "but only got 1")],
  ["report(1, 2, two())", requires("report", 2, "but got 3")],
  ["zero(two())", requires("zero", 0, "but got 1")],
] as const;

const REFUSED_IN_FUNCTION = [
  ["report(... :: any)", requires("report", 2, "but only got 1")],
  ["report((...))", requires("report", 2, "but only got 1")],
  ["three(..., 1)", requires("three", 3, "but only got 2")],
] as const;

describe("a last argument that is a call or ... fills the remaining parameters (I-4243)", () => {
  let vm: LuauVm;

  beforeAll(async () => {
    vm = await loadOfficialLuauVm();
  });

  test.for([...FILLED, ...FILLED_IN_FUNCTION])("%s in Luau", ([call, values]) => {
    expect(vm(`${inFunction(call)}print(run(1, 2))`)).toMatchObject({ status: "ok", prints: [values] });
  });

  test.for([...FILLED, ...FILLED_IN_FUNCTION])("%s in a function", ([call, values], context) => {
    const text = ran(call);
    expect(errors(text)).toEqual([]);
    const played = storyBeats(recordedScript(text, context));
    expect(played.errors).toEqual([]);
    expect(played.beats.map((beat) => beat.text)).toEqual([`is ${values}.\n`]);
  });

  test.for(FILLED_IN_SCENE)("%s in a scene", ([call, values], context) => {
    const text = inScene(call);
    expect(errors(text)).toEqual([]);
    const played = storyBeats(recordedScript(text, context));
    expect(played.errors).toEqual([]);
    expect(played.beats.map((beat) => beat.text)).toEqual([`is ${values}.\n`]);
  });
});

const CAST = [
  ["maybe(two() :: any)", "1 nil"],
  ["maybe(... :: any)", "1 nil"],
  ["maybe(t:m() :: any)", "1 nil"],
  ["maybe(none() :: any)", "nil nil"],
  ["maybe(two() :: any, 5)", "1 5"],
  ["select('#', two() :: any)", "1"],
] as const;

describe("a cast call or ... is one value (I-4243)", () => {
  const MAYBE = 'function maybe(a: any, b: any) return tostring(a) .. " " .. tostring(b) end\n';

  test.for(CAST)("%s", async ([call, values], context) => {
    const vm = await loadOfficialLuauVm();
    expect(vm(`${MAYBE}${inFunction(call)}print(run(1, 2))`)).toMatchObject({ status: "ok", prints: [values] });
    const text = `${MAYBE}${ran(call)}`;
    expect(errors(text)).toEqual([]);
    const played = storyBeats(recordedScript(text, context));
    expect(played.errors).toEqual([]);
    expect(played.beats.map((beat) => beat.text)).toEqual([`is ${values}.\n`]);
  });
});

test.for([
  ["text", inScene("{two() :: any}")],
  ["a string", ran('"{{two() :: any}}"')],
] as const)("the call shorthand in %s still takes a cast call (I-4243)", ([, text], context) => {
  expect(errors(text)).toEqual([]);
  const played = storyBeats(recordedScript(text, context));
  expect(played.errors).toEqual([]);
  expect(played.beats.map((beat) => beat.text)).toEqual(["is 1.\n"]);
});

describe("a call whose written arguments decide the count is still held to it (I-4243)", () => {
  test.for([...REFUSED, ...REFUSED_IN_FUNCTION])("%s in a function", ([call, message]) => {
    expect(errors(ran(call))).toEqual([message]);
  });

  test.for(REFUSED)("%s in a scene", ([call, message]) => {
    expect(errors(inScene(call))).toEqual([message]);
  });

  test("a divert passes one value for each argument it writes", () => {
    const text = `${FUNCTIONS}scene start\n  -> pair(two())\nend\nscene pair(a, b)\n  {a} {b}.\n  fin\nend\n`;
    expect(errors(text)).toEqual(["Divert to `pair` requires 2 arguments, but only got 1"]);
  });
});

test("an edit of the last argument checks the count again (I-4243)", () => {
  const text = inScene("report(two())");
  const { compiler, compile } = programCompiler({ [MAIN_URI]: text });
  const from = text.lastIndexOf("two()");
  let version = 1;
  let written = "two()";
  const edit = (next: string) => {
    const document = compiler.documents.get(MAIN_URI)!;
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: ++version },
      contentChanges: [
        { range: { start: document.positionAt(from), end: document.positionAt(from + written.length) }, text: next },
      ],
    });
    written = next;
  };
  const compiled = () => messages(errorsOf(compile().program));
  expect(compiled()).toEqual([]);
  edit("(two())");
  expect(compiled()).toEqual([requires("report", 2, "but only got 1")]);
  edit("two()");
  expect(compiled()).toEqual([]);
});

test("Luau's checker alone reports a last call known to return too few values (I-4243)", async () => {
  const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });
  const reported = async (call: string) => {
    const { compiler } = programCompiler({
      [MAIN_URI]: `---\ntypecheck: strict\n---\n${FUNCTIONS}scene start\n  & ${call}\nend\n`,
    });
    const { program } = await compileWithTypes(compiler, { textDocument: { uri: MAIN_URI } }, checks);
    return { errors: messages(errorsOf(program)), warnings: messages(warningsOf(program)).filter((message) => !message.includes("is never used")) };
  };
  try {
    expect(await reported("typed(two())")).toEqual({ errors: [], warnings: [] });
    expect(await reported("typed(one())")).toEqual({
      errors: [],
      warnings: ["Argument count mismatch. Function expects 2 arguments, but only 1 is specified"],
    });
  } finally {
    await checks.dispose();
  }
}, 240_000);
