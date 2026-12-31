import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler, recordedScript, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const WARE = "define ware {\n  price = 0\n}\n";
const A = "define ware.a {\n  price = 1\n}\n";
const B = "define ware.b {\n  price = ware.a.price\n}\n";
const C = "define ware.c {\n  price = ware.b.price\n}\n";
const FIVE = "override ware.a {\n  price = 5\n}\n";
const FROM_B = "override ware.a {\n  price = ware.b.price\n}\n";
const TAG = 'override ware.a {\n  declare tag = "x"\n}\n';

const throughGlobals = (text: string): string => text.replaceAll("= ware.", "= _G.ware.");

const RAISED = coded("error-in-starting-value", { raised: "attempt to index nil with 'price'" });

const quietly = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const runningIn = (compiler: SparkdownCompiler, program: SparkProgram) =>
  buildDefinesContext(compiler.chunkStore!.runtimeValues(program.chunks!).defines) as Record<string, Record<string, any>>;

const started = (texts: Record<string, string>, seedBuiltinsIntoStory: boolean) => {
  const { compiler, compile } = programCompiler(texts, { seedBuiltinsIntoStory });
  const { program } = quietly(compile);
  const running = runningIn(compiler, program);
  return {
    errors: errorsOf(program),
    read: (path: string) => path.split(".").reduce<any>((held, key) => held?.[key], running),
    store: (name: string) => (compiler.chunkStore!.declarationVm!.global(name) as { value?: any }).value,
  };
};

describe.each([
  ["with the built-in definitions in the story", true],
  ["without them", false],
])("a definition that reads a changed definition's field has the changed value, %s", (_name, seeded) => {
  const setUp = (text: string, paths: readonly string[]) => {
    const { errors, read } = started({ [MAIN_URI]: text + SCENE }, seeded);
    expect(errors).toEqual([]);
    return paths.map(read);
  };

  test.each([
    ["an `override` above it", WARE + A + FIVE + B],
    ["an `override` below it", WARE + A + B + FIVE],
    ["an `override` above everything", FIVE + WARE + A + B],
    ["a `replace` above it", WARE + A + FIVE.replace("override", "replace") + B],
    ["a `replace` below it", WARE + A + B + FIVE.replace("override", "replace")],
    ["an `override` of the kind, whose value the definition inherits", `${WARE}define ware.a {\n  declare n = 1\n}\n${B}override ware {\n  price = 5\n}\n`],
  ])("by %s", (_case, text) => {
    expect(setUp(text, ["ware.a.price", "ware.b.price"])).toEqual([5, 5]);
  });

  test("through another definition", () => {
    expect(setUp(WARE + A + B + C + FIVE, ["ware.b.price", "ware.c.price"])).toEqual([5, 5]);
  });

  test("through an `override` that reads a definition written below it", () => {
    const text = `${WARE}${A}${B}define ware.d {\n  price = 2\n}\noverride ware.d {\n  price = 5\n}\noverride ware.a {\n  price = ware.d.price\n}\n`;
    expect(setUp(text, ["ware.a.price", "ware.b.price"])).toEqual([5, 5]);
  });

  test("in a table, a list and a nested block", () => {
    const text = `${WARE}${A}define box {
  declare held = { x = ware.a.price, list = { ware.a.price, { ware.a.price } } }
  declare nested {
    n = ware.a.price
  }
}
${FIVE}`;
    expect(setUp(text, ["box.$default.held", "box.$default.nested.n"])).toEqual([{ x: 5, list: [5, [5]] }, 5]);
  });

  test.each(["override", "replace"])("of a built-in definition, by `%s`", (keyword) => {
    const block = `${keyword} color.red {\n  value = "rgb(1,2,3)"\n}\n`;
    const swatch = 'define swatch {\n  c = "x"\n}\ndefine swatch.main {\n  c = color.red.value\n}\n';
    for (const text of [block + swatch, swatch + block]) {
      expect(setUp(text, ["swatch.main.c"])).toEqual(["rgb(1,2,3)"]);
    }
  });

  test("whichever file holds the `override`", () => {
    for (const texts of [
      { [MAIN_URI]: WARE + A + B + SCENE, [OTHER_URI]: FIVE },
      { [MAIN_URI]: FIVE + SCENE, [OTHER_URI]: WARE + A + B },
    ]) {
      const { errors, read } = started(texts, seeded);
      expect(errors).toEqual([]);
      expect(read("ware.b.price")).toBe(5);
    }
  });

  test.each([
    ["the only `override`", FROM_B, [1, 1]],
    ["the second `override`", FIVE + FROM_B, [5, 5]],
    ["the first `override`", FROM_B + FIVE, [5, 1]],
    ["the only `override`, through `_G`,", throughGlobals(FROM_B), [1, 1]],
  ])("as a `store` does when %s reads the definition back", (_case, blocks, [a, b]) => {
    expect(setUp(WARE + A + B + blocks, ["ware.a.price", "ware.b.price"])).toEqual([a, b]);
    const { store } = started(
      { [MAIN_URI]: `${WARE}${A}store b = ware.a.price + 0\n${blocks.replace("ware.b.price", "b")}${SCENE}` },
      seeded,
    );
    expect([store("ware").a.price, store("b")]).toEqual([a, b]);
  });

  test("and keeps its error when the definition is written below it", () => {
    for (const block of ["", FIVE]) {
      const { errors, read } = started({ [MAIN_URI]: WARE + B + A + block + SCENE }, seeded);
      expect(errors).toEqual([[4, RAISED]]);
      expect(read("ware.b.price")).toBe(0);
    }
  });
});

