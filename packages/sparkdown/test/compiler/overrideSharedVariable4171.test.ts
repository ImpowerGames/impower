import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { errorsOf, MAIN_URI, programCompiler, programSession, warningsOf } from "../program/programHarness";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const live = (program: SparkProgram) =>
  buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, any>>;

const seeded = (text: string): SparkProgram =>
  programCompiler({ [MAIN_URI]: text }, { seedBuiltinsIntoStory: true }).compile().program;

const warningCodes = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ severity }) => severity === 2)
    .map(({ code }) => code);

describe("a table a variable holds, given to a built-in definition", () => {
  test.each(["define", "override"])("`%s` fills in the definition's other fields and leaves the variable alone", (keyword) => {
    const before = live(seeded(SCENE))["config"]!["ui"].breakpoints;
    const program = seeded(`store points = { xs = 1 }
${keyword} config.ui {
  breakpoints = points
}
define ware {
  held = points
}
${SCENE}`);
    const tables = live(program);
    expect(warningCodes(program)).toEqual(keyword === "define" ? ["redefined-builtin"] : []);
    expect(Object.keys(before).length).toBeGreaterThan(1);
    expect(tables["config"]!["ui"].breakpoints).toEqual({ ...before, xs: 1 });
    expect(tables["ware"]!["$default"].held).toEqual({ xs: 1 });
  });
});

test("editing overrides that share a variable matches a cold compile", () => {
  const block = (header: string, value: string) => `${header} {
  size = ${value}
}
`;
  const session = programSession(`store extra = { w = 2 }
${block("define ware", "{ w = 1, h = 1 }")}${block("define ware.lamp", "{ w = 5, h = 6 }")}${block("define ware.cup", "{ w = 8, h = 9 }")}${SCENE}`);
  const steps: [string, string, object, object][] = [
    ["\nscene start", `${block("override ware.lamp", "extra")}\nscene start`, { w: 2, h: 6 }, { w: 8, h: 9 }],
    ["\nscene start", `${block("override ware.cup", "extra")}\nscene start`, { w: 2, h: 6 }, { w: 2, h: 9 }],
    ["h = 6", "h = 7", { w: 2, h: 7 }, { w: 2, h: 9 }],
    ["{ w = 2 }", "{ w = 3 }", { w: 3, h: 7 }, { w: 3, h: 9 }],
    ["Hello.", "Hello again.", { w: 3, h: 7 }, { w: 3, h: 9 }],
    [block("override ware.lamp", "extra"), "", { w: 5, h: 7 }, { w: 3, h: 9 }],
  ];
  for (const [before, after, lamp, cup] of steps) {
    session.edit(before, after);
    const fresh = programCompiler({ [MAIN_URI]: session.text }).compile().program;
    const tables = live(session.program);
    expect(tables["ware"]!["lamp"].size).toEqual(lamp);
    expect(tables["ware"]!["cup"].size).toEqual(cup);
    expect(tables).toEqual(live(fresh));
    expect(session.program.context).toEqual(fresh.context);
    expect([errorsOf(session.program), warningsOf(session.program)]).toEqual([errorsOf(fresh), warningsOf(fresh)]);
  }
});

test("editing overrides of a whole kind that was given a variable matches a cold compile", () => {
  const block = (header: string, field: string) => `${header} {
  ${field}
}
`;
  const session = programSession(`store extra = { w = 2 }
${block("define ware", "size = extra")}${block("define ware.lamp", "price = 5")}${SCENE}`);
  const steps: [string, string, object][] = [
    ["\nscene start", `${block("override ware", "size = { h = 7 }")}\nscene start`, { w: 2, h: 7 }],
    ["h = 7", "h = 8", { w: 2, h: 8 }],
    ["{ w = 2 }", "{ w = 3 }", { w: 3, h: 8 }],
    ["Hello.", "Hello again.", { w: 3, h: 8 }],
    ["\nscene start", `${block("define ware.size", "price = 6")}\nscene start`, { w: 3, h: 8 }],
    [block("override ware", "size = { h = 8 }"), "", { w: 3 }],
  ];
  for (const [before, after, size] of steps) {
    session.edit(before, after);
    const fresh = programCompiler({ [MAIN_URI]: session.text }).compile().program;
    const tables = live(session.program);
    expect(tables["ware"]!["lamp"].size).toEqual(size);
    expect(tables).toEqual(live(fresh));
    expect(session.program.context).toEqual(fresh.context);
    expect([errorsOf(session.program), warningsOf(session.program)]).toEqual([errorsOf(fresh), warningsOf(fresh)]);
  }
});

const synthProblems = (program: SparkProgram) =>
  [...errorsOf(program), ...warningsOf(program)].filter(([, message]) => /expects an? /.test(message));

test("a wrong synth value stays with the block that set it when two synths are given one variable", () => {
  const program = programCompiler({
    [MAIN_URI]: `store env = { decay = 0.5 }
define synth.a {
  envelope = { attack = "slow" }
}
define synth.b {
  envelope = { attack = 0.2 }
}
override synth.a {
  envelope = env
}
override synth.b {
  envelope = env
}
${SCENE}`,
  }).compile().program;
  expect(synthProblems(program)).toEqual([[1, "envelope.attack expects a finite number."]]);
});
