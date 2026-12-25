import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { ProgramResolver } from "../../src/program/ProgramResolver";
import { describeRoot, errorsOf, MAIN_URI, programCompiler, programSession, recordedScript } from "../program/programHarness";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const WARE = "define ware {\n  price = 1\n}\n";
const FIVE = "override ware {\n  price = 5\n}\n";
const LOADING = "override game {\n  loading = { percent = 5 }\n}\n";

const LAMP = "define ware {\n  price = 0\n}\ndefine ware.lamp {\n  price = 1\n}\n";

const CUT = "function cut(t, price)\n  local u = t\n  u.price = price\n  return price\nend\n";

const valueOf = ({ chunkStore }: SparkdownCompiler, name: string) =>
  (chunkStore!.declarationVm!.global(name) as { value?: any } | undefined)?.value;

const read = (compiler: SparkdownCompiler, path: string) => {
  const [name, ...fields] = path.split(".");
  return fields.reduce((value, field) => value?.[field], valueOf(compiler, name!));
};

const setUp = (text: string, paths: readonly string[]) => {
  const { compiler, compile } = programCompiler({ [MAIN_URI]: text + SCENE }, { seedBuiltinsIntoStory: true });
  expect(errorsOf(compile().program)).toEqual([]);
  return paths.map((path) => read(compiler, path));
};

describe("a block below a call that changes its definition indirectly keeps its value", () => {
  test.each([
    ["`rawset` a table holds", `store tools = { set = rawset }\nstore done = tools.set(game, "loading", math.abs)\n${LOADING}`, "game.loading.percent"],
    ["`rawset` handed to a function", `function apply(f, t)\n  f(t, "loading", math.abs)\n  return 1\nend\nstore done = apply(rawset, game)\n${LOADING}`, "game.loading.percent"],
    ["a local that holds the parameter", `${CUT}${WARE}store done = cut(ware, 2)\n${FIVE}`, "ware.price"],
    ["a function a table holds", `function discount(t)\n  t.price = 2\n  return 1\nend\nstore fns = { d = discount }\n${WARE}store done = fns.d(ware)\n${FIVE}`, "ware.price"],
    ["a function handed to another", `function discount(t)\n  t.price = 2\n  return 1\nend\nfunction apply(fn, t)\n  return fn(t)\nend\n${WARE}store done = apply(discount, ware)\n${FIVE}`, "ware.price"],
    ["a method that sets `self`", `define ware {\n  price = 1\n  set_price(p)\n    self.price = p\n    return p\n  end\n}\nstore done = ware:set_price(2)\n${FIVE}`, "ware.price"],
    ["the table of globals", `function set_ware()\n  _G["ware"].price = 2\n  return ware.price\nend\n${WARE}store done = set_ware()\n${FIVE}`, "ware.price"],
    ["a call that returns the definition", `function get_ware()\n  return ware\nend\n${WARE}store done = rawset(get_ware(), "price", 2)\n${FIVE}`, "ware.price"],
  ])("through %s", (_name, text, path) => {
    expect(setUp(text, [path])).toEqual([5]);
  });
});

describe("a block is applied again at its own place among the calls", () => {
  const SEVEN = "override ware {\n  price = 7\n}\n";

  test.each([
    ["a call below the block changes the definition after it", `store a = cut(ware, 2)\n${FIVE}store b = cut(ware, 3)\n`, 3],
    ["the block is below both calls", `store a = cut(ware, 2)\nstore b = cut(ware, 3)\n${FIVE}`, 5],
    ["each of two blocks is below a call", `store a = cut(ware, 2)\n${FIVE}store b = cut(ware, 3)\n${SEVEN}`, 7],
    ["two blocks are below the call", `store a = cut(ware, 2)\n${FIVE}${SEVEN}`, 7],
    ["the call is below both blocks", `${FIVE}${SEVEN}store a = cut(ware, 2)\n`, 2],
  ])("%s", (_name, text, expected) => {
    expect(setUp(CUT + WARE + text, ["ware.price"])).toEqual([expected]);
  });

  test("a variable between the call and the block reads the block's value", () => {
    expect(setUp(`${CUT}${WARE}store a = cut(ware, 2)\nstore seen = ware.price + 0\n${FIVE}`, ["seen", "ware.price"])).toEqual([5, 5]);
  });

  test("a variable between two calls above the block reads the block's value", () => {
    const text = `${CUT}${WARE}store a = cut(ware, 2)\nstore seen = ware.price + 0\nstore b = cut(ware, 3)\n${FIVE}`;
    expect(setUp(text, ["seen", "ware.price"])).toEqual([5, 5]);
  });
});

