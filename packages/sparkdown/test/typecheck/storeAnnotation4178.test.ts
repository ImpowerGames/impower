import { afterEach, describe, expect, test, vi } from "vitest";
import { AnalysisSession, currentCheckerDiagnostics, disposeAnalyses, newCompiler, URI } from "../analysis-backend/analysisSession";
import { compileTyped } from "./compiledTypes";

vi.setConfig({ testTimeout: 60000 });
afterEach(disposeAnalyses);

const OTHER_URI = "inmemory:///other.sd";
const HEADER_LINES = 3;

const script = (mode: string, body: string) => `---\ntypecheck: ${mode}\n---\n${body}`;
const scene = (...lines: string[]) => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}  Hello.\nend\n`;

async function typeWarnings(body: string, mode = "strict", others: Record<string, string> = {}): Promise<string[]> {
  const { program } = await compileTyped(newCompiler({ [URI]: script(mode, body), ...others }), URI);
  return (program.diagnostics?.[URI] ?? [])
    .filter(({ origin }) => origin === "types")
    .map(({ range: { start, end }, message }) => {
      const text = typeof message === "string" ? message : message.value;
      return `${start.line - HEADER_LINES}:${start.character}-${end.character} ${text}`;
    });
}

const mismatch = (at: string, expected: string, got: string) => `${at} Expected this to be '${expected}', but got '${got}'`;

describe("a store's value is checked against its annotation as a local's is", () => {
  test.each([
    ["a string for a number", 'x: number = "ten"', [mismatch("0:18-23", "number", "string")]],
    ["a field of a table", 'p: { hp: number } = { hp = "x" }', [mismatch("0:27-30", "number", "string")]],
    ["a matching value", "x: number = 10", []],
    ["a matching table", "p: { hp: number? } = { hp = 1 }", []],
    ["an empty list", "l: { string } = {}", []],
    ["a function typed by its annotation", "f: (number) -> number = function(a) return a + 1 end", []],
    ["any", "x: any = 1", []],
    ["a union", "x: number | string = 1", []],
    ["no value", "x: number", []],
    ["a type nothing declares", "x: Nope = 1", ["0:9-13 Unknown type 'Nope'"]],
  ])("%s", async (_name, declaration, expected) => {
    const shift = (text: string, columns: number) => text.replace(/:(\d+)-(\d+)/, (_, from, to) => `:${Number(from) + columns}-${Number(to) + columns}`);
    const atStore = expected.map((text) => (declaration.startsWith("p") ? shift(text, 6) : text));
    expect(await typeWarnings(`store ${declaration}\n${scene()}`)).toEqual(atStore);
    const inScene = await typeWarnings(scene(`local ${declaration}`));
    expect(inScene).toEqual(atStore.map((text) => shift(text, 2).replace(/^0/, "1")));
  });

  test("nonstrict reports none of the mismatches, as for a local", async () => {
    const assigned = scene('x = "ten"', "local n: string = x");
    expect(await typeWarnings(`store x: number = "ten"\n${assigned}`, "nonstrict")).toEqual([]);
    expect(await typeWarnings(scene('local x: number = "ten"', 'x = "ten"', "local n: string = x"), "nonstrict")).toEqual([]);
  });
});

describe("a later assignment is checked against the annotation", () => {
  const STORE = "store x: number = 1\n";
  test.each([
    ["in a scene", STORE + scene('x = "ten"'), "2:6-11"],
    ["after a matching one", STORE + scene("x = 2", 'x = "ten"'), "3:6-11"],
    ["in a branch", `${STORE}scene start\n  Hello.\n  branch side\n    x = "ten"\n    Hello.\n`, "4:8-13"],
    ["in a function below the store", `${STORE}function f()\n  x = "ten"\nend\n${scene("f()")}`, "2:6-11"],
    ["in a function above the store", `function f()\n  x = "ten"\nend\n${STORE}${scene("f()")}`, "1:6-11"],
    ["in a scene's own function", STORE + scene("local function g()", '  x = "ten"', "end", "g()"), "3:8-13"],
  ])("%s", async (_name, body, at) => {
    expect(await typeWarnings(body)).toEqual([mismatch(at, "number", "string")]);
  });

  test("values the annotation allows are quiet", async () => {
    const stores = 'store a: any = 1\nstore u: number | string = 1\nstore o: number? = 1\nstore m: { [string]: number } = {}\n';
    const assignments = ['a = "x"', 'u = "x"', "u = 2", "o = nil", "m.hp = 1", "m = { mp = 2 }"];
    const inFunction = `function f()\n${assignments.map((line) => `  ${line}\n`).join("")}end\n`;
    expect(await typeWarnings(stores + inFunction + scene(...assignments, "f()"))).toEqual([]);
    expect(await typeWarnings(inFunction + stores + scene("f()"))).toEqual([]);
  });

  test("the annotation may name an alias written below the store, or another store's type", async () => {
    const alias = `store mood: Mood = "calm"\ntype Mood = "calm" | "angry"\n${scene('mood = "angry"', 'mood = "sad"')}`;
    expect(await typeWarnings(alias)).toEqual([mismatch("4:9-14", '"angry" | "calm"', '"sad"')]);
    const typeOf = `store b = 2\nstore a: typeof(b) = "x"\n${scene("a = 3", 'a = "y"')}`;
    expect(await typeWarnings(typeOf)).toEqual([mismatch("1:21-24", "number", "string"), mismatch("4:6-9", "number", "string")]);
  });

  const TYPE_OF_CONST = 'const base = 1\nstore a: typeof(base) = "x"\n';
  const badValue = (line: number) => mismatch(`${line}:24-27`, "number", "string");
  test.each([
    ["in a scene", TYPE_OF_CONST + scene('a = "y"'), [badValue(1), mismatch("3:6-9", "number", "string")]],
    ["in a function below the store", `${TYPE_OF_CONST}function f()\n  a = "y"\nend\n${scene()}`, [badValue(1), mismatch("3:6-9", "number", "string")]],
    [
      "in a function between the constant and the store",
      `const base = 1\nfunction f()\n  a = "y"\nend\nstore a: typeof(base) = "x"\n${scene()}`,
      [mismatch("2:6-9", "number", "string"), badValue(4)],
    ],
    ["in a function above the constant", `function f()\n  a = "y"\nend\n${TYPE_OF_CONST}${scene()}`, [mismatch("1:6-9", "number", "string"), badValue(4)]],
    [
      "in two functions above, one of them local",
      `local function g()\n  a = "y"\nend\nfunction f()\n  a = "z"\nend\n${TYPE_OF_CONST}${scene()}`,
      [mismatch("1:6-9", "number", "string"), mismatch("4:6-9", "number", "string"), badValue(7)],
    ],
    [
      "in functions above that call each other",
      `function f(n: number)\n  a = "y"\n  g()\nend\nfunction g()\n  f("q")\nend\n${TYPE_OF_CONST}${scene()}`,
      [mismatch("1:6-9", "number", "string"), mismatch("5:4-7", "number", "string"), badValue(8)],
    ],
    [
      "in functions above that call each other, for two stores of different constants",
      `function f()\n  a = "y"\n  g()\nend\nfunction g()\n  b = 5\nend\nconst one = 1\nstore a: typeof(one) = 1\nconst two = "x"\nstore b: typeof(two) = "x"\n${scene()}`,
      [mismatch("1:6-9", "number", "string"), mismatch("5:6-7", "string", "number")],
    ],
    [
      "in one function above two stores, the first reading the later constant",
      `function f()\n  a = 5\n  b = "y"\nend\nconst one = 1\nconst two = "x"\nstore a: typeof(two) = "x"\nstore b: typeof(one) = 1\n${scene()}`,
      [mismatch("1:6-7", "string", "number"), mismatch("2:6-9", "number", "string")],
    ],
    [
      "in a table's function above, when the annotation reads an annotated store",
      `const t = {}\nfunction t.go()\n  a = "y"\nend\nstore b: number = 1\nstore a: typeof(b) = 1\n${scene()}`,
      [mismatch("2:6-9", "number", "string")],
    ],
    [
      "in a function the constant's value calls, where the store is any",
      `function f(): number\n  a = "y"\n  return 1\nend\nconst base = f()\nstore a: typeof(base) = "x"\nfunction g(): string\n  return a\nend\n${scene()}`,
      [badValue(5)],
    ],
    [
      "in a function whose own type the annotation reads, where the store is any",
      `function f(): number\n  a = nil\n  return 1\nend\nstore a: typeof(f) = "x"\nstore b: typeof(f) = "x"\n${scene('b = "y"')}`,
      [
        mismatch("4:21-24", "(...any) -> number", "string"),
        mismatch("5:21-24", "(...any) -> number", "string"),
        mismatch("7:6-9", "(...any) -> number", "string"),
      ],
    ],
    [
      "through a second annotated store written below",
      `function f()\n  a = "y"\nend\nconst c = 1\nstore a: typeof(b) = 1\nstore b: typeof(c) = 1\n${scene('a = "z"')}`,
      [mismatch("1:6-9", "number", "string"), mismatch("7:6-9", "number", "string")],
    ],
    [
      "in a function above a store whose annotation reads another store",
      `function f()\n  a = "y"\nend\nfunction g(): string\n  return a\nend\nstore b = 2\nstore a: typeof(b) = 3\n${scene()}`,
      [mismatch("1:6-9", "number", "string"), mismatch("4:9-10", "string", "number")],
    ],
    [
      "through an alias of the constant's type",
      `function f()\n  a = "y"\nend\nconst base = 1\ntype Base = typeof(base)\nstore a: Base = 3\n${scene()}`,
      [mismatch("1:6-9", "number", "string")],
    ],
  ])("an annotation that reads a value: %s", async (_name, body, expected) => {
    expect(await typeWarnings(body)).toEqual(expected);
  });
});

describe("a use reads the annotation", () => {
  test.each([
    ["the annotation, not the value's type", 'x: number = "ten"', "number", "string", "number"],
    ["any", "x: any = 1", "string", undefined, undefined],
    ["a store without a value", "x: number", "number", "string", "number"],
    ["the value's type when there is no annotation", "x = 1", "number", "string", "number"],
  ])("%s", async (_name, declaration, fits, other, got) => {
    const uses = (type: string) => [
      `store ${declaration}\n${scene(`local n: ${type} = x`)}`,
      `store ${declaration}\nscene start\n  Hello.\n  branch side\n    local n: ${type} = x\n    Hello.\n`,
      `store ${declaration}\nfunction f(): ${type}\n  return x\nend\n${scene("f()")}`,
    ];
    const inUse = async (type: string) => {
      const found: string[][] = [];
      for (const body of uses(type)) found.push((await typeWarnings(body)).filter((text) => !text.startsWith("0:")));
      return found;
    };
    expect(await inUse(fits)).toEqual([[], [], []]);
    if (other && got) {
      expect(await inUse(other)).toEqual([[mismatch("2:20-21", other, got)], [mismatch("4:22-23", other, got)], [mismatch("2:9-10", other, got)]]);
    }
  });

  test("a function above the store reads the annotation", async () => {
    expect(await typeWarnings(`function f(): string\n  return x\nend\nstore x: number = 1\n${scene("f()")}`)).toEqual([
      mismatch("1:9-10", "string", "number"),
    ]);
  });

  test("a store read and assigned at once keeps its type", async () => {
    const body = `store x: string = "a"\nfunction f()\n  x = math.abs(x)\nend\n${scene("f()")}`;
    expect(await typeWarnings(body)).toEqual([mismatch("2:6-17", "string", "number"), mismatch("2:15-16", "number", "string")]);
    expect(await typeWarnings(`store x: number = -1\n${scene("x = math.abs(x)", "x = x + 1", "x += 1")}`)).toEqual([]);
  });

  test("each name of a list has its own annotation, or its value's type", async () => {
    const body = `store a: number, b = 1, "x"\n${scene('a = "q"', "local n: number = b")}`;
    expect(await typeWarnings(body)).toEqual([mismatch("2:6-9", "number", "string"), mismatch("3:20-21", "number", "string")]);
    const inFunctions = `store a: number, b = 1, "x"\nfunction f(): number\n  return b\nend\nfunction g()\n  b = 5\nend\n${scene()}`;
    expect(await typeWarnings(inFunctions)).toEqual([mismatch("2:9-10", "number", "string"), mismatch("5:6-7", "string", "number")]);
  });

  test("a store of another file is still any", async () => {
    expect(await typeWarnings(scene("local n: string = x", 'x = "ten"'), "strict", { [OTHER_URI]: "store x: number = 1\n" })).toEqual([]);
  });

  test("a store declared twice adds no type warning of its own", async () => {
    expect(await typeWarnings(`store x: number = 1\nstore x: string = "a"\n${scene()}`)).toEqual([]);
  });

  test("a store declared twice has its first annotation in a scene and in a function", async () => {
    const stores = 'store x: number = 1\nstore x: string = "a"\n';
    expect(await typeWarnings(stores + scene("local n: string = x", 'x = "b"'))).toEqual([
      mismatch("3:20-21", "string", "number"),
      mismatch("4:6-9", "number", "string"),
    ]);
    expect(await typeWarnings(`${stores}function f(): string\n  return x\nend\n${scene()}`)).toEqual([mismatch("3:9-10", "string", "number")]);
  });
});

test("an edited annotation is checked again where the store is used, as in a fresh check", async () => {
  const session = await AnalysisSession.start(
    script("strict", 'store x: number = 1\n\nscene alpha\n  x = "ten"\nend\n\nscene beta\n  local n: string = x\nend\n\nscene gamma\n  local m: string = 5\nend\n'),
  );
  const places = async (find: string, replacement: string) => {
    const step = await session.edit(find, replacement);
    expect(step.warm.diagnostics).toEqual(step.fresh.diagnostics);
    expect(step.warm.types).toEqual(step.fresh.types);
    expect(step.warm.diagnostics).toEqual(currentCheckerDiagnostics(session.state));
    const mismatches = step.warm.diagnostics[URI]!.filter((text) => text.includes(" TypeMismatch: "));
    return { at: mismatches.map((text) => text.split(" ")[0]), checked: step.checked };
  };
  expect(await places("scene gamma\n", "scene gamma\n  Hello.\n")).toEqual({ at: ["6:6-6:11", "10:20-10:21", "15:20-15:21"], checked: 0 });
  expect(await places("x: number = 1", "x: any = 1")).toEqual({ at: ["15:20-15:21"], checked: 3 });
  expect(await places("x: any = 1", "x = 1")).toEqual({ at: ["10:20-10:21", "15:20-15:21"], checked: 3 });
  expect(await places("x = 1", 'x: string = "a"')).toEqual({ at: ["15:20-15:21"], checked: 3 });
});
