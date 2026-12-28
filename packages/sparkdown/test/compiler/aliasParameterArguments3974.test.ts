import { describe, expect, it, test } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { compileWithTypes } from "../../src/typecheck/compileWithTypes";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import {
  compileScript,
  errorsOf,
  MAIN_URI,
  programCompiler,
  recordedScript,
  storyBeats,
  warningsOf,
} from "../program/programHarness";
import { coded } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";

const fn = (type: string, generics = "") => `function g${generics}(x: ${type})\n  return x == nil\nend\n`;
const CALL = "scene start\n  is {g()}.\nend\n";
const script = (declarations: string, type: string, generics = "") => `${declarations}\n${fn(type, generics)}${CALL}`;

const messages = (entries: [number, string][]) => entries.map(([, message]) => message);
const errors = (text: string) => messages(errorsOf(compileScript(text).program));

const MISSING = "Function call to `g` requires 1 argument, but there weren't any passed to it";
const MISMATCH = "Argument count mismatch. Function expects 1 argument, but none are specified";

const ACCEPTED = [
  ["an alias of an optional type", script("type Maybe = number?", "Maybe")],
  ["an alias of a union with nil", script("type Maybe = number | nil", "Maybe")],
  ["an alias of any", script("type Maybe = any", "Maybe")],
  ["an alias of an alias", script("type Maybe = number?\ntype Maybe2 = Maybe", "Maybe2")],
  ["an exported alias of the same file", script("export type Maybe = number?", "Maybe")],
  ["an alias declared after the function", `${fn("Maybe")}type Maybe = number?\n${CALL}`],
  ["an alias in a union", script("type Maybe = number?", "string | Maybe")],
  ["a recursive alias that admits nil", script("type List = { next: List } | nil", "List")],
  ["a generic alias that adds nil", script("type Opt<T> = T?", "Opt<number>")],
  ["a generic alias given a type that admits nil", script("type Id<T> = T", "Id<number?>")],
  ["a generic alias whose default admits nil", script("type Id<T = nil> = T", "Id<>")],
  ["the first of two aliases with one name", script("type D = number?\ntype D = number", "D")],
  ["typeof of a store annotated with an optional type", script("store v: number? = nil", "typeof(v)")],
  ["typeof of a store annotated with an alias", script("type Maybe = number?\nstore v: Maybe = 1", "typeof(v)")],
  ["typeof of a store that starts as nil", script("store v = nil", "typeof(v)")],
  ["typeof of the nil in a list of stores", script("store a, v = 1, nil", "typeof(v)")],
  ["typeof of a const annotated with an optional type", script("const v: number? = nil", "typeof(v)")],
  ["an alias of typeof", script("store v: number? = nil\ntype T = typeof(v)", "T")],
  ["typeof of nil", script("", "typeof(nil)")],
  ["typeof of a cast to an optional type", script("store v = 1", "typeof(v :: number?)")],
  ["a type function that adds nil", script("type function opt(t)\n  return types.optional(t)\nend", "opt<number>")],
  ["a property type that admits nil", script("", 'index<{ k: number? }, "k">')],
  ["an alias marked with &", script("& type Maybe = number?", "Maybe")],
  ["an exported alias marked with &", script("& export type Maybe = number?", "Maybe")],
  ["the second alias of a line marked with &", script("& type A = number?; type Maybe = A", "Maybe")],
  ["a type function marked with &", script("& type function opt()\n  return types.optional(types.number)\nend", "opt<>")],
  ["typeof of a store marked with &", script("& store v: number? = 1", "typeof(v)")],
  ["typeof of a const marked with &", script("& const v: number? = 1", "typeof(v)")],
  ["typeof of the second store of a line marked with &", script("& store a = 1; store v: number? = 1", "typeof(v)")],
  ["typeof of a store that starts as nil or a number", script("store v = if true then nil else 2", "typeof(v)")],
] as const;