describe("what the call leaves in the definition", () => {
  const ADD = "function add(t)\n  local u = t\n  u.price = 2\n  u.stock = 9\n  return 1\nend\n";

  test("stays beside an `override`", () => {
    expect(setUp(`${ADD}${WARE}store done = add(ware)\n${FIVE}`, ["ware"])).toEqual([{ price: 5, stock: 9 }]);
  });

  test("is cleared by a `replace`", () => {
    expect(setUp(`${ADD}${LAMP}store done = add(ware.lamp)\nreplace ware.lamp {\n  price = 5\n}\n`, ["ware.lamp"])).toEqual([{ price: 5 }]);
  });
});

test.for(["override", "replace"])("a method of a block that is applied again runs, with `%s`", (keyword, context) => {
  const block = `${keyword} ware.lamp {\n  price = 5\n  twice()\n    return self.price * 2\n  end\n}\n`;
  const story = recordedScript(
    `${CUT}${LAMP}store done = cut(ware.lamp, 2)\n${block}\nscene start\n  Twice {ware.lamp:twice()}.\n  fin\nend\n`,
    context,
  );
  story.ChoosePathString("start");
  expect(story.Continue()).toBe("Twice 10.\n");
});

describe("a table of the definition a call returned", () => {
  const SIZE = "define ware {\n  price = 0\n}\ndefine ware.lamp {\n  price = 1\n  size = { w = 1, h = 3 }\n}\n";
  const TAKE = "function take(t)\n  local u = t\n  u.price = 2\n  return u.size\nend\n";
  const GROW = "function grow()\n  size.w = 8\n  return ware.lamp.size.w\nend\n";

  test.each([
    ["override", "size = { w = 2 }"],
    ["replace", "size = { w = 2, h = 3 }"],
    ["override", "size = held"],
    ["override", "size = { w = 2 }\n  twice()\n    return 2\n  end"],
  ])("is still the definition's after an `%s` that sets `%s` is applied again", (keyword, size) => {
    const text = `store held = { w = 2 }\n${TAKE}${GROW}${SIZE}store size = take(ware.lamp)\n${keyword} ware.lamp {\n  price = 5\n  ${size}\n}\nstore grown = grow()\n`;
    expect(setUp(text, ["ware.lamp.price", "size", "grown"])).toEqual([5, { w: 8, h: 3 }, 8]);
  });
});

describe("a table a block sets", () => {
  test.each([
    ["to a variable's table is the variable's again after the call copies it", "u.stock = table.clone(u.stock)", "stock = shelf", [8]],
    ["to a list is the block's again after the call adds to it", "table.insert(u.stock, 4)", "stock = { 1, 2 }", [1, 2]],
    ["to a list is the block's again after the call changes one of its values", "u.stock[1] = 4", "stock = { 1, 2 }", [1, 2]],
    ["is the block's again after the call replaces it with a number", "u.stock = 4", "stock = { n = 1 }", { n: 1 }],
  ])("%s", (_name, change, field, expected) => {
    const text = `function touch(t)\n  local u = t\n  ${change}\n  return 1\nend\nfunction fill()\n  shelf[1] = 8\n  return 1\nend\nstore shelf = { 1 }\ndefine ware {\n  stock = { 0 }\n}\nstore done = touch(ware)\noverride ware {\n  ${field}\n}\nstore filled = fill()\n`;
    expect(setUp(text, ["ware.stock"])).toEqual([expected]);
  });
});

test.each(["1", "touch(ware)"])("an `override` that sets a record to a variable's record copies it, below `%s`", (value) => {
  const text = `function touch(t)\n  local u = t\n  u.stock = table.clone(u.stock)\n  return 1\nend\nfunction fill()\n  shelf.n = 8\n  return 1\nend\nstore shelf = { n = 1 }\ndefine ware {\n  stock = { n = 0 }\n}\nstore done = ${value}\noverride ware {\n  stock = shelf\n}\nstore filled = fill()\n`;
  expect(setUp(text, ["ware.stock", "shelf"])).toEqual([{ n: 1 }, { n: 8 }]);
});

