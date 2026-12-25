import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { errorsOf, MAIN_URI, programCompiler } from "../program/programHarness";

const OTHER_URI = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const UNRELATED = `define pan {
  depth = 1
}
override pan {
  depth = 2
}
`;

const COUNT = "function bump()\n  total = total + 1\n  return total\nend\nstore total = 0\n";

const FILL = "function fill(t)\n  t.n = 5\n  return t.n\nend\n";

const SET = 'function set()\n  _G["total"] = 5\n  return 1\nend\nstore total = 0\n';

const RESTATED ="define game {\n  loading = { percent = 5 }\n}\n";

const valueOf = ({ chunkStore }: SparkdownCompiler, name: string) =>
  (chunkStore!.declarationVm!.global(name) as { value?: any } | undefined)?.value;

const read = (compiler: SparkdownCompiler, path: string) => {
  const [name, ...fields] = path.split(".");
  return fields.reduce((value, field) => value?.[field], valueOf(compiler, name!));
};

const setUp = (texts: Record<string, string>, paths: readonly string[]) => {
  const { compiler, compile } = programCompiler(texts, { seedBuiltinsIntoStory: true });
  expect(errorsOf(compile().program)).toEqual([]);
  return paths.map((path) => read(compiler, path));
};

const BESIDE = [
  ["no block", (text: string) => text + SCENE],
  ["an unrelated block below", (text: string) => text + UNRELATED + SCENE],
  ["an unrelated block above", (text: string) => UNRELATED + text + SCENE],
] as const;

describe.each(BESIDE)("beside %s", (_beside, script) => {
  test.each([
    ["a definition below a call that sets a variable reads the new value", `${COUNT}store rate = bump()\ndefine ware {\n  price = total\n}\n`, { "ware.price": 1, rate: 1 }],
    ["a definition above the call reads the old value", `${COUNT}define ware {\n  price = total\n}\nstore rate = bump()\n`, { "ware.price": 0, rate: 1 }],
    ["a definition between two calls reads the value between them", `${COUNT}store first = bump()\ndefine ware {\n  price = total\n}\nstore second = bump()\n`, { "ware.price": 1, second: 2 }],
    ["a definition below a call that fills a table", `${FILL}store box = { n = 0 }\nstore rate = fill(box)\nfunction held()\n  return box.n\nend\nstore seen = held()\ndefine ware {\n  price = seen\n}\n`, { "ware.price": 5 }],
    ["a definition below a value of `rawset`", `store box = { n = 0 }\nstore changed = rawset(box, "n", 5)\nstore seen = box.n + 0\ndefine ware {\n  price = seen\n}\n`, { "ware.price": 5 }],
    ["a variable below the call", `${COUNT}store rate = bump()\nstore seen = total + 0\ndefine ware {\n  price = seen\n}\n`, { "ware.price": 1, seen: 1 }],
    ["a variable above a definition that restates a built-in one", `store p = game.loading.percent + 0\n${RESTATED}`, { p: 5, "game.loading.percent": 5 }],
    ["a function's value above a definition that restates a built-in one", `function percent()\n  return game.loading.percent\nend\nstore p = percent()\n${RESTATED}`, { p: 5 }],
    ["a value that changes a built-in definition above one that restates it", `store changed = rawset(game, "loading", math.abs)\n${RESTATED}`, { "game.loading.percent": 5 }],
    ["a value that changes another table above a definition that restates a built-in one", `store box = { n = 0 }\nstore changed = rawset(box, "n", game.loading.percent)\n${RESTATED}`, { "box.n": 5 }],
    ["a function that reads the table of globals", `function find(name)\n  return _G[name].price\nend\nstore p = find("ware")\ndefine ware {\n  price = 5\n}\n`, { p: 5 }],
    ["a function that sets a variable through the table of globals", `${SET}store done = set()\ndefine ware {\n  price = total\n}\n`, { "ware.price": 5 }],
  ])("%s", (_name, text, expected) => {
    expect(setUp({ [MAIN_URI]: script(text) }, Object.keys(expected))).toEqual(Object.values(expected));
  });

  test("a definition in another file below the call", () => {
    const ware = "define ware {\n  price = total\n}\n";
    expect(setUp({ [MAIN_URI]: script(`${COUNT}store rate = bump()\n`), [OTHER_URI]: ware }, ["ware.price"])).toEqual([1]);
  });
});