test("an `override` that a definition reads through has every `override` of what it reads, above or below it", () => {
  const text = `${WARE}${A}define box {
  declare n = ware.a.price
}
define ware.d {
  price = 2
}
override ware.d {
  price = 5
}
override ware.a {
  price = ware.d.price
}
override ware.d {
  price = 9
}
`;
  const { errors, read } = started({ [MAIN_URI]: text + SCENE }, true);
  expect(errors).toEqual([]);
  expect(["box.$default.n", "ware.a.price", "ware.d.price"].map(read)).toEqual([9, 9, 9]);
});

const D = "define ware.d {\n  price = 2\n}\n";
const D_FROM_A = "override ware.d {\n  price = ware.a.price\n}\n";
const A_FROM_D = "override ware.a {\n  price = ware.d.price\n}\n";

describe.each([
  ["with no other reader", ""],
  ["with a definition that reads it too", "define box {\n  declare n = ware.a.price\n}\n"],
  ["with a `store` that reads it too", "store box = { n = ware.a.price }\n"],
])("a block that reads a changed field has the changed value, %s", (_name, box) => {
  const setUp = (text: string) => {
    const { errors, read, store } = started({ [MAIN_URI]: text + SCENE }, true);
    expect(errors).toEqual([]);
    return { read, store };
  };

  test.each([
    ["above the block that changes it", D_FROM_A + FIVE],
    ["below the block that changes it", FIVE + D_FROM_A],
    ["above it, through `_G`", throughGlobals(D_FROM_A) + FIVE],
    ["above it, as a `replace`", D_FROM_A.replace("override", "replace") + FIVE],
    ["between two blocks that change it", FIVE.replace("5", "3") + D_FROM_A + FIVE],
  ])("%s", (_case, blocks) => {
    const { read } = setUp(WARE + A + D + box + blocks);
    expect(["ware.a.price", "ware.d.price"].map(read)).toEqual([5, 5]);
  });

  test("and so have a `store` and a definition it reads", () => {
    const reading = "override ware.d {\n  price = s.v\n  declare c = ware.c.price\n}\n";
    const { read, store } = setUp(
      `${WARE}${A}${D}${box}store s = { v = ware.a.price }\n${C.replace("ware.b", "ware.a")}${reading}${FIVE}`,
    );
    expect([store("s").v, ...["ware.c.price", "ware.d.price", "ware.d.c"].map(read)]).toEqual([5, 5, 5, 5]);
  });

  test.each([
    ["the one that reads the unchanged field first", D_FROM_A + A_FROM_D, [1, 1]],
    ["the other first", A_FROM_D + D_FROM_A, [2, 2]],
    ["with the second reading through `_G`", D_FROM_A + throughGlobals(A_FROM_D), [1, 1]],
    ["with both reading through `_G`", throughGlobals(D_FROM_A + A_FROM_D), [1, 1]],
    ["with a block below that sets another field", D_FROM_A + A_FROM_D + TAG, [1, 1]],
    ["with a block below that sets the same field", D_FROM_A + A_FROM_D + FIVE, [5, 1]],
  ])("except in a circle, where two blocks keep the order they are written in: %s", (_case, blocks, expected) => {
    const { read } = setUp(WARE + A + D + box + blocks);
    expect(["ware.a.price", "ware.d.price"].map(read)).toEqual(expected);
  });
});

