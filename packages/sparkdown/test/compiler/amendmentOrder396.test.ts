import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { Op } from "../../src/program/ProgramInstructions";
import { errorsOf, MAIN_URI, programCompiler, programSession, rootChunks, warningsOf } from "../program/programHarness";
import { withTypes } from "../typecheck/compiledTypes";
import { REFUSED_VALUE } from "./valueRefusals";
import { coded, reportText } from "../reportText";

vi.setConfig({ testTimeout: 240_000 });

type Tables = Record<string, Record<string, any>>;

const OTHER_URI = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const live = (program: SparkProgram): Tables =>
  buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Tables;

function started(main: string, { other, refusedAt }: { other?: string; refusedAt?: number } = {}) {
  const texts = { [MAIN_URI]: main + SCENE, ...(other === undefined ? {} : { [OTHER_URI]: other }) };
  const project = programCompiler(texts, { seedBuiltinsIntoStory: true });
  const { program } = project.compile();
  expect(errorsOf(program)).toEqual(refusedAt === undefined ? [] : [[refusedAt, REFUSED_VALUE]]);
  expect(warningsOf(program)).toEqual([]);
  const vm = project.compiler.chunkStore!.declarationVm!;
  return { tables: live(program), store: (name: string) => (vm.global(name) as { value?: unknown }).value };
}

const WARES = `define ware {
  price = 1
}

define ware.lamp {
  price = 5
}
`;

const CRATE = `define crate {
  cost = 1
}
`;

const BY_WARE = `override crate {
  cost = ware.lamp.price + 1
}
`;

describe("a block that reads a definition gets its value", () => {
  test("of a definition written below it", () => {
    expect(started(`${CRATE}\n${BY_WARE}\n${WARES}`, { refusedAt: 5 }).tables["crate"]!["$default"].cost).toBe(6);
  });

  test("of a definition of another file, whichever file comes first", () => {
    for (const { tables } of [
      started(CRATE + BY_WARE, { other: WARES, refusedAt: 4 }),
      started(WARES, { other: CRATE + BY_WARE, refusedAt: 4 }),
    ]) {
      expect(tables["crate"]!["$default"].cost).toBe(6);
    }
  });

  test("with every block on the definition it reads applied, above or below it", () => {
    const { tables } = started(`${CRATE}
override ware.lamp {
  price = 7
}

${BY_WARE}
override ware.lamp {
  price = 8
}

${WARES}`, { refusedAt: 9 });
    expect(tables["crate"]!["$default"].cost).toBe(9);
    expect(tables["ware"]!["lamp"].price).toBe(8);
  });
});

describe("a `store` beside a block", () => {
  const RAISED = `
override ware.lamp {
  price = 7
}
`;

  test("that reads the definition starts from the changed value, above or below the block", () => {
    const reading = "store seen = ware.lamp.price + 0\nstore more = seen + 1\n";
    for (const text of [`${WARES}${reading}${RAISED}`, `${reading}${WARES}${RAISED}`, `${WARES}${RAISED}${reading}`]) {
      const { store } = started(text);
      expect([store("seen"), store("more")]).toEqual([7, 8]);
    }
  });

  test("that the block or a definition reads has its value there", () => {
    const { tables, store } = started(`store base, extra = 4, 2
store total = base + extra
store after = total + ware.lamp.price

define ware {
  price = 1
}

define ware.stand {
  price = base
}

define ware.lamp {
  price = 5
}

override ware.lamp {
  price = total
}
`);
    expect(tables["ware"]!["lamp"].price).toBe(6);
    expect(tables["ware"]!["stand"].price).toBe(4);
    expect([store("base"), store("extra"), store("total"), store("after")]).toEqual([4, 2, 6, 12]);
  });

  test("that a function called by the block reads has its value there", () => {
    const { tables } = started(`${CRATE}
store base = 4

function raised()
  return base + 1
end

override crate {
  cost = raised()
}
`, { refusedAt: 11 });
    expect(tables["crate"]!["$default"].cost).toBe(5);
  });
});