const REFUSED = [
  ["an alias of a plain type", script("type Num = number", "Num")],
  ["an alias of an alias of a plain type", script("type Num = number\ntype Num2 = Num", "Num2")],
  ["an alias of a table with an optional property", script("type T = { a: number? }", "T")],
  ["an alias of a function that takes an optional type", script("type F = (number?) -> nil", "F")],
  ["an alias of string literals", script('type S = "a" | "b"', "S")],
  ["a generic alias given a plain type", script("type Id<T> = T", "Id<number>")],
  ["a type parameter named like an alias", script("type T = number?", "T", "<T>")],
  ["the first of two aliases with one name", script("type D = number\ntype D = number?", "D")],
  ["typeof of a store annotated with a plain type", script("store v: number = 1", "typeof(v)")],
  ["typeof of a store that starts as a number", script("store v = 1", "typeof(v)")],
  ["typeof of the number in a list of stores", script("store a, v = nil, 1", "typeof(v)")],
  ["typeof of a function", script("function f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a table", script("", "typeof({ a = 1 })")],
  ["an alias of a plain type marked with &", script("& type Num = number", "Num")],
  ["an exported alias of a plain type", script("export type Num = number", "Num")],
  ["an exported alias of a plain type marked with &", script("& export type Num = number", "Num")],
  ["the second alias of a line marked with & that is a plain type", script("& type A = number; type Num = A", "Num")],
  ["typeof of a plain store marked with &", script("& store v: number = 1", "typeof(v)")],
  ["typeof of a store marked with & that starts as a number", script("& store v = 1", "typeof(v)")],
  ["typeof of a plain const marked with &", script("& const v: number = 1", "typeof(v)")],
  ["typeof of a function marked with &", script("& function f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a function under an attribute", script("@native\nfunction f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a function after an attribute on its line", script("@native function f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a function under @checked", script("@checked\nfunction f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a function under two attributes", script("@native\n@checked\nfunction f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a function under a list of attributes", script("@[native, checked]\nfunction f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a function with an attribute marked with &", script("& @native function f()\n  return 1\nend", "typeof(f)")],
  ["typeof of a store that starts as a negative number", script("store v = -1", "typeof(v)")],
  ["typeof of a const that is a negative number", script("const v = -1", "typeof(v)")],
  ["typeof of a store that starts as a negated constant", script("store v = not true", "typeof(v)")],
  ["typeof of a store that starts as a sum", script("store v = -(1 + 2) * 3", "typeof(v)")],
  ["typeof of a store that starts as joined strings", script("store v = 'a' .. 'b'", "typeof(v)")],
  ["typeof of a store that starts as a comparison", script("store v = 1 < 2", "typeof(v)")],
  ["typeof of a store that starts as either of two numbers", script("store v = if true then 1 else 2", "typeof(v)")],
] as const;

describe("a call may leave out an argument whose type is reached through an alias or typeof and admits nil (I-3974)", () => {
  test.for(ACCEPTED)("%s", ([, text]) => {
    expect(errors(text)).toEqual([]);
  });

  test.for(REFUSED)("%s still has to be passed", ([, text]) => {
    expect(errors(text)).toEqual([MISSING]);
  });

  it("an argument whose type nothing declares still has to be passed", () => {
    expect(errors(script("", "Missing"))).toEqual([MISSING]);
  });

  test.for([
    ["alias", "type Maybe = number?", "Maybe"],
    ["typeof", "store v: number? = 1", "typeof(v)"],
  ] as const)("the parameter left out is nil (%s)", ([, declarations, type], context) => {
    const played = storyBeats(recordedScript(script(declarations, type), context));
    expect(played.errors).toEqual([]);
    expect(played.beats.map((beat) => beat.text)).toEqual(["is true.\n"]);
  });

  it("still reports an argument too many", () => {
    expect(errors(`type Maybe = number?\n${fn("Maybe")}scene start\n  is {g(1, 2)}.\nend\n`)).toEqual([
      "Function call to `g` requires 1 argument, but got 2",
    ]);
  });

  test.for([
    ["type Maybe = number?", []],
    ["type Maybe = number", [expect.stringContaining("`two` requires 1 argument")]],
  ] as const)("a divert to a scene whose parameter's alias is `%s`", ([alias, expected]) => {
    const text = `${alias}\nscene start\n  -> two\nend\nscene two(x: Maybe)\n  Hello.\n  fin\nend\n`;
    expect(errors(text)).toEqual(expected);
  });

  it("agrees with Luau's checker in strict mode", async () => {
    const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });
    const verdicts = async (cases: readonly (readonly [string, string])[]) => {
      const refused: string[] = [];
      for (const [name, text] of cases) {
        const { compiler } = programCompiler({ [MAIN_URI]: `---\ntypecheck: strict\n---\n${text.replace("is {g()}.", "& local h = g\n  & h()")}` });
        const { program } = await compileWithTypes(compiler, { textDocument: { uri: MAIN_URI } }, checks);
        if (messages(warningsOf(program)).includes(MISMATCH)) refused.push(name);
      }
      return refused;
    };
    try {
      expect(await verdicts(ACCEPTED)).toEqual([]);
      expect(await verdicts(REFUSED)).toEqual(REFUSED.map(([name]) => name));
    } finally {
      await checks.dispose();
    }
  }, 240_000);
});

const ordersOf = <T,>(items: readonly T[]): T[][] =>
  items.length < 2 ? [[...items]] : items.flatMap((item, i) => ordersOf(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]));

describe("aliases that refer to each other are read alike in every order (I-3974)", () => {
  test.for([
    ["two, one of them with nil", { A: "B | nil", B: "A" }, 0],
    ["three, one of them with nil", { A: "B", B: "C | nil", C: "A" }, 0],
    ["two that name only each other", { A: "B", B: "A" }, 0],
    ["two that end in a plain type", { A: "Plain<B>", B: "A" }, 2],
    ["three that end in a plain type", { A: "B", B: "Plain<C>", C: "A" }, 3],
  ] as const)("%s", ([, aliases, required]) => {
    const names = Object.keys(aliases);
    const declarations = Object.entries(aliases).map(([name, type]) => `type ${name} = ${type}`);
    const expected = required
      ? [`Function call to \`g\` requires ${required} arguments, but there weren't any passed to it`]
      : [];
    for (const declared of ordersOf(declarations)) {
      for (const order of ordersOf(names)) {
        const parameters = order.map((name) => `${name.toLowerCase()}: ${name}`).join(", ");
        const text = `type Plain<T> = number\n${declared.join("\n")}\nfunction g(${parameters})\n  return true\nend\n${CALL}`;
        expect(errors(text), text).toEqual(expected);
      }
    }
  });
});

describe("a declaration misplaced in a scene does not hide the file's own (I-3974)", () => {
  const TYPE = coded("declaration-inside-flow", { keyword: "type" });

  test.for([
    ["a type that admits nil in a scene", "scene other|  type Num = number?|  fin|end|type Num = number", [TYPE, MISSING]],
    ["a type that admits nil in a branch", "scene other|  branch b|    type Num = number?|    fin|  end|end|type Num = number", [TYPE, MISSING]],
    ["a plain type in a scene", "scene other|  type Num = number|  fin|end|type Num = number?", [TYPE]],
  ] as const)("%s", ([, declarations, expected]) => {
    expect(errors(script(declarations.replaceAll("|", "\n"), "Num")).sort()).toEqual([...expected].sort());
  });
});

describe("a type of another file (I-3974)", () => {
  it("is unknown to the checker, and its argument has to be passed", async () => {
    const { compiler } = programCompiler({
      [MAIN_URI]: `${fn("Maybe")}${CALL}`,
      [OTHER_URI]: "export type Maybe = number?\n",
    });
    const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });
    try {
      const { program } = await compileWithTypes(compiler, { textDocument: { uri: MAIN_URI } }, checks);
      expect(messages(errorsOf(program))).toEqual([MISSING]);
      expect(messages(warningsOf(program))).toEqual(["Unknown type 'Maybe'"]);
    } finally {
      await checks.dispose();
    }
  }, 240_000);
});

describe("an edit of the declaration alone checks the calls again (I-3974)", () => {
  const story = "scene other\n  Some story.\n  fin\nend\n";
  const around = (declaration: string, type: string) => `${declaration}\n${story}${fn(type)}${story.replace("other", "more")}${CALL}`;

  test.for([
    ["an alias", "type Maybe = number", "type Maybe = number?", "Maybe"],
    ["an alias behind an alias", "type Maybe = number\ntype Maybe2 = Maybe", "type Maybe = number?\ntype Maybe2 = Maybe", "Maybe2"],
    ["a generic alias", "type Opt<T> = T", "type Opt<T> = T?", "Opt<number>"],
    ["a default of a generic alias", "type Id<T = number> = T", "type Id<T = number?> = T", "Id<>"],
    ["the annotation of a store", "store v: number = 1", "store v: number? = 1", "typeof(v)"],
    ["the value of a store", "store v = 1", "store v = nil", "typeof(v)"],
    ["an alias marked with &", "& type Maybe = number", "& type Maybe = number?", "Maybe"],
    ["the name of an alias", "type Other = number?", "type Maybe = number?", "Maybe"],
  ] as const)("%s", ([, refused, accepted, type]) => {
    const { compiler, compile } = programCompiler({ [MAIN_URI]: around(refused, type) });
    let current = around(refused, type);
    let version = 1;
    const edit = (next: string) => {
      let from = 0;
      while (current[from] === next[from]) from++;
      let same = 0;
      while (same < Math.min(current.length, next.length) - from && current.at(-1 - same) === next.at(-1 - same)) same++;
      const document = compiler.documents.get(MAIN_URI)!;
      compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version: ++version },
        contentChanges: [
          {
            range: { start: document.positionAt(from), end: document.positionAt(current.length - same) },
            text: next.slice(from, next.length - same),
          },
        ],
      });
      current = next;
    };
    const compiled = () => {
      const warm = errorsOf(compile().program);
      expect(warm).toEqual(errorsOf(compileScript(current).program));
      return messages(warm);
    };
    expect(compiled()).toEqual([MISSING]);
    for (let i = 0; i < 2; i++) {
      edit(around(accepted, type));
      expect(compiled()).toEqual([]);
      edit(around(refused, type));
      expect(compiled()).toEqual([MISSING]);
    }
  });
});
