import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { checkLuau, describeDiagnostic } from "./typecheckTestHarness";
import { testCompiler } from "../engineUnderTest";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { compileTyped } from "../typecheck/compiledTypes";

function annotationsOf(text: string, word: string) {
  const uri = "inmemory:///main.sd";
  const registry = new SparkdownDocumentRegistry(["semantics", "references"]);
  registry.add({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const annotations = registry.annotations(uri) as Record<string, any>;
  const occurrences: Record<string, unknown>[] = [];
  for (const match of text.matchAll(new RegExp(`(?<![A-Za-z0-9_])${word}(?![A-Za-z0-9_])`, "g"))) {
    const at = match.index!;
    const found: Record<string, unknown> = {};
    for (const key of ["semantics", "references"]) {
      const iter = annotations[key]!.iter(0);
      while (iter.value) {
        if (iter.from === at && iter.to === at + word.length) found[key] = iter.value.type;
        iter.next();
      }
    }
    occurrences.push(found);
  }
  return occurrences;
}

function compiled(files: Array<{ uri: string; text: string }>, context: RecordingContext) {
  const { story, program } = recordedStory(
    new Map(files.map((f): [string, string] => [f.uri.slice("inmemory:///".length), f.text])),
    "story",
    context,
  );
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const diagnostics of Object.values(program.program.diagnostics ?? {})) {
    for (const d of diagnostics) {
      const raw = (d as any).message;
      const message = typeof raw === "string" ? raw : (raw?.value ?? JSON.stringify(d));
      if ((d as any).severity === 1) errors.push(message);
      else if ((d as any).severity === 2) warnings.push(message);
    }
  }
  return { story, errors, warnings };
}

function run(files: Array<{ uri: string; text: string }>, context: RecordingContext) {
  const { story, errors, warnings } = compiled(files, context);
  const recorded: unknown[] = [];
  story.BindExternalFunction("harness_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  story.ContinueMaximally();
  return { errors, warnings, recorded };
}

describe("type function declaration", () => {
  test.each([
    ["an untyped parameter", `type function F(t)\n    return t\nend\nlocal x = 1\n`],
    ["a typed parameter and return type", `type function F(t: type): type\n    return t\nend\nlocal x = 1\n`],
    ["a type alias after it", `type function F(t)\n    return t\nend\ntype C = { a: number }\n`],
    ["export", `export type function F(t)\n    return t\nend\nlocal x = 1\n`],
    ["a one-line body holding a function", `type function F(t) local function g() return t end return g() end\nlocal x = 1\n`],
    ["a nested block", `type function F(t)\n    if t:is("number") then\n        return t\n    end\n    return t\nend\nlocal x = 1\n`],
  ])("reads the whole declaration with %s", (_, source) => {
    expect(checkLuau(source).syntaxDiagnostics).toEqual([]);
  });

  test("code after it in a run file stays in the file's function", (context) => {
    const { errors, warnings, recorded } = run([
      { uri: "inmemory:///main.sd", text: `external harness_record(v)\n\nscene start\n  run "helpers"\n  done\nend\n` },
      {
        uri: "inmemory:///helpers.luau",
        text: `local a = 5\nharness_record(a)\ntype function F(t)\n    return t\nend\nharness_record(a)\n`,
      },
    ], context);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(recorded).toEqual([5, 5]);
  });

  test("code after it in a script function stays in that function", (context) => {
    const { errors, warnings, recorded } = run([
      {
        uri: "inmemory:///main.sd",
        text: `external harness_record(v)

scene start
  & f()
  & harness_record(3)
  done
end

function f()
  local a = 1
  harness_record(a)
  type function F(t)
    return t
  end
  harness_record(a + 1)
end
`,
      },
    ], context);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(recorded).toEqual([1, 2, 3]);
  });

  test("the compiler does not resolve its parameters after its end", (context) => {
    const { warnings } = compiled([
      {
        uri: "inmemory:///main.sd",
        text: `external harness_record(v)
& f()
done

function f()
  type function F(t)
    return t
  end
  harness_record(t)
end
`,
      },
    ], context);
    expect(warnings).toEqual(["Cannot find variable named `t`", "Variable 't' shadows a global variable used at line 9"]);
  });

  test("the editor does not bind its parameters after its end", () => {
    const script = (parameter: string) => `function f()
  type function F(${parameter})
    return ${parameter}
  end
  return t
end
`;
    const control = annotationsOf(script("p"), "t").at(-1);
    expect(control).toHaveProperty("references");
    expect(annotationsOf(script("t"), "t").at(-1)).toEqual(control);
  });

  test("editing around it leaves the names after it as a cold parse reads them", () => {
    const filler = (name: string) =>
      Array.from({ length: 40 }, (_, i) => `  local ${name}${i} = ${i}`).join("\n");
    let text = `function raise()
${filler("v")}
  type function Wrap(mat)
    local strin = mat
    return strin
  end
${filler("w")}
  local a = math.floor(2.5)
  local b = string.len("a")
  return a + b
end
`;
    const uri = "inmemory:///main.sd";
    const incremental = new SparkdownDocumentRegistry(["semantics"]);
    incremental.add({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const semanticsAfterEnd = (registry: SparkdownDocumentRegistry) => {
      const out: string[] = [];
      const iter = (registry.annotations(uri) as Record<string, any>)["semantics"]!.iter(text.indexOf("local a = "));
      while (iter.value) {
        out.push(`${iter.from}-${iter.to} ${JSON.stringify(iter.value.type)}`);
        iter.next();
      }
      return out;
    };
    const position = (offset: number) => {
      const before = text.slice(0, offset);
      return { line: before.split("\n").length - 1, character: offset - (before.lastIndexOf("\n") + 1) };
    };
    const edits: [string, number, string][] = [
      ["  local v3 = 3", "  local v3 = ".length, "1"],
      ["  type function Wrap(mat)", "  type function".length, " "],
      ["Wrap(mat)", "Wrap(mat".length, "h"],
      ["    local strin = mat", "    local strin".length, "g"],
      ["  local w5 = 5", "  local w5 = ".length, "1"],
    ];
    let version = 2;
    for (const [line, column, inserted] of edits) {
      const offset = text.indexOf(line) + column;
      incremental.update({
        textDocument: { uri, version: version++ },
        contentChanges: [{ range: { start: position(offset), end: position(offset) }, text: inserted }],
      });
      text = text.slice(0, offset) + inserted + text.slice(offset);
      const cold = new SparkdownDocumentRegistry(["semantics"]);
      cold.add({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
      expect(semanticsAfterEnd(incremental), `after the edit to ${JSON.stringify(line)}`).toEqual(semanticsAfterEnd(cold));
    }
  });

  test("its parameters and locals do not shadow names in the enclosing scope", () => {
    const script = (parameter: string, local: string) => `function raise()
  type function Wrap(${parameter})
    local ${local} = ${parameter}
    return ${local}
  end
  local a = math.floor(2.5)
  local b = string.len("a")
  return a + b
end
`;
    const shadowing = script("math", "string");
    const control = script("p", "q");
    expect(annotationsOf(shadowing, "math").at(-1)).toEqual(annotationsOf(control, "math").at(-1));
    expect(annotationsOf(shadowing, "string").at(-1)).toEqual(annotationsOf(control, "string").at(-1));
  });

  test("its parameters are declared under its own name", () => {
    const [outer, inner] = annotationsOf(
      `function raise(t)
  type function F(t)
    return t
  end
  return t
end
`,
      "t",
    );
    expect((outer!["references"] as any).symbolIds).toEqual(["raise.t"]);
    expect((inner!["references"] as any).symbolIds).toEqual(["F.t"]);
  });

  test("type used as a value still reads as a call", (context) => {
    const { errors, recorded } = run([
      {
        uri: "inmemory:///main.sd",
        text: `external harness_record(v)

scene start
  & harness_record(type(1))
  done
end
`,
      },
    ], context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["number"]);
  });
});

async function scriptDiagnostics(text: string): Promise<string[]> {
  const uri = "inmemory:///main.sd";
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = await compileTyped(compiler, uri);
  return (program.diagnostics?.[uri] ?? []).map((d) => {
    const message = typeof d.message === "string" ? d.message : d.message.value;
    return `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${message}`;
  });
}

describe("type function in the type checker", () => {
  const CANNOT_EVALUATE = "'F' type function: cannot be evaluated in this context";
  const check = (source: string) => checkLuau(source, { fixture: "BuiltinsFixture" })
    .diagnostics.slice().sort((a, b) => a.line - b.line || a.column - b.column)
    .map(describeDiagnostic);

  test("a type that uses one reports that it cannot be evaluated", () => {
    expect(
      check(`
type function F(t)
    return types.unionof(t, types.number)
end
type U = F<string>
local x: U = 1
`),
    ).toEqual([
      `4:9-4:18 UserDefinedTypeFunctionError: ${CANNOT_EVALUATE}`,
      "5:13-5:14 TypeMismatch: Expected this to be 'F<string>', but got 'number'; \nthe reduced type is `never`, and `number` is not a subtype of `never`",
    ]);
  });

  test("one that nothing uses reports nothing", () => {
    expect(
      check(`
type function F(t)
    return types.unionof(t, types.number)
end
local x: number = 1
`),
    ).toEqual([]);
  });

  test("one with a parse error reports only the parse error", () => {
    expect(
      check(`
local var

type function save_upvalue(arg)
    var = 1
    return arg
end

type test = "test"
local function ok(idx: save_upvalue<test>): "test"
    return idx
end
`),
    ).toEqual(["4:8-4:9 SyntaxError: Type function cannot reference outer local 'var'"]);
  });

  test("its body is checked in the type function environment", () => {
    expect(
      check(`
type function F(t)
    local n: number = "one"
    return t
end
`),
    ).toEqual(["2:22-2:27 TypeMismatch: Expected this to be 'number', but got 'string'"]);
  });

  test("its body sees the type aliases it names and the other type functions", () => {
    expect(
      check(`
type Pair = { number }
type function G(t)
    return t
end
type function F(t)
    local p = Pair
    return G(t)
end
`),
    ).toEqual([]);
  });

  test("a type alias of the same name is a duplicate", () => {
    expect(
      check(`
type F = number
type function F(t)
    return t
end
`).map((d) => d.split(" ").slice(0, 2).join(" ")),
    ).toEqual(["2:0-4:3 DuplicateTypeDefinition:"]);
  });

  test("two nameless declarations are not a duplicate", () => {
    const diagnostics = check(`
type function (t)
    return t
end
type function (u)
    return u
end
`);
    expect(diagnostics.filter((d) => d.includes("DuplicateTypeDefinition"))).toEqual([]);
    expect(diagnostics.join("\n")).not.toContain("%error-id%");
  });

  test("a use inside a function reports that it cannot be evaluated once, on the use", () => {
    const diagnostics = check(`
function f()
    type function F(t)
        return t
    end
    local function g(): F<string>
        return 1
    end
    return g()
end
`);
    expect(diagnostics).toEqual([
      `5:24-5:33 UserDefinedTypeFunctionError: ${CANNOT_EVALUATE}`,
      "6:15-6:16 TypeMismatch: Expected this to be 'F<string>', but got 'number'; \nthe reduced type is `never`, and `number` is not a subtype of `never`",
    ]);
  });

  test("a script's top-level one is evaluated, and a value it does not admit is reported", async () => {
    const text = `---
typecheck: strict
---

type function F(t)
    return types.unionof(t, types.number)
end
type U = F<string>
function _f()
  local _x: U = 1
  local _y: U = true
end

scene start
end
`;
    expect(await scriptDiagnostics(text)).toEqual(["10:16-10:20 Expected this to be 'number | string', but got 'boolean'"]);
  });

  test("a use nested in a larger annotation reports that it cannot be evaluated once, on the use", () => {
    expect(
      check(`
type function F(t)
    return t
end
local x: { a: F<string> } = nil :: any
local y: F<number>? = nil
`),
    ).toEqual([
      `4:14-4:23 UserDefinedTypeFunctionError: ${CANNOT_EVALUATE}`,
      `5:9-5:18 UserDefinedTypeFunctionError: ${CANNOT_EVALUATE}`,
    ]);
  });

  test("the same application used twice reports that it cannot be evaluated once", () => {
    expect(
      check(`
type function F(t)
    return t
end
type A = F<string>
type B = F<string>
type C = F<number>
`),
    ).toEqual([`4:9-4:18 UserDefinedTypeFunctionError: ${CANNOT_EVALUATE}`, `6:9-6:18 UserDefinedTypeFunctionError: ${CANNOT_EVALUATE}`]);
  });

  test("a builtin type function that cannot be reduced reports once", () => {
    expect(
      check(`
local a: keyof<number> = nil :: any
local c: keyof<number> = a
`),
    ).toEqual(["1:9-1:22 UninhabitedTypeFunction: Type 'number' does not have keys, so 'keyof<number>' is invalid"]);
  });

  test("a use inside a script function is evaluated", async () => {
    const text = `---
typecheck: strict
---

function f()
  type function F(t)
    return t
  end
  local function g(): F<string>
    return 1
  end
  return g()
end

scene start
  & f()
  done
end
`;
    expect(await scriptDiagnostics(text)).toEqual(["9:11-9:12 Expected this to be 'string', but got 'number'"]);
  });

  test("a script in the default mode reports nothing for a use", async () => {
    const text = `type function F(t)
    return t
end
type U = F<string>
function _f()
  local _x: U = 1
end

scene start
end
`;
    expect(await scriptDiagnostics(text)).toEqual([]);
  });

  const REQUIRES_LIST = "Type functions always require `<>` when referenced.";
  const F = "type function F(t)\n  return t\nend\n";
  const FAILING = `type function F(t)\n  error("no")\nend\n`;
  const STUCK_ALIAS_USES: [string, string, string][] = [
    ["an alias of one that raises an error", `${FAILING}type U = F<string>\n`, `  local _x: U = "a"\n`],
    ["an alias of an alias of one that raises an error", `${FAILING}type E = F<string>\ntype U = E\n`, `  local _x: U = "a"\n`],
    ["an optional alias of one that raises an error", `${FAILING}type U = F<string>?\n`, `  local _x: U = "a"\n`],
    ["a table alias with a field of one that raises an error", `${FAILING}type U = { x: F<string> }\n`, `  local _x: U = { x = "a" }\n`],
    ["an alias of one that raises an error, with a parameter it does not use", `${FAILING}type U<T> = F<string>\n`, `  local _x: U<number> = "a"\n`],
    ["a table alias with a parameter and one that raises an error", `${FAILING}type U<T> = { a: T, x: F<string> }\n`, `  local _x: U<number> = { a = 1, x = "a" }\n`],
    ["a default argument that raises an error", `${FAILING}type U<T = F<string>> = T\n`, `  local _x: U = "a"\n`],
    ["a default argument that raises an error, replaced by one that cannot be reduced", `${FAILING}type U<T = F<string>> = T\n`, `  local _x: U<keyof<number>> = "a"\n`],
    ["a second default argument that raises an error", `${FAILING}type U<A, T = F<string>> = T\n`, `  local _x: U<number> = "a"\n`],
    ["a default pack that raises an error", `${FAILING}type U<T... = (F<string>)> = (T...) -> ()\n`, `  local _x: U = 5\n`],
    ["an alias of a builtin that cannot be reduced", "type U = keyof<number>\n", `  local _x: U = "a"\n`],
    ["one applied to an alias of a builtin that cannot be reduced", `${F}type U = keyof<number>\n`, `  local _x: F<U> = "a"\n`],
  ];
  const exportAliases = (declarations: string) => declarations.replace(/^type (?!function)/gm, "export type ");
  const ALIAS_USES: [string, string, string][] = [
    ["an alias of one", `${F}type U = F<string>\n`, `  local _x: U = "a"\n`],
    ["an alias used twice", `${F}type U = F<string>\n`, `  local _x: U = "a"\n  local _y: U = "b"\n`],
    ["an alias of an alias", `${F}type U = F<string>\ntype V = U\n`, `  local _x: V = "a"\n`],
    ["an optional alias", `${F}type U = F<string>\n`, `  local _x: U? = "a"\n`],
    ["an alias of one without parameters", "type function F()\n  return types.number\nend\ntype U = F<>\n", "  local _x: U = 1\n"],
    ["an alias of a builtin type function that cannot be reduced", "type U = keyof<number>\n", `  local _x: U = "a"\n`],
    ["an alias used with an empty list", `${F}type U = F<string>\n`, `  local _x: U<> = "a"\n`],
    ["an alias of a builtin used with an empty list", "type U = keyof<number>\n", `  local _x: U<> = "a"\n`],
    ["an alias of a builtin that cannot be reduced, used twice", "type U = keyof<number>\n", `  local _x: U = "a"\n  local _y: U = "b"\n`],
    ["an optional alias of a builtin that cannot be reduced", "type U = keyof<number>\ntype V = U?\n", `  local _x: V = "a"\n`],
    ["an alias of a builtin that cannot be reduced, inside other types", "type U = keyof<number>\n", `  local _x: {U} = {"a"}\n  local _y: (U) -> U? = nil :: any\n`],
    ["one applied to an alias that cannot be reduced", `${F}type U = keyof<number>\n`, `  local _x: F<U> = "a"\n`],
    ["an alias with a parameter it does not use", `${F}type U<T> = F<string>\n`, `  local _x: U<number> = "a"\n`],
    ["a default argument that applies one", `${F}type U<T = F<string>> = T\n`, `  local _x: U = "a"\n`],
    [
      "a nested alias that takes the name of one",
      `${F}type U = F<string>\n`,
      `  local function g()\n    type F = U\n    local _x: F = "a"\n  end\n  g()\n`,
    ],
  ];

  test.each([
    ["an alias of one", `${F}type U = F<string>\n`, "  local _x: U = 1\n", "8:16-8:17 Expected this to be 'string', but got 'number'"],
    ["an alias of an alias", `${F}type U = F<string>\ntype V = U\n`, "  local _x: V = 1\n", "9:16-9:17 Expected this to be 'string', but got 'number'"],
    ["an optional alias", `${F}type U = F<string>\n`, "  local _x: U? = 1\n", "8:17-8:18 Expected this to be 'string?', but got 'number'"],
    ["an alias used with an empty list", `${F}type U = F<string>\n`, "  local _x: U<> = 1\n", "8:18-8:19 Expected this to be 'string', but got 'number'"],
    [
      "an alias of one without parameters",
      "type function F()\n  return types.number\nend\ntype U = F<>\n",
      `  local _x: U = "a"\n`,
      "8:16-8:19 Expected this to be 'number', but got 'string'",
    ],
    ["an alias with a parameter it does not use", `${F}type U<T> = F<string>\n`, "  local _x: U<number> = 1\n", "8:24-8:25 Expected this to be 'string', but got 'number'"],
    ["a default argument that applies one", `${F}type U<T = F<string>> = T\n`, "  local _x: U = 1\n", "8:16-8:17 Expected this to be 'string', but got 'number'"],
    ["an alias of a builtin type function", "type U = keyof<{ a: number }>\n", `  local _x: U = "b"\n`, `5:16-5:19 Expected this to be '"a"', but got '"b"'`],
  ])("%s still reports a wrong value in strict, in a function and in a scene (I-914)", async (_, declarations, body, expected) => {
    const head = "---\ntypecheck: strict\n---\n";
    expect(await scriptDiagnostics(`${head}${declarations}function _f()\n${body}end\n\nscene start\nend\n`)).toEqual([expected]);
    expect(await scriptDiagnostics(`${head}${declarations}scene start\n${body}end\n`)).toEqual([expected]);
  });

  test.each([
    [
      "written with a call's parentheses",
      F,
      "  local _x: F(string) = 5\n",
      [
        "7:13-7:21 Assigned expression must be a variable or a field",
        "7:12-7:13 Generic type 'F<T0>' expects 1 type argument, but none are specified",
      ],
    ],
    [
      "whose list is not closed",
      F,
      "  local _x: F<string = 5\n",
      ["7:21-7:22 Expected '>' (to close '<' at column 14), got '='", "7:23-7:24 Expected this to be 'string', but got 'number'"],
    ],
    [
      "that is missing its `end`",
      "type function F(t)\n  return t\n\n",
      `  local _x: F<string> = 5\n  local _y: number = "text"\n`,
      [
        "3:0-3:18 This type function is missing its closing `end` keyword. Without it, the lines below it are read as part of this type function, up to the next `scene`, `branch` or the end of the file.",
        "8:21-8:27 Expected this to be 'number', but got 'string'",
      ],
    ],
  ])("a use in a scene of one %s reports its errors and nothing else (I-914)", async (_, declaration, body, expected) => {
    expect(await scriptDiagnostics(`---\ntypecheck: strict\n---\n${declaration}scene start\n${body}end\n`)).toEqual(expected);
  });

  describe.each(["private", "exported"])("%s aliases that hold one that cannot be reduced (I-3965)", (visibility) => {
    test.each(STUCK_ALIAS_USES)("%s reports a wrong value in strict, in a function, a scene and a branch", async (_, declarations, body) => {
      const head = `---\ntypecheck: strict\n---\n${visibility === "exported" ? exportAliases(declarations) : declarations}`;
      const inFunction = await scriptDiagnostics(`${head}function _f()\n\n\n${body}end\n\nscene start\nend\n`);
      expect(inFunction.at(-1)).toMatch(/Expected this to be '.*', but got '.*'/);
      expect(await scriptDiagnostics(`${head}scene start\n\n\n${body}end\n`)).toEqual(inFunction);
      expect(await scriptDiagnostics(`${head}scene start\n  -> one\n  branch one\n${body}  end\nend\n`)).toEqual(inFunction);
    });

    test.each(STUCK_ALIAS_USES)("%s reports nothing in nonstrict", async (_, declarations, body) => {
      const head = `---\ntypecheck: nonstrict\n---\n${visibility === "exported" ? exportAliases(declarations) : declarations}`;
      expect(await scriptDiagnostics(`${head}function _f()\n${body}end\n\nscene start\nend\n`)).toEqual([]);
      expect(await scriptDiagnostics(`${head}scene start\n${body}end\n`)).toEqual([]);
    });
  });

  describe.each(["private", "exported"])("%s aliases of one applied to a builtin that cannot be reduced (I-4190)", (visibility) => {
    test.each([
      ["keyof<number>", "6:11-6:24", "6:9-6:25", "Type 'number' does not have keys, so 'keyof<number>' is invalid"],
      ["rawkeyof<number>", "6:11-6:27", "6:9-6:28", "Type 'number' does not have keys, so 'rawkeyof<number>' is invalid"],
      ['index<number, "x">', "6:11-6:29", "6:9-6:30", "Property '\"x\"' does not exist on type 'number'"],
    ])(
      "F<%s> words a wrong value otherwise where the alias is settled before the use, in a scene and a branch, than where Luau solves both together, in a function",
      async (builtin, builtinAt, aliasAt, reason) => {
        const declaration = `type U = F<${builtin}>\n`;
        const head = `---\ntypecheck: strict\n---\n${F}${visibility === "exported" ? exportAliases(declaration) : declaration}`;
        const shift = visibility === "exported" ? "export ".length : 0;
        const moved = (at: string) => at.replace(/:(\d+)/g, (_, column) => `:${Number(column) + shift}`);
        const atDeclaration = [`${moved(aliasAt)} ${reason}`, `${moved(builtinAt)} ${reason}`];
        const body = `  local _x: U = "a"\n`;
        const settled = `8:16-8:19 Expected this to be 'F<${builtin}>', but got 'string'; \nthe reduced type is \`never\`, and \`string\` is not a subtype of \`never\``;
        expect(await scriptDiagnostics(`${head}function _f()\n${body}end\n\nscene start\nend\n`)).toEqual([
          ...atDeclaration,
          `8:16-8:19 ${reason}`,
          `8:16-8:19 Expected this to be 'F<${builtin}> & string', but got '"a"'`,
        ]);
        expect(await scriptDiagnostics(`${head}scene start\n${body}end\n`)).toEqual([...atDeclaration, settled]);
        expect(await scriptDiagnostics(`${head}scene start\n  -> one\n  branch one\n${body}  end\nend\n`)).toEqual([
          ...atDeclaration,
          settled.replace("8:16-8:19", "10:16-10:19"),
        ]);
      },
    );
  });

  describe.each(["strict", "nonstrict"])("in %s mode", (mode) => {
    const head = `---\ntypecheck: ${mode}\n---\n\n`;

    test.each(ALIAS_USES)("%s reads the same in a scene as in a function", async (_, declarations, body) => {
      const inFunction = await scriptDiagnostics(`${head}${declarations}function _f()\n${body}end\n\nscene start\nend\n`);
      expect(await scriptDiagnostics(`${head}${declarations}scene start\n${body}end\n`)).toEqual(inFunction);
      expect(inFunction.join("\n")).not.toContain(REQUIRES_LIST);
    });

    test.each(ALIAS_USES)("%s reads the same in a branch as in a function", async (_, declarations, body) => {
      const inFunction = await scriptDiagnostics(`${head}${declarations}function _f()\n\n\n${body}end\n\nscene start\nend\n`);
      expect(await scriptDiagnostics(`${head}${declarations}scene start\n  -> one\n  branch one\n${body}  end\nend\n`)).toEqual(inFunction);
      expect(inFunction.join("\n")).not.toContain(REQUIRES_LIST);
    });

    test("one without parameters still needs its `<>` in a scene, as in a function", async () => {
      const declaration = "type function F()\n  return types.number\nend\n";
      const body = "  local _x: F = 1\n";
      const inFunction = await scriptDiagnostics(`${head}${declaration}function _f()\n${body}end\n\nscene start\nend\n`);
      expect(inFunction).toContain(`8:12-8:13 ${REQUIRES_LIST}`);
      expect(await scriptDiagnostics(`${head}${declaration}scene start\n${body}end\n`)).toEqual(inFunction);
    });
  });

  test("a script's top-level one that nothing uses reports nothing", async () => {
    const text = `---
typecheck: strict
---

type function F(t)
    return types.unionof(t, types.number)
end
function _f()
  local _x: number = 1
end

scene start
end
`;
    expect(await scriptDiagnostics(text)).toEqual([]);
  });
});