describe("a block or a definition that reads a built-in name the script declares gets the script's value", () => {
  const valuesWith = (head: string, value: string) => {
    const text = `${head}${WARES}define ware.stand {\n  price = ${value}\n}\n`;
    const read = (source: string) => {
      const program = programCompiler({ [MAIN_URI]: source + SCENE }, { seedBuiltinsIntoStory: true }).compile().program;
      return live(program)["ware"]!;
    };
    const defined = read(text)["stand"].price;
    return ["override", "replace"].flatMap((word) => {
      const { lamp, stand } = read(`${text}${word} ware.lamp {\n  price = ${value}\n}\n`);
      return [lamp.price, stand.price];
    }).concat(defined);
  };

  test.each([
    ["store math = { pi = 3 }\n", "math.pi", 3],
    ["store math = { pi = 3 }\n", "-math.pi", -3],
    ["function twelve()\n  return 12\nend\nstore math = { floor = twelve }\n", "math.floor(2.5)", 12],
    ["store base = 9\nfunction read_base()\n  return base\nend\nstore math = { floor = read_base }\n", "math.floor(2.5)", 9],
    ["", "math.floor(2.5)", 2],
  ])("%j read as `%s`", (head, value, expected) => {
    expect(valuesWith(head, value)).toEqual([expected, expected, expected, expected, expected]);
  });
});

test("each edit of what a block reads matches a cold compile", () => {
  const session = programSession(`store base = 4

${CRATE}
override crate {
  cost = ware.lamp.price + base
}

${WARES}
store seen = ware.lamp.price + 0
${SCENE}`);
  const costAfter = (before: string, after: string): number => {
    session.edit(before, after);
    const fresh = programCompiler({ [MAIN_URI]: session.text }).compile().program;
    expect(errorsOf(session.program)).toEqual(errorsOf(fresh));
    expect(warningsOf(session.program)).toEqual(warningsOf(fresh));
    expect(live(session.program)).toEqual(live(fresh));
    return live(session.program)["crate"]!["$default"].cost;
  };
  expect(costAfter("price = 5", "price = 10")).toBe(14);
  expect(costAfter("store base = 4", "store base = 6")).toBe(16);
  expect(costAfter("price + base", "price + 1")).toBe(11);
  expect(costAfter("override crate", "override ware.lamp { price = 20 }\noverride crate")).toBe(21);
  expect(costAfter("price + 1", "price + base")).toBe(26);
  expect(costAfter("Hello.", "Hello again.")).toBe(26);
  expect(costAfter("override ware.lamp { price = 20 }\n", "")).toBe(16);
  expect(costAfter("price + base", "price + math.floor(2.5) + math.pi")).toBeCloseTo(15.14);
  expect(costAfter("store base", "function twelve()\n  return 12\nend\nstore math = { pi = 3, floor = twelve }\nstore base")).toBe(25);
  expect(costAfter("pi = 3, ", "pi = 4, ")).toBe(26);
  expect(costAfter("store math = { pi = 4, floor = twelve }\n", "")).toBeCloseTo(15.14);
});

const projectOf = (block: string) =>
  programCompiler({ [MAIN_URI]: `${WARES}\n${block}\n${SCENE}` }, { seedBuiltinsIntoStory: true });

const reportsIn = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ severity, origin }) => severity === 1 || origin === "types" || origin === "definition-values")
    .map(({ code, data, message, range }) => ({ message: reportText({ code, message, data }), range }));

const reports = (block: string) => reportsIn(projectOf(block).compile().program);

const typedReports = async (block: string) => {
  const { compiler, compile } = projectOf(block);
  return reportsIn((await withTypes(compiler, compile().program)).program);
};