describe("a block that reads a variable a call changes", () => {
  const WARE = "define ware {\n  price = 1\n}\n";
  const BLOCK = "override ware {\n  price = total\n}\n";

  test.each([
    ["above the call reads the old value", `${COUNT}${WARE}${BLOCK}store rate = bump()\n`, 0],
    ["below the call reads the new value", `${COUNT}${WARE}store rate = bump()\n${BLOCK}`, 1],
    ["between two calls reads the value between them", `${COUNT}${WARE}store rate = bump()\n${BLOCK}store again = bump()\n`, 1],
    ["above a call that sets it through the table of globals", `${SET}${WARE}${BLOCK}store done = set()\n`, 0],
    ["below a call that sets it through the table of globals", `${SET}${WARE}store done = set()\n${BLOCK}`, 5],
    ["below a value of `rawset` on the table of globals", `store total = 0\n${WARE}store done = rawset(_G, "total", 5)\n${BLOCK}`, 5],
  ])("%s", (_name, text, expected) => {
    expect(setUp({ [MAIN_URI]: text + SCENE }, ["ware.price"])).toEqual([expected]);
  });

  test("stays below the call when a variable above looks another definition up in the table of globals", () => {
    const find = "function find(name)\n  return _G[name].depth\nend\n";
    const text = `${find}${COUNT}define pan {\n  depth = 2\n}\nstore p = find("pan")\nstore rate = bump()\n${WARE}${BLOCK}`;
    expect(setUp({ [MAIN_URI]: text + SCENE }, ["p", "ware.price", "rate"])).toEqual([2, 1, 1]);
  });

  test("is applied ahead of the call when a variable above the call reads the definition, as a definition is", () => {
    const calls = `${COUNT}store p = ware.price + 0\nstore rate = bump()\n`;
    for (const text of [`${calls}define ware {\n  price = total\n}\n`, `${WARE}${calls}${BLOCK}`]) {
      expect(setUp({ [MAIN_URI]: text + SCENE }, ["p", "ware.price", "rate"])).toEqual([0, 0, 1]);
    }
  });
});

