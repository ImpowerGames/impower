import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const WARE = `define ware {
  store price = 1
}
`;

const HELD = "store held = new ware()\n";

const TOOL = `define tool {
  inst = held
}
`;

const PRICED = `override ware {
  price = rate
}
`;

const UNRELATED = `define pan {
  depth = 1
}
override pan {
  depth = 2
}
`;

const valueOf = ({ chunkStore }: SparkdownCompiler, name: string) =>
  (chunkStore!.declarationVm!.global(name) as { value?: any } | undefined)?.value;

const started = (texts: Record<string, string>) => {
  const project = programCompiler(texts, { seedBuiltinsIntoStory: true });
  const { program } = project.compile();
  return { program, value: (name: string) => valueOf(project.compiler, name) };
};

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

const messagesOf = (program: SparkProgram) => [errorsOf(program), warningsOf(program)];

const priced = (functions: string, stores: string, blocks = PRICED) => {
  const { program, value } = started({ [MAIN_URI]: functions + WARE + stores + blocks + SCENE });
  expect(errorsOf(program)).toEqual([]);
  return value("held").price;
};

describe("an instance above a variable a function sets starts from the override that reads the variable", () => {
  test.each([
    ["the function reads nothing", "function five()\n  return 5\nend\n", `${HELD}store rate = five()\n`],
    ["the function reads a variable below the instance", "function read()\n  return base + 1\nend\n", `${HELD}store base = 4\nstore rate = read()\n`],
    [
      "the function calls another function",
      "function five()\n  return 5\nend\nfunction read()\n  return five()\nend\n",
      `${HELD}store rate = read()\n`,
    ],
    [
      "a function a variable holds is called",
      "",
      `${HELD}store base = 4\nstore read = function() return base + 1 end\nstore rate = read()\n`,
    ],
    [
      "the function fills a table of its own",
      "function sum()\n  local list = { 1 }\n  table.insert(list, 4)\n  list.n = 0\n  local total = 0\n  for _, v in ipairs(list) do\n    total += v\n  end\n  return total\nend\n",
      `${HELD}store rate = sum()\n`,
    ],
    [
      "a local of the function has the instance's name",
      "function five()\n  local held = 5\n  return held\nend\n",
      `${HELD}store rate = five()\n`,
    ],
    [
      "a parameter of the function has the instance's name",
      "function same(held)\n  return held\nend\n",
      `${HELD}store rate = same(5)\n`,
    ],
    [
      "the function formats text",
      "function five()\n  local text = `is {2 + 3}`\n  return tonumber(string.sub(text, 4))\nend\n",
      `${HELD}store rate = five()\n`,
    ],
  ])("%s", (_name, functions, stores) => {
    expect(priced(functions, stores)).toBe(5);
  });

  test("a method of a definition sets the variable", () => {
    const scale = "define scale {\n  base = 5\n  read() return self.base end\n}\n";
    expect(priced("", `${scale}${HELD}store rate = scale:read()\n`)).toBe(5);
  });

  test("the instance's kind is in a table a function returns", () => {
    const { program, value } = started({
      [MAIN_URI]: `function hold()
  return { kind = ware }
end
${WARE}store holder = hold()
store held = new holder.kind()
${TOOL}override ware {
  declare best = holder
  price = 7
}
${SCENE}`,
    });
    expect(messagesOf(program)).toEqual([[], [[6, coded("shadowed-define-type", { name: "holder" })]]]);
    expect(value("held").price).toBe(7);
  });
});

describe("a variable a function changes is read as it stands at the reader's place in the script", () => {
  const COUNT = "function bump()\n  total = total + 1\n  return total\nend\n";

  test("by a definition below the call", () => {
    const { program, value } = started({
      [MAIN_URI]: `${COUNT}store total = 0\nstore cost = ware.price + 1\nstore a = bump()\n${WARE}define tool {\n  n = total\n}\n${SCENE}`,
    });
    expect(messagesOf(program)).toEqual([[], []]);
    expect([value("cost"), value("tool").n]).toEqual([2, 1]);
  });

  test("by an override above the call", () => {
    const { value } = started({
      [MAIN_URI]: `${COUNT}${WARE}store total = 7\n${HELD}override ware {\n  price = total\n}\nstore a = bump()\n${SCENE}`,
    });
    expect([value("held").price, value("ware").price, value("a")]).toEqual([7, 7, 8]);
  });

  test("by a function below the call that sets what an override reads", () => {
    const read = `${COUNT}function read()\n  return total\nend\n`;
    expect(priced(read, `${HELD}store total = 0\nstore a = bump()\nstore rate = read()\n`)).toBe(1);
  });

  test("by a function a function returned, which keeps its own count", () => {
    const { value } = started({
      [MAIN_URI]: `function counter()
  local n = 0
  return function()
    n += 1
    return n
  end
end
${WARE}store next_id = counter()
${HELD}store first = next_id()
store rate = next_id()
${PRICED}${SCENE}`,
    });
    expect([value("first"), value("rate")]).toEqual([1, 2]);
  });
});