describe("a value a definition cannot hold", () => {
  test.each([
    ["price = ware.lamp.prcie", coded("unresolved-path-with-match", { path: "ware.lamp.prcie", match: "ware.lamp.price" })],
    ["price = 1 + 2", REFUSED_VALUE],
    ['price = "tall"', "Expected this to be 'number', but got 'string'"],
    ["price = ware.stand", coded("unresolved-path", { path: "ware.stand" })],
    [
      "price = ...",
      "A `define` is set when the story starts, outside any function, where `...` has no values: give the property its own value",
    ],
  ])("%s is reported in a block as in a `define`, naming the block's own word", async (line, message) => {
    const defined = await typedReports(`define ware.other {\n  ${line}\n}`);
    expect(defined.map((report) => report.message)).toContain(message);
    for (const word of ["override", "replace"]) {
      const named = defined.map((report) => ({
        ...report,
        message: report.message.replace("A `define`", word === "override" ? "An `override`" : "A `replace`"),
      }));
      expect(await typedReports(`${word} ware.lamp {\n  ${line}\n}`), word).toEqual(named);
    }
  });

  test("each block is checked by what it writes itself", async () => {
    const blocks = (...values: string[]) =>
      values.map((value) => `override ware.lamp {\n  price = ${value}\n}`).join("\n");
    const [wrong] = await typedReports(blocks('"tall"'));
    const below = (lines: number) => ({
      message: wrong!.message,
      range: {
        start: { ...wrong!.range.start, line: wrong!.range.start.line + lines },
        end: { ...wrong!.range.end, line: wrong!.range.end.line + lines },
      },
    });
    expect(await typedReports(blocks("10", '"tall"'))).toEqual([below(3)]);
    expect(await typedReports(blocks('"tall"', "10"))).toEqual([wrong]);
    expect(await typedReports(blocks('"tall"', "10", '"tall"'))).toEqual([wrong, below(6)]);
  });

  test("only the block is reported when it changes the type of its kind's default", async () => {
    expect((await typedReports('override ware {\n  price = "cheap"\n}')).map(({ message }) => message)).toEqual(["Expected this to be 'number', but got 'string'"]);
  });

  test("a property written twice is reported", async () => {
    expect((await typedReports("override ware.lamp {\n  price = 2\n  price = 3\n}")).map(({ message }) => message)).toEqual([
      "Duplicate identifier `price`. A property named `price` already exists on line 10",
    ]);
  });
});

describe("a name reported as a duplicate", () => {
  const LAMP = "define ware.lamp {\n  price = 5\n}";
  const messages = (...blocks: string[]) => reports(blocks.join("\n")).map(({ message }) => message);

  test.each([
    ["override ware.lamp", "override ware.lamp"],
    ["override ware.lamp", "replace ware.lamp"],
    ["replace ware.lamp", "override ware.lamp"],
    ["replace ware.lamp", "replace ware.lamp"],
    ["override ware", "override ware"],
  ])("is not that of `%s` and then `%s`", (first, second) => {
    expect(messages(`${first} {\n  price = 2\n}`, `${second} {\n  price = 3\n}`)).toEqual([]);
  });

  test("is that of a second `define`, with blocks around it or none", () => {
    const [twice, ...rest] = reports(LAMP);
    expect(rest).toEqual([]);
    expect(twice!.message).toBe(
      coded("redefinition", { definition: "ware `lamp`", line: 5, form: "override ware.lamp { … }" }),
    );
    const block = "override ware.lamp {\n  price = 2\n}";
    expect(reports([LAMP, block, block].join("\n"))).toEqual([twice]);
    expect(messages(block, LAMP, block)).toEqual([twice!.message]);
  });
});

test("a block is no store into the table of globals, and leaves one its effect", () => {
  const callsByVariable = (block: string, store: string) => {
    const text = `function f()
  return 7
end

${WARES}
${block}

scene start
${store}  f is {f()}.
  fin
end
`;
    const { program } = programCompiler({ [MAIN_URI]: text }, { seedBuiltinsIntoStory: true }).compile();
    expect(errorsOf(program)).toEqual([]);
    const reader = new BinaryProgramReader(program.chunks!);
    return rootChunks(program.chunks!).some((chunk) => [...reader.instructions(chunk)].some(({ op }) => op === Op.CallVar));
  };
  const STORE = "  & local G = _G\n  & G.f = function() return 2 end\n";
  for (const target of ["override ware.lamp", "replace ware.lamp", "override ware"]) {
    const block = `${target} {\n  price = 2\n}`;
    expect(callsByVariable(block, ""), target).toBe(false);
    expect(callsByVariable(block, STORE), target).toBe(true);
  }
});