describe("a block that sets what a value above it changes", () => {
  const WARE = "define ware {\n  price = 1\n}\n";
  const FIVE = "override ware {\n  price = 5\n}\n";
  const DISCOUNT = "function discount(t, by)\n  t.price = t.price - by\n  return t.price\nend\n";

  test.each([
    ["with `rawset`", `${WARE}store done = rawset(ware, "price", 2)\n${FIVE}`, "ware.price", 5],
    ["in a function it gives the definition to", `${DISCOUNT}${WARE}store done = discount(ware, 1)\n${FIVE}`, "ware.price", 5],
    ["in a function that names the definition", `function cut()\n  ware.price = 0\n  return 1\nend\n${WARE}store done = cut()\n${FIVE}`, "ware.price", 5],
    ["in a function that hands the definition on to another", `${DISCOUNT}function sell(name, t)\n  return discount(t, 1)\nend\n${WARE}store done = sell("a", ware)\n${FIVE}`, "ware.price", 5],
    ["in a function that names the definition to another", `${DISCOUNT}function sell()\n  return discount(ware, 1)\nend\n${WARE}store done = sell()\n${FIVE}`, "ware.price", 5],
    ["in a function that calls itself", `function lower(t, n)\n  if n == 0 then\n    return 0\n  end\n  ware.price = n\n  t.price = n\n  return lower(t, n - 1) + lower(t, 0) + lower(ware, 0)\nend\n${WARE}store done = lower(ware, 2)\n${FIVE}`, "ware.price", 5],
    ["through a local that holds a parameter", `function cut(t)\n  local held = t\n  held.price = 2\n  return 1\nend\n${WARE}store done = cut(ware)\n${FIVE}`, "ware.price", 5],
    ["through a loop over a table that holds the definition", `function cut(list)\n  for _, item in ipairs(list) do\n    item.price = 2\n  end\n  return 1\nend\n${WARE}store done = cut({ ware })\n${FIVE}`, "ware.price", 5],
    ["in a function a table holds", `${DISCOUNT}store tools = { cut = discount }\n${WARE}store done = tools.cut(ware, 1)\n${FIVE}`, "ware.price", 5],
    ["in a function handed to another", `${DISCOUNT}function apply(f, t)\n  return f(t, 1)\nend\n${WARE}store done = apply(discount, ware)\n${FIVE}`, "ware.price", 5],
    ["in a method of the definition", `define ware {\n  price = 1\n  cut(by)\n    self.price = by\n    return by\n  end\n}\nstore done = ware:cut(2)\n${FIVE}`, "ware.price", 5],
    ["in a method a function calls on it", `function cut(t)\n  return t:cut(2)\nend\ndefine ware {\n  price = 1\n  cut(by)\n    self.price = by\n    return by\n  end\n}\nstore done = cut(ware)\n${FIVE}`, "ware.price", 5],
    ["in a method that is given the definition", `define tool {\n  cut(t)\n    t.price = 2\n    return 1\n  end\n}\n${WARE}store done = tool:cut(ware)\n${FIVE}`, "ware.price", 5],
    ["through the table of globals", `function cut()\n  _G["ware"].price = 2\n  return ware.price\nend\n${WARE}store done = cut()\n${FIVE}`, "ware.price", 5],
    ["through a function that returns the definition", `function held()\n  return ware\nend\n${WARE}store done = rawset(held(), "price", 2)\n${FIVE}`, "ware.price", 5],
    ["by a library function a table holds", 'store tools = { set = rawset }\nstore done = tools.set(game, "loading", math.abs)\noverride game {\n  loading = { percent = 5 }\n}\n', "game.loading.percent", 5],
    ["by a library function handed to another", 'function apply(f, t)\n  f(t, "loading", math.abs)\n  return 1\nend\nstore done = apply(rawset, game)\noverride game {\n  loading = { percent = 5 }\n}\n', "game.loading.percent", 5],
    ["in a built-in definition", 'store done = rawset(game, "loading", math.abs)\noverride game {\n  loading = { percent = 5 }\n}\n', "game.loading.percent", 5],
    ["and one above it, which the value changes", `${DISCOUNT}${WARE}${FIVE}store done = discount(ware, 1)\n`, "ware.price", 4],
  ])("%s", (_name, text, path, expected) => {
    expect(setUp({ [MAIN_URI]: text + SCENE }, [path])).toEqual([expected]);
  });

  test.each([
    ["the first asked about first", "f", "g"],
    ["the second asked about first", "g", "f"],
  ])("in functions that call each other, with %s", (_name, first, second) => {
    const mutual = `function f(a, n)
  if n > 0 then
    g(a, n - 1)
  end
  h(a)
  return 1
end
function g(b, n)
  f(b, n)
  return 1
end
function h(c)
  rawset(c, "price", 2)
  return 1
end
`;
    const pan = "define pan {\n  price = 1\n}\n";
    const text = `${mutual}${WARE}${pan}store one = ${first}(pan, 1)\nstore two = ${second}(ware, 1)\n${FIVE}override pan {\n  price = 7\n}\n`;
    expect(setUp({ [MAIN_URI]: text + SCENE }, ["ware.price", "pan.price"])).toEqual([5, 7]);
  });

  test("still reaches an instance above it whose constructor sets its own fields", () => {
    const ware = "define ware {\n  store price = 1\n  init()\n    self.cost = self.price\n  end\n}\n";
    expect(setUp({ [MAIN_URI]: `${ware}store held = new ware()\n${FIVE}${SCENE}` }, ["held.price", "held.cost"])).toEqual([5, 5]);
  });

  test.each([
    ["changes another table it is given", `function add(t, from)\n  t.n = from.price\n  return t.n\nend\n${WARE}store box = { n = 0 }\nstore done = add(box, ware)\n`],
    ["changes an instance it made", `function make()\n  local made = new ware()\n  made.cost = made.price\n  return made.cost\nend\ndefine ware {\n  store price = 1\n}\nstore done = make()\n`],
    ["changes what it loops over in another table", `function mark(list)\n  for _, item in ipairs(list) do\n    item.seen = true\n  end\n  return ware.price\nend\n${WARE}store list = { { seen = false } }\nstore done = mark(list)\n`],
    ["calls a method that changes nothing, beside one that does", `define ware {\n  price = 1\n  cut(by)\n    self.price = by\n    return by\n  end\n  cost()\n    return self.price\n  end\n}\nstore done = ware:cost()\n`],
  ])("still reaches a function that %s", (_name, text) => {
    expect(setUp({ [MAIN_URI]: `${text}${FIVE}${SCENE}` }, ["done", "ware.price"])).toEqual([5, 5]);
  });

  test("is applied ahead of the value when a variable above both reads the definition", () => {
    const text = `${WARE}store seen = ware.price + 0\nstore done = rawset(ware, "price", 2)\n${FIVE}`;
    expect(setUp({ [MAIN_URI]: text + SCENE }, ["seen", "ware.price"])).toEqual([5, 2]);
  });
});

