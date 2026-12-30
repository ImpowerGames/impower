import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { withTypes } from "../typecheck/compiledTypes";
import { REFUSED_LOGIC, REFUSED_VALUE } from "./valueRefusals";
import { reportText } from "../reportText";

vi.setConfig({ testTimeout: 240_000 });

const STORES = `store hp = 5
store flag = false
store title = "mia"
`;

const SCENE = `
scene start
  Hello.
  fin
end
`;

const GADGET = `define gadget {
  value = 0
}
`;

const projectOf = (blocks: string) =>
  programCompiler({ [MAIN_URI]: `${STORES}${blocks}${SCENE}` }, { seedBuiltinsIntoStory: true });

const compiled = (blocks: string): SparkProgram => projectOf(blocks).compile().program;

const typed = async (blocks: string): Promise<SparkProgram> => {
  const project = projectOf(blocks);
  return (await withTypes(project.compiler, project.compile().program)).program;
};

const reports = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code, data, message, severity, range }) => ({
      message: reportText({ code, data, message }),
      severity,
      line: range.start.line - 3,
      from: range.start.character,
      to: range.end.character,
    }));

const running = (program: SparkProgram, type: string, name: string) =>
  (buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, any>)[type][name];

const EXPRESSIONS: [value: string, message: string, live: unknown][] = [
  ["hp + 1", REFUSED_VALUE, 6],
  ["2 + 3", REFUSED_VALUE, 5],
  ["-hp", REFUSED_VALUE, -5],
  ["hp > 3", REFUSED_VALUE, true],
  ["not flag", REFUSED_VALUE, true],
  ["#title", REFUSED_VALUE, 3],
  ["if hp > 3 then 1 else 2", REFUSED_VALUE, 1],
  ["`a {title}`", REFUSED_LOGIC, "a mia"],
  ['"a {title}"', REFUSED_LOGIC, "a mia"],
  ['"a" .. title', REFUSED_VALUE, "amia"],
  ["math.max(hp, 2)", REFUSED_VALUE, 5],
];

describe.each(EXPRESSIONS)("a property set to `%s`", (value, message, live) => {
  const refusal = (line: number) => [{ message, severity: 1, line, from: 10, to: 10 + value.length }];

  test("in a define gets the initial value message only, and the context holds the kind's default", () => {
    const program = compiled(`${GADGET}define gadget.mine {\n  value = ${value}\n}\n`);
    expect(reports(program)).toEqual(refusal(4));
    expect(program.context!["gadget"]!["mine"].value).toBe(0);
    expect(running(program, "gadget", "mine").value).toEqual(live);
  });

  test("in a kind's defaults gets the same message, and the context holds nothing", () => {
    const program = compiled(`define gadget {\n  value = ${value}\n}\ndefine gadget.mine {\n}\n`);
    expect(reports(program)).toEqual(refusal(1));
    expect(program.context!["gadget"]!["$default"]).not.toHaveProperty("value");
    expect(program.context!["gadget"]!["mine"]).not.toHaveProperty("value");
    expect(running(program, "gadget", "mine").value).toEqual(live);
  });

  test.each(["override", "replace"])("in an `%s` gets the same message, and the earlier value leaves the context", (word) => {
    const program = compiled(`${GADGET}define gadget.mine {\n  value = 2\n}\n${word} gadget.mine {\n  value = ${value}\n}\n`);
    expect(reports(program)).toEqual(refusal(7));
    expect(program.context!["gadget"]!["mine"].value).toBe(0);
    expect(running(program, "gadget", "mine").value).toEqual(live);
  });

  test("in an `override` of a kind's defaults gets the same message", () => {
    const program = compiled(`${GADGET}define gadget.mine {\n}\noverride gadget {\n  value = ${value}\n}\n`);
    expect(reports(program)).toEqual(refusal(6));
    expect(program.context!["gadget"]!["$default"]).not.toHaveProperty("value");
    expect(program.context!["gadget"]!["mine"]).not.toHaveProperty("value");
  });

  test("in a define with a parent does not keep the parent's value", () => {
    const program = compiled(
      `${GADGET}define gadget.first {\n  value = 2\n}\ndefine gadget.mine as first {\n  value = ${value}\n}\n`,
    );
    expect(reports(program)).toEqual(refusal(7));
    expect(program.context!["gadget"]!["mine"].value).toBe(0);
  });
});

test.each([
  ["synth", "volume"],
  ["character", "name"],
])("in a builtin `%s`, `%s` gets the initial value message only and holds the kind's default", (kind, property) => {
  const program = compiled(`define ${kind}.mine {\n  ${property} = hp + 1\n}\n`);
  const kindDefault = program.context![kind]!["$default"][property];
  expect(kindDefault).toBeDefined();
  expect(reports(program).map(({ message }) => message)).toEqual([REFUSED_VALUE]);
  expect(program.context![kind]!["mine"][property]).toEqual(kindDefault);
});