describe("a function whose reads cannot be named keeps its place after everything above it", () => {
  test.each([
    ["it counts in a variable", "function count_up()\n  calls = calls + 1\n  return calls + 4\nend\n", "store calls = 0\n", "count_up()"],
    ["it changes a table it is given", "function fill(t)\n  t.n = 5\n  return t.n\nend\n", "store list = {}\n", "fill(list)"],
    ["it moves values into a table it is given", "function fill(t)\n  table.move({ 5 }, 1, 1, 1, t)\n  return t[1]\nend\n", "store list = {}\n", "fill(list)"],
    [
      "it reads the table of globals, beside a local of that name in a closed block",
      "function find(name)\n  if name == nil then\n    local _G = 0\n  end\n  return _G[name].price + 4\nend\n",
      "",
      'find("held")',
    ],
    ["it reads the table of globals", "function find(name)\n  return _G[name].price + 4\nend\n", "", 'find("held")'],
    ["it inserts through a value of the library's function", "function fill(t)\n  local add = table.insert\n  add(t, 5)\n  return t[1]\nend\n", "store list = {}\n", "fill(list)"],
  ])("%s", (_name, functions, stores, call) => {
    const { program, value } = started({
      [MAIN_URI]: `${functions}${WARE}${stores}${HELD}store rate = ${call}\n${PRICED}${SCENE}`,
    });
    expect(errorsOf(program)).toEqual([]);
    expect([value("held").price, value("rate"), value("ware").price]).toEqual([1, 5, 5]);
  });
});

describe("what runs above a variable a function sets has run before it", () => {
  const valuesOf = (text: string, names: readonly string[]) => {
    const { program, value } = started({ [MAIN_URI]: text + SCENE });
    expect(errorsOf(program)).toEqual([]);
    return names.map((name) => value(name));
  };

  test("a call that fills a table the function reads", () => {
    const text = `function fill(t)
  t.n = 5
  return t.n
end
function read()
  return list.n
end
${WARE}store list = { n = 1 }
store filled = fill(list)
${HELD}store rate = read()
${PRICED}`;
    expect(valuesOf(text, ["rate", "ware", "held"]).map((value) => value.price ?? value)).toEqual([5, 5, 5]);
  });

  test.each(['rawset(list, "n", 5)', "table.insert(list, 5)", "table.move({ 5 }, 1, 1, 1, list)"])("a value of `%s`", (call) => {
    const text = `function read()
  return list.n + (list[1] or 0)
end
${WARE}store list = { n = 0 }
${HELD}store changed = ${call}
store rate = read()
${PRICED}`;
    expect(valuesOf(text, ["rate", "ware"]).map((value) => value.price ?? value)).toEqual([5, 5]);
  });

  test("calls that seed and draw random numbers", () => {
    const text = `function seed()
  math.randomseed(42)
  return 1
end
function roll()
  return math.random(1, 1000000)
end
${WARE}store seeded = seed()
store first = roll()
store rate = roll()
`;
    expect(valuesOf(text + PRICED, ["first", "rate"])).toEqual(valuesOf(text, ["first", "rate"]));
  });

  test("a variable that reads what a definition's own function changes", () => {
    const text = `function bump()
  total = total + 1
  return total
end
store total = 0
store before = total + 0
define tool {
  n = bump()
}
`;
    for (const beside of ["", UNRELATED]) {
      const { value } = started({ [MAIN_URI]: text + beside + SCENE });
      expect([value("before"), value("tool").n]).toEqual([0, 1]);
    }
  });
});