describe("a block whose own value changes something keeps its written place, as a definition does", () => {
  const OTHER = "define other {\n  x = 1\n}\n";
  const READS = "define ware {\n  price = total\n}\n";
  const BLOCK = "override other {\n  x = bump()\n}\n";
  const DEFINITION = "define extra {\n  x = bump()\n}\n";

  const valuesOf = (text: string, paths: readonly string[]) => {
    const { compiler, compile } = programCompiler({ [MAIN_URI]: text + SCENE }, { seedBuiltinsIntoStory: true });
    expect(errorsOf(compile().program).map(([, message]) => message)).toEqual([
      "Initial value must be a number, string, boolean, or reference",
    ]);
    return paths.map((path) => read(compiler, path));
  };

  test.each([
    ["a definition below it reads the new value", (middle: string) => `${middle}${READS}`, ["ware.price"], [1]],
    ["a definition above it reads the old value", (middle: string) => `${READS}${middle}`, ["ware.price"], [0]],
    ["a variable below it reads the new value", (middle: string) => `${middle}store seen = total + 0\n`, ["seen"], [1]],
    ["a variable above it that reads the definition below it", (middle: string) => `store p = ware.price + 0\n${middle}${READS}`, ["p", "ware.price"], [0, 0]],
    [
      "a variable above it that reads a built-in definition restated below it",
      (middle: string) => `store p = game.loading.percent + 0\n${middle}define game {\n  loading = { percent = total }\n}\n`,
      ["p", "game.loading.percent"],
      [0, 1],
    ],
    [
      "a block above it reads the old value",
      (middle: string) => `define ware {\n  price = 9\n}\noverride ware {\n  price = total\n}\n${middle}`,
      ["ware.price"],
      [0],
    ],
    [
      "a block below it reads the new value",
      (middle: string) => `define ware {\n  price = 9\n}\n${middle}override ware {\n  price = total\n}\n`,
      ["ware.price"],
      [1],
    ],
  ])("%s", (_name, script, paths, expected) => {
    for (const middle of [BLOCK, DEFINITION]) {
      expect(valuesOf(COUNT + OTHER + script(middle), paths)).toEqual(expected);
    }
  });
});

describe("a value that changes something without naming what changes it", () => {
  test.each([
    ["by a library function a table holds", `store tools = { set = rawset }\nstore done = tools.set(game, "loading", math.abs)\n${RESTATED}`, "game.loading.percent", 5],
    ["by a library function it hands to another", `function apply(f, t)\n  f(t, "loading", math.abs)\n  return 1\nend\nstore done = apply(rawset, game)\n${RESTATED}`, "game.loading.percent", 5],
    ["in the table of globals, which a table holds", `store total = 0\nstore box = { env = _G }\nstore done = rawset(box.env, "total", 5)\ndefine ware {\n  price = total\n}\n`, "ware.price", 5],
  ])("%s", (_name, text, path, expected) => {
    for (const beside of ["", UNRELATED]) {
      expect(setUp({ [MAIN_URI]: text + beside + SCENE }, [path])).toEqual([expected]);
    }
  });
});

test("each edit that adds, removes or moves the only block matches a cold compile", () => {
  const paths = ["ware.price", "rate", "p", "game.loading.percent", "crate.cost"];
  const crate = "define crate {\n  cost = 1\n}\n";
  const block = "override crate {\n  cost = total\n}\n";
  let text = `store p = game.loading.percent + 0\n${COUNT}${crate}store rate = bump()\ndefine ware {\n  price = total\n}\n${RESTATED}${SCENE}`;
  const { compiler, compile } = programCompiler({ [MAIN_URI]: text });
  compile();
  let version = 1;
  const edits: [before: string, after: string, cost: number][] = [
    ["\nscene start", `${UNRELATED}\nscene start`, 1],
    [UNRELATED, "", 1],
    ["store rate", `${block}store rate`, 0],
    [block, "", 1],
    ["define ware", `${block}define ware`, 1],
    ["Hello.", "Hello again.", 1],
    ["total + 1", "total + 2", 2],
    [block, "", 1],
  ];
  for (const [before, after, cost] of edits) {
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
    const values = paths.map((path) => read(compiler, path));
    expect(values.at(-1), `${before} -> ${after}`).toBe(cost);
    expect(values).toEqual(paths.map((path) => read(fresh.compiler, path)));
    expect(errorsOf(program)).toEqual(errorsOf(whole));
    expect(program.context).toEqual(whole.context);
  }
});