test("a block that is applied again is prepared once", () => {
  const preparedOf = (value: string) => {
    const { compiler, compile } = programCompiler({ [MAIN_URI]: `${CUT}${WARE}store done = ${value}\n${FIVE}${SCENE}` });
    compile();
    return (compiler as unknown as { programResolver: ProgramResolver }).programResolver.passesLastResolve.initialized;
  };
  expect(preparedOf("cut(ware, 2)")).toBe(preparedOf("2"));
});

test("a block whose value raises an error reports it once", () => {
  const { compile } = programCompiler(
    { [MAIN_URI]: `${CUT}${WARE}store none = {}\nstore done = cut(ware, 2)\noverride ware {\n  price = none.a.b\n}\n${SCENE}` },
    { seedBuiltinsIntoStory: true },
  );
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    expect(errorsOf(compile().program)).toHaveLength(1);
  } finally {
    console.warn = warn;
    console.error = error;
  }
});

test("each edit of a method of a block that is applied again matches a cold compile", () => {
  const block = "override ware {\n  price = 5\n  twice()\n    local n = self.price\n    return n * 2\n  end\n}\n";
  const s = programSession(`${CUT}${WARE}store done = cut(ware, 2)\n${block}store after = ware:twice()\n${SCENE}`);
  const afterEdit = (before: string, after: string) => {
    const root = s.edit(before, after);
    expect(describeRoot(root)).toEqual(describeRoot(programSession(s.text).root));
    return read(s.compiler, "after");
  };
  expect(read(s.compiler, "after")).toBe(10);
  expect(afterEdit("n * 2", "n * 3")).toBe(15);
  expect(afterEdit("Hello.", "Hello again.")).toBe(15);
  expect(afterEdit("function cut", "\nfunction cut")).toBe(15);
  expect(afterEdit("store done = cut(ware, 2)\n", "")).toBe(15);
  expect(afterEdit("override ware", "store done = cut(ware, 2)\noverride ware")).toBe(15);
});

test("each edit of a call and the block below it matches a cold compile", () => {
  let text = `${CUT}${WARE}store done = cut(ware, 2)\n${FIVE}store after = ware.price + 0\n${SCENE}`;
  const { compiler, compile } = programCompiler({ [MAIN_URI]: text });
  compile();
  let version = 1;
  const edits: [before: string, after: string, price: number][] = [
    ["price = 5", "price = 6", 6],
    ["Hello.", "Hello again.", 6],
    ["u.price = price", "u.other = price", 6],
    ["u.other = price", "u.price = price", 6],
    ["store after", "store again = cut(ware, 3)\nstore after", 3],
    ["store again = cut(ware, 3)\n", "", 6],
    ["override ware", "override wares", 2],
    ["override wares", "override ware", 6],
    ["store done = cut(ware, 2)\n", "", 6],
  ];
  for (const [before, after, price] of edits) {
    const from = text.indexOf(before);
    const at = (offset: number) => {
      const lines = text.slice(0, offset).split("\n");
      return { line: lines.length - 1, character: lines.at(-1)!.length };
    };
    const range = { start: at(from), end: at(from + before.length) };
    text = text.slice(0, from) + after + text.slice(from + before.length);
    version += 1;
    compiler.updateDocument({ textDocument: { uri: MAIN_URI, version }, contentChanges: [{ range, text: after }] } as never);
    const { program } = compile();
    const fresh = programCompiler({ [MAIN_URI]: text });
    const whole = fresh.compile().program;
    expect(read(compiler, "ware.price"), `${before} -> ${after}`).toBe(price);
    expect(["ware", "after"].map((name) => read(compiler, name))).toEqual(["ware", "after"].map((name) => read(fresh.compiler, name)));
    expect(errorsOf(program)).toEqual(errorsOf(whole));
    expect(program.context).toEqual(whole.context);
  }
});

test("a save of a new story holds what it holds with no call above the block", (context) => {
  const savedOf = (call: string) => {
    const story = recordedScript(`${CUT}${WARE}store done = ${call}\n${FIVE}${SCENE}`, context);
    story.ChoosePathString("start");
    story.Continue();
    return JSON.parse(story.state.toJson()).variablesState;
  };
  expect(savedOf("cut(ware, 2)")).toEqual(savedOf("2"));
});