test("a list that holds an expression replaces the earlier list, so the context does not keep that one", () => {
  const program = compiled(`define gadget {
  value = {}
}
define gadget.mine {
  value = { 1, 3 }
}
override gadget.mine {
  value = { hp + 1 }
}
`);
  expect(reports(program)).toEqual([]);
  expect(program.context!["gadget"]!["mine"].value).toEqual({});
  expect(running(program, "gadget", "mine").value).toEqual([6]);
});

test("a function under a parent leaves the parent's value in the context, as in the running story's defines", () => {
  const program = compiled(
    `${GADGET}define gadget.first {\n  value = 2\n}\ndefine gadget.mine as first {\n  value = function() return 1 end\n}\n`,
  );
  expect(reports(program)).toEqual([]);
  expect(program.context!["gadget"]!["mine"].value).toBe(2);
  expect(running(program, "gadget", "mine").value).toBe(2);
});

test.each(["print(1 2)", "hp + (1 2)", "10px"])("`%s` reports the same in a define and in a kind's defaults", (value) => {
  const messages = (blocks: string) =>
    reports(compiled(`${blocks} {\n  value = ${value}\n}\n`))
      .map(({ message }) => message)
      .sort();
  expect(messages("define gadget")).toEqual(messages(`${GADGET}define gadget.mine`));
});

test("a map that holds a function keeps the earlier fields, as the running story does", () => {
  const program = compiled(`define gadget {
  value = {}
}
define gadget.mine {
  value = { size = 3 }
}
override gadget.mine {
  value = { made = function() return 1 end }
}
`);
  expect(reports(program).filter(({ severity }) => severity === 1)).toEqual([]);
  expect(program.context!["gadget"]!["mine"].value).toEqual({ size: 3 });
});

test("a value of the wrong type is still reported as one", async () => {
  const program = await typed(`${GADGET}define gadget.mine {\n  value = "tall"\n}\n`);
  expect(reports(program).map(({ message }) => message)).toEqual(["Expected this to be 'number', but got 'string'"]);
  expect(program.context!["gadget"]!["mine"].value).toBe("tall");
});

test("a kind's defaults hold every value that is not an expression to evaluate", () => {
  const program = compiled(`define character.narrator { }
define gadget {
  number = -2.5
  text = "tall"
  tick = \`tall\`
  flag = true
  variable = hp
  look = character.narrator
  list = { 1, 2 }
  map = { a = 1 }
  made = function()
    return 1
  end
}
`);
  expect(reports(program)).toEqual([]);
  expect(program.context!["gadget"]!["$default"]).toEqual({
    $type: "gadget",
    $name: "$default",
    number: -2.5,
    text: "tall",
    tick: "tall",
    flag: true,
    variable: 5,
    look: { $type: "character", $name: "narrator" },
    list: [1, 2],
    map: { a: 1 },
  });
});

test.each([
  ["1 + 10px", 1],
  ["hp + * 2", 5],
  ["(1 2)", 1],
  ["10px", 0],
])("`%s`, which has a syntax error, gets no type message and holds what the running story holds", async (value, held) => {
  const program = await typed(`${GADGET}define gadget.mine {\n  value = ${value}\n}\n`);
  expect(reports(program).length).toBeGreaterThan(0);
  expect(reports(program).map(({ message }) => message)).not.toContainEqual(expect.stringMatching(/^(?:Cannot assign|Expected this to be) /));
  expect(program.context!["gadget"]!["mine"].value).toBe(held);
  expect(running(program, "gadget", "mine").value).toBe(held);
});

test("each edit between a value and an expression matches a cold compile", () => {
  const session = programSession(`${STORES}${GADGET}define gadget.mine {\n  value = 2\n}\n${SCENE}`);
  const valueAfter = (before: string, after: string) => {
    session.edit(before, after);
    const fresh = programCompiler({ [MAIN_URI]: session.text }).compile().program;
    expect(reports(session.program)).toEqual(reports(fresh));
    expect(session.program.context!["gadget"]).toEqual(fresh.context!["gadget"]);
    return session.program.context!["gadget"]!["mine"].value;
  };
  expect(valueAfter("value = 2", "value = hp + 1")).toBe(0);
  expect(valueAfter("value = 0", "value = hp + 2")).toBeUndefined();
  expect(valueAfter("value = hp + 1", "value = 3")).toBe(3);
  expect(valueAfter("value = hp + 2", "value = 4")).toBe(3);
});