describe("a variable above the definition it reads has its value, with an unrelated block or none", () => {
  test.each([
    ["an instance", HELD + WARE + TOOL, "held", { price: 1 }],
    ["a field", `store cost = ware.price + 1\n${WARE}`, "cost", 2],
    ["an instance a function makes", `function make()\n  return new ware()\nend\nstore held = make()\n${WARE}`, "held", { price: 1 }],
    ["a definition that reads a variable", `store base = 4\nstore cost = crate.price + 1\ndefine crate {\n  price = base\n}\n`, "cost", 5],
    ["several values of one statement", `store cost, twice = ware.price + 1, ware.price * 2\n${WARE}`, "twice", 2],
  ])("%s", (_name, text, name, expected) => {
    for (const beside of ["", UNRELATED]) {
      const { program, value } = started({ [MAIN_URI]: text + beside + SCENE });
      expect(messagesOf(program)).toEqual([[], []]);
      expect(value(name)).toEqual(expected);
    }
  });

  test("whichever file holds the definition", () => {
    for (const texts of [
      { [MAIN_URI]: HELD + SCENE, [OTHER_URI]: WARE },
      { [MAIN_URI]: WARE + SCENE, [OTHER_URI]: HELD },
    ]) {
      const { program, value } = started(texts);
      expect(errorsOf(program)).toEqual([]);
      expect(value("held")).toEqual({ price: 1 });
    }
  });

  test("a definition no variable above it reads stays where it is written", () => {
    const { value } = started({
      [MAIN_URI]: `function fill(t)
  t.n = 4
  return t
end
store list = { n = 1 }
store cost = ware.price + 1
store filled = fill(list)
${WARE}define crate {
  n = list.n + 0
}
${SCENE}`,
    });
    expect([value("cost"), value("crate").n]).toEqual([2, 4]);
  });

  test("a definition that restates a built-in one, which a variable above and one below read alike", () => {
    const { program, value } = started({
      [MAIN_URI]: `store before = game.loading.percent + 0
store cost = ware.price + 1
override game {
  loading = { percent = 5 }
}
store after = game.loading.percent + 0
${WARE}${SCENE}`,
    });
    expect(errorsOf(program)).toEqual([]);
    expect([value("before"), value("cost"), value("after")]).toEqual([5, 2, 5]);
  });

  test("a variable and a definition that need each other are reported", () => {
    const { program, value } = quietly(() =>
      started({ [MAIN_URI]: `${HELD}define ware {\n  store price = 1\n  store twin = held\n}\n${SCENE}` }),
    );
    expect(errorsOf(program)).toEqual([[0, coded("starting-value-built-later", { name: "ware", store: "held" })]]);
    expect(value("held")).toBeNull();
  });
});

test("variables and overrides that need each other through a function keep the function after everything above it", () => {
  const { value } = started({
    [MAIN_URI]: `function read()
  return crate.price + 1
end
${WARE}define crate {
  store price = 6
}
override crate {
  price = cost
}
override ware {
  price = rate
}
store box = new crate()
store cost = ware.price + 1
store rate = read()
${HELD}${SCENE}`,
  });
  expect(["ware", "crate", "held", "box"].map((name) => value(name).price)).toEqual([3, 2, 3, 2]);
  expect([value("cost"), value("rate")]).toEqual([2, 3]);
});

type Edit = readonly [uri: string, before: string, after: string, held: number];

function edited(texts: Record<string, string>, edits: readonly Edit[]): void {
  const current = { ...texts };
  const { compiler, compile } = programCompiler(texts);
  quietly(compile);
  let version = 1;
  for (const [uri, before, after, held] of edits) {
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
    const values = ["held", "rate", "base", "extra", "ware"];
    expect(valueOf(compiler, "held")?.price, `${before} -> ${after}`).toBe(held);
    expect(values.map((name) => valueOf(compiler, name))).toEqual(values.map((name) => valueOf(fresh.compiler, name)));
    expect(messagesOf(program)).toEqual(messagesOf(whole));
    expect(program.context).toEqual(whole.context);
  }
}

describe("each edit of what a function reads matches a cold compile", () => {
  const FUNCTION = `function read()
  local n = 5
  local m = n * 2
  return n
end
`;
  const STORES = `${HELD}store base, extra = 3, 4
store rate = read()
`;
  const edits = (functions: string, stores: string): Edit[] => [
    [functions, "return n\n", "return base\n", 3],
    [functions, "return base\n", "return extra\n", 4],
    [functions, "n * 2", "n * 3", 4],
    [stores, "= 3, 4", "= 3, 6", 6],
    [MAIN_URI, "Hello.", "Hello again.", 6],
    [functions, "return extra\n", "return held.price + 8\n", 1],
    [functions, "return held.price + 8\n", "return n\n", 5],
    [functions, "  return n\n", "  local t = {}\n  _G.other = t\n  return n\n", 1],
    [functions, "  _G.other = t\n", "", 5],
    [functions, "function read()", "function reads()", 1],
    [functions, "function reads()", "function read()", 5],
  ];

  test("in one file", () => {
    edited({ [MAIN_URI]: FUNCTION + WARE + STORES + PRICED + SCENE }, edits(MAIN_URI, MAIN_URI));
  });

  test("with the function in another file", () => {
    edited({ [MAIN_URI]: WARE + STORES + PRICED + SCENE, [OTHER_URI]: FUNCTION }, edits(OTHER_URI, MAIN_URI));
  });
});

test("each edit of a variable above the definition it reads matches a cold compile", () => {
  edited({ [MAIN_URI]: `${HELD}${WARE}${SCENE}` }, [
    [MAIN_URI, "price = 1", "price = 2", 2],
    [MAIN_URI, "Hello.", "Hello again.", 2],
    [MAIN_URI, "\nscene start", `${UNRELATED}\nscene start`, 2],
    [MAIN_URI, UNRELATED, "", 2],
    [MAIN_URI, HELD, `store base = 6\n${HELD}`, 2],
    [MAIN_URI, "price = 2", "price = base", 6],
    [MAIN_URI, "base = 6", "base = 7", 7],
  ]);
});