test.each(["ware.a.price", "_G.ware.a.price"])("a `store` that reads `%s` leaves the value of a definition below it alone", (read) => {
  const text = `${WARE}${A}${D.replace("ware.d", "ware.b")}store s = { v = ${read} }\n${C}override ware.b {\n  price = s.v\n}\n`;
  const { errors, read: valueOf, store } = started({ [MAIN_URI]: text + SCENE }, true);
  expect(errors).toEqual([]);
  expect([store("s").v, ...["ware.b.price", "ware.c.price"].map(valueOf)]).toEqual([1, 1, 1]);
});

test.for(["override", "replace"])("a played line shows the value a `%s` gives, in a definition and in a store", (keyword, context) => {
  const story = recordedScript(
    `${WARE}${A}${B}store s = { v = ware.a.price }\n${FIVE.replace("override", keyword)}\nscene start\n  Got {s.v} and {ware.b.price}.\n  fin\nend\n`,
    context,
  );
  story.ChoosePathString("start");
  expect(story.Continue()).toBe("Got 5 and 5.\n");
});

type Edit = readonly [uri: string, before: string, after: string, price: number];

function edited(texts: Record<string, string>, edits: readonly Edit[]): void {
  const current = { ...texts };
  const { compiler, compile } = programCompiler(texts);
  quietly(compile);
  let version = 1;
  for (const [uri, before, after, price] of edits) {
    const text = current[uri]!;
    const from = text.indexOf(before);
    expect(from).toBeGreaterThanOrEqual(0);
    const at = (offset: number) => {
      const lines = text.slice(0, offset).split("\n");
      return { line: lines.length - 1, character: lines.at(-1)!.length };
    };
    current[uri] = text.slice(0, from) + after + text.slice(from + before.length);
    version += 1;
    compiler.updateDocument({
      textDocument: { uri, version },
      contentChanges: [{ range: { start: at(from), end: at(from + before.length) }, text: after }],
    } as never);
    const { program } = quietly(compile);
    const fresh = programCompiler(current);
    const whole = quietly(fresh.compile).program;
    const running = runningIn(compiler, program);
    expect(running["ware"]!["b"].price, `${before} -> ${after}`).toBe(price);
    expect(running).toEqual(runningIn(fresh.compiler, whole));
    expect([errorsOf(program), warningsOf(program)]).toEqual([errorsOf(whole), warningsOf(whole)]);
    expect(program.context).toEqual(whole.context);
  }
}

describe("each edit matches a cold compile", () => {
  const edits = (block: string, reader: string, target: string): Edit[] => [
    [block, "price = 5", "price = 6", 6],
    [MAIN_URI, "Hello.", "Hello again.", 6],
    [target, "price = 1", "price = 2", 6],
    [block, "override ware.a", "replace ware.a", 6],
    [block, "replace ware.a", "override ware.b", 6],
    [block, "override ware.b", "override ware", 2],
    [block, "override ware", "override ware.a", 6],
    [reader, "price = ware.a.price", "price = 3", 3],
    [reader, "price = 3", "price = ware.a.price", 6],
    [block, "override ware.a {\n  price = 6\n}\n", "", 2],
    [block, "", FIVE, 5],
  ];

  test("in one file", () => {
    edited({ [MAIN_URI]: WARE + A + B + FIVE + SCENE }, edits(MAIN_URI, MAIN_URI, MAIN_URI));
  });

  test("with the `override` in another file", () => {
    edited({ [MAIN_URI]: WARE + A + B + SCENE, [OTHER_URI]: FIVE }, edits(OTHER_URI, MAIN_URI, MAIN_URI));
  });

  test("with the reader and the `override` in another file", () => {
    edited({ [MAIN_URI]: WARE + A + SCENE, [OTHER_URI]: FIVE + B }, edits(OTHER_URI, OTHER_URI, MAIN_URI));
  });
});
