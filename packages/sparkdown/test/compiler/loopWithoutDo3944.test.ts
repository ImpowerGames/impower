import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { LocalBindings } from "../../src/compiler/syntax/localBinding";
import { readParts, type Part } from "../../src/compiler/typecheck/bridge/bodyLocalParts";
import { bodyLocalsOf } from "../../src/compiler/typecheck/bridge/bodyLocals";
import { lineIndexFor } from "../../src/compiler/typecheck/bridge/luauDocumentCache";
import type { ScopeEntry } from "../../src/compiler/typecheck/bridge/statementScopes";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { coded } from "../reportText";
import { compileSource } from "./compileSnapshot";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";
import { messageOf, NOT_SYNTAX } from "./luauSyntaxReadings";
import { officialErrorsInReportOrder } from "./officialSyntax";

const URI = "inmemory:///main.sd";
const BODY = "LuauLoopBodyWithoutDo";

const placed = (...lines: string[]) => `${["function run()", ...lines, "end"].join("\n")}\n`;

function syntaxErrors(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error && !NOT_SYNTAX.some((pattern) => pattern.test(messageOf(d))))
    .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`);
}

function runFunction(text: string): SyntaxNode {
  const fn = parseSource(text).topNode.firstChild!;
  expect(fn.name).toBe("LuauFunctionDefinition");
  return fn;
}

function expectOwnEnd(luau: string): string {
  const text = `${luau}store after = 1\n`;
  const tree = stripAnsi(dumpTree(text));
  const fn = runFunction(text);
  expect([fn.from, fn.to], "the function ends at its own `end`").toEqual([0, luau.length - 1]);
  expect(tree).not.toContain("ERROR_INCOMPLETE");
  expect(tree).not.toContain("LuauStrayCloser");
  return tree;
}

const OWN_END: Record<string, string[]> = {
  "a generic for": ["  for k, v in t", "    print(k)", "  end"],
  "a numeric for": ["  for i = 1, 3", "    print(i)", "  end"],
  "a while": ["  while cond", "    print(1)", "  end"],
  "code after the loop": ["  while cond", "    x = 1", "  end", "  print(1)"],
  "no body": ["  while cond", "  end", "  print(1)"],
  "a block in the body": ["  for k in t", "    if k then", "      print(k)", "    end", "    local x = k", "    print(x)", "  end", "  print(1)"],
  "a function in the body": ["  for k in t", "    local function g()", "      return k", "    end", "    g()", "  end"],
  "a loop in a loop": ["  while a", "    for k in t", "      print(k)", "    end", "  end", "  print(1)"],
  "a valid loop in a loop": ["  while a", "    for k in t do", "      print(k)", "    end", "  end", "  print(1)"],
  "a loop in an if": ["  if a then", "    while b", "      print(1)", "    end", "  end", "  print(2)"],
  "comments before the body": ["  while cond -- c", "    -- d", "", "    print(1)", "  end"],
  "tabs": ["\twhile cond", "\t\tprint(1)", "\tend", "\tprint(2)"],
  "one line": ["  while cond print(1) end", "  print(2)"],
  "one line with a block in the body": ["  while cond if a then print(1) end end", "  print(2)"],
  "one line after a statement": ["  x = 1; while cond print(1) end", "  print(2)"],
  "one line in a one-line if": ["  if a then while cond print(1) end end", "  print(2)"],
  "one line with a loop in the body": ["  for k in t for i = 1, 2 do print(i) end end", "  print(2)"],
};

const YIELDS: Record<string, string[]> = {
  "a while header": ["  while true"],
  "a while header with a word after it": ["  while true d"],
  "a for name": ["  for x"],
  "a for header": ["  for x in t"],
  "a body": ["  while true", "    x = 1"],
  "a body at the loop's indentation": ["  for x in t", "  x = 1"],
  "an unindented loop": ["while true", "x = 1"],
  "a loop in an if": ["  if a then", "    while b", "      print(1)", "  end"],
};

const UNFINISHED = [
  "for", "for k,", "for k in", "for k in -- c", "for k in t,", "for k in f(", "for i =", "for i = 1,",
  "while", "while a and", "while a ==", "while not", "while -", "while a ..", "while f(", "while a.", "while a:",
  "while if a then", "while if a then b else",
];

const VALID: Record<string, string[]> = {
  "a name list on two lines": ["  for k,", "    v in pairs({}) do", "    print(k, v)", "  end"],
  "`in` and the values on their own lines": ["  for k", "    in", "    pairs({}) do", "    print(k)", "  end"],
  "a comment after `in`": ["  for k in -- c", "    -- d", "    pairs({}) do", "    print(k)", "  end"],
  "a range on several lines": ["  for i =", "    1,", "    10 do", "    print(i)", "  end"],
  "a range with leading commas": ["  for i", "    = 1", "    , 10 do", "    print(i)", "  end"],
  "a condition on several lines": ["  local a, b = 1, 2", "  while", "    a and", "    b", "    or a", "  do", "    print(1)", "  end"],
  "`not` at the end of its line": ["  local a = 1", "  while not", "    a do", "    print(1)", "  end"],
  "an if expression after `while`": ["  local a = 1", "  while", "    if a then a else a do", "    print(1)", "  end"],
  "an if expression on the header's line": ["  local a = 1", "  while a and if a then a else a do", "    print(1)", "  end"],
  "an if expression after `in`": ["  local a = {}", "  for k in", "    if a then a else a do", "    print(k)", "  end"],
  "an if expression after `in` and a levelled comment": ["  local a = {}", "  for k in --[=[c]=] if a then a else a do", "    print(k)", "  end"],
  "an if expression after `while` and a levelled comment": ["  local a = 1", "  while --[=[c]=] if a then a else a do", "    print(1)", "  end"],
  "a string argument on the next line": ["  local f = print", "  while f", "    \"a\" do", "    print(1)", "  end"],
  "a type on the next line": ["  for k:", "    number, v: string", "    in pairs({}) do", "    print(k, v)", "  end"],
  "values at the start of their lines": ["for i = 1,", "10 do", "print(i)", "end"],
  "an operand after a comparison": ["  local a = 1", "  while a ==", "    a do", "    print(1)", "  end"],
};

describe("a loop with no `do` (I-3944)", () => {
  describe("takes its own `end`, and Luau's errors are the only ones", () => {
    for (const [name, lines] of Object.entries(OWN_END)) {
      test(name, () => {
        const luau = placed(...lines);
        expectOwnEnd(luau);
        const official = officialErrorsInReportOrder(luau);
        expect(official[0]).toMatch(/ Expected 'do' when parsing (?:for|while) loop, got /);
        expect(syntaxErrors(`${luau}store after = 1\n`).sort()).toEqual([...official].sort());
      });
    }
  });

  describe("leaves the function's `end` when it has none", () => {
    for (const [name, lines] of Object.entries(YIELDS)) {
      test(name, () => {
        expectOwnEnd(placed(...lines));
      });
    }
  });

  test("ends the function at the loop's `end` when both start their lines", () => {
    const luau = placed("while cond", "print(1)", "end");
    const fn = runFunction(luau);
    expect([fn.from, fn.to]).toEqual([0, luau.indexOf("end") + "end".length]);
    expect(officialErrorsInReportOrder(luau)).toHaveLength(1);
  });

  describe("takes the `end` below a header that is not finished", () => {
    for (const header of UNFINISHED) {
      test(`\`${header}\``, () => {
        const luau = placed(`  ${header}`, "  end", "  print(1)");
        const text = `${luau}store after = 1\n`;
        expect(runFunction(text).to).toBe(luau.length - 1);
        expect(syntaxErrors(text).sort()).toEqual([...officialErrorsInReportOrder(luau)].sort());
      });
    }
  });

  test("does not take a loop word in a comment for the loop's line", () => {
    const luau = "function run()\n  while a\n    print(1)\n--[[ for ]] end\n";
    expect(runFunction(`${luau}store after = 1\n`).to).toBe(luau.length - 1);
  });

  test("reads its body as statements", () => {
    const tree = expectOwnEnd(placed("  for k in t", "    local x = k", "  end"));
    expect(tree).toMatch(/LuauLoopBodyWithoutDo_content[\s\S]*LuauVariableDefinition/);
  });
});

describe("a valid header over several lines keeps its `do`", () => {
  for (const [name, lines] of Object.entries(VALID)) {
    test(name, () => {
      const luau = placed(...lines);
      expect(officialErrorsInReportOrder(luau)).toEqual([]);
      expect(expectOwnEnd(luau)).not.toContain(BODY);
      expect(syntaxErrors(`${luau}store after = 1\n`)).toEqual([]);
    });
  }
});

const COMMENTED: Record<string, string[]> = {
  "a comment after `for`": ["for --[[c]] k in t do"],
  "a comment and a break after `in`": ["for k in -- c", "    t do"],
  "a comment and a break after `=`": ["for k = -- c", "    1, 10 do"],
  "a comment and an if expression after `=`": ["for k = -- c", "    if a then 1 else 2, 10 do"],
  "a comment before the value on the line after `=`": ["for k =", "    --[[c]] 1, 10 do"],
  "an if expression after `=`": ["for k =", "    if a then 1 else 2, 10 do"],
};

const joined = (lines: string[]) => lines.join(" ").replace("-- c", "").replace("--[[c]]", "").replace(/ +/g, " ");

function bindingsOf(text: string): LocalBindings {
  const tree = parseSource(text);
  return new LocalBindings(tree, (from, to) => text.slice(from, to), bodyLocalsOf(tree, () => text));
}

function boundVariable(text: string): string | null {
  const bound = bindingsOf(text).bindingOf(text.indexOf("print(k)") + "print(".length);
  return bound === null ? null : text.slice(bound, bound + 1);
}

const localNames = (entries: readonly ScopeEntry<Part>[]): string[] =>
  entries.flatMap((entry) => (entry.kind === "local" ? [entry.name] : []));

function loopNames(part: Part): string[][] {
  if (part.kind !== "statement") return [];
  const own = part.node === "LuauForLoop" ? [part.entries.flatMap((entry) => (entry.kind === "block" ? localNames(entry.entries) : []))] : [];
  const within = (entries: readonly ScopeEntry<Part>[]): string[][] =>
    entries.flatMap((entry) => (entry.kind === "statement" ? loopNames(entry.part) : entry.kind === "block" ? within(entry.entries) : []));
  return [...own, ...within(part.entries)];
}

function functionLoopNames(text: string): string[][] {
  const body = runFunction(text).getChild("LuauFunctionDefinition_content")!.getChild("LuauFunctionBody")!.getChild("LuauFunctionBody_content")!;
  const nodes: SyntaxNode[] = [];
  for (let child = body.firstChild; child; child = child.nextSibling) nodes.push(child);
  return readParts(nodes, text, lineIndexFor(text)).flatMap(({ part }) => loopNames(part));
}

function layoutFor(header: string) {
  const source = `replace layout main {\n  ${header}\n    text "{k}"\n  end\n}\n`;
  const layout: any = compileSource(source).find((entry) => entry.block?.sparkle?.layouts)?.block?.sparkle?.layouts;
  const node = layout.main.children[0];
  const values = [node.each, node.numeric?.from, node.numeric?.to, node.numeric?.step];
  return { kind: node.kind, bindings: node.bindings, values: values.map((value) => value?.source.replace(/\s+/g, " ")) };
}

describe("a header with a comment or a value `if` reads as it does on one line", () => {
  for (const [name, lines] of Object.entries(COMMENTED)) {
    test(`${name}, in a function`, () => {
      const [split, whole] = [lines.join("\n"), joined(lines)].map((header) => placed(`  ${header}`, "    print(k)", "  end"));
      expect(boundVariable(split!)).toBe("k");
      expect(functionLoopNames(split!)).toEqual(functionLoopNames(whole!));
    });

    test(`${name}, in a layout`, () => {
      const split = layoutFor(lines.join("\n"));
      expect(split.bindings[0]).toBe("k");
      expect(split).toEqual(layoutFor(joined(lines)));
    });
  }
});

const VALUES = [
  "e", "...", "a, ...", "(...)", "f(...)", "{ ... }", "... or e", "a.b", "a[1]", "f()", "a:b()", 'f"s"', '".."', "'+'", "`+`", "nil",
  "a :: any", "a :: { x: any }", "a :: () -> ()", "a :: string?", "if a then b else ...", "function() end", "-a", "not a", "#a", "a .. b",
  "a --[[c]]", "a -- c", "/x/g",
];

describe("a loop with no `do` binds its variable in a body that begins with a name", () => {
  for (const value of VALUES) {
    test.each(["for k in", "for k = 1,"])(`%s ${value.replace(/%/g, "%%")}`, (header) => {
      expect(boundVariable(`function run(...)\n  ${header} ${value}\n    print(k)\n  end\nend\n`)).toBe("k");
    });
  }

  test.each(["for k in f(", "for k in (", "for k in {", "for k in a["])("but not while a bracket is open: %s", (header) => {
    expect(boundVariable(placed(`  ${header}`, "    print(k)", "  end"))).toBeNull();
  });
});

const HEADERS = [
  "while c do",
  "while a and not b do",
  "for k = a , b do",
  "for k = a , b , s do",
  "for k = a + b , s do",
  "for k in e do",
  "for k , v in e do",
];

const PLACES: Record<string, (loop: string[]) => string[]> = {
  "in a function": (loop) => [...loop, "print(2)"],
  "in a loop": (loop) => ["while x do", ...loop.map((line) => `  ${line}`), "  print(2)", "end", "print(3)"],
  "around a loop": (loop) => [...loop.slice(0, -1), "  for q in w do", "    print(q)", "  end", ...loop.slice(-1), "print(2)"],
  "around a loop and nothing else": (loop) => [...loop.slice(0, -2), "  for q in w do", "    print(q)", "  end", ...loop.slice(-1), "print(2)"],
};

const OPERATOR_BEFORE_INNER_LOOP = /^around a loop and nothing else (?:and|not|\+)$/;

const BLOCKS = new Set(["LuauForLoop", "LuauWhileLoop", "LuauFunctionDefinition", "LuauStrayCloser"]);

function blockOfEachEnd(text: string): string[] {
  const opened: number[] = [];
  const ends: string[] = [];
  parseSource(text).iterate({
    enter: ({ name, node }) => {
      if (BLOCKS.has(name)) opened.push(node.from);
      if (name !== "LuauEndKeyword") return;
      let block: SyntaxNode | null = node;
      while (block && !BLOCKS.has(block.name)) block = block.parent;
      ends.push(block ? `${block.name} ${opened.indexOf(block.from)}` : "none");
    },
  });
  return ends;
}

const inPlace = (place: (loop: string[]) => string[], header: string[]) =>
  placed(...place([...header, "  print(k)", "end"]).map((line) => `  ${line}`));

const bound = (text: string) => (text.includes("print(k)") ? boundVariable(text) : null);

describe("a header cut or split after any of its words", () => {
  for (const header of HEADERS) {
    const words = header.split(" ");
    for (let cut = 1; cut <= words.length; cut++) {
      const first = words.slice(0, cut).join(" ");
      const rest = words.slice(cut).join(" ");

      for (const [name, place] of Object.entries(PLACES)) {
        const whole = inPlace(place, [header]);

        if (rest) {
          const [run, issue] = OPERATOR_BEFORE_INNER_LOOP.test(`${name} ${words[cut - 1]}`) ? [test.skip, " (impower-internal#3991)"] : [test, ""];
          run(`\`${header}\` cut after \`${first}\`, ${name}${issue}`, () => {
            const text = inPlace(place, [first]);
            expect(blockOfEachEnd(text)).toEqual(blockOfEachEnd(whole));
            expect(syntaxErrors(text).sort()).toEqual([...officialErrorsInReportOrder(text)].sort());
            if (rest === "do") expect(bound(text)).toBe(bound(whole));
          });
        }

        test(`\`${header}\` split after \`${first}\`, ${name}`, () => {
          for (const next of [`  ${rest}`, rest]) {
            const text = inPlace(place, rest ? [first, next] : [first, ""]);
            expect(officialErrorsInReportOrder(text)).toEqual([]);
            expect(syntaxErrors(text)).toEqual([]);
            expect(blockOfEachEnd(text)).toEqual(blockOfEachEnd(whole));
            expect(functionLoopNames(text)).toEqual(functionLoopNames(whole));
            expect(bound(text)).toBe(bound(whole));
          }
        });
      }

      if (words[0] === "for" && rest) {
        test(`\`${header}\` split after \`${first}\`, in a layout`, () => {
          const whole = layoutFor(header);
          expect(whole.bindings[0]).toBe("k");
          expect(layoutFor(`${first}\n    ${rest}`)).toEqual(whole);
          expect(layoutFor(`${first}\n  ${rest}`)).toEqual(whole);
        });
      }
    }
  }
});

describe("a header whose variables I-4003 reads, with no `do`", () => {
  const usesOfTable = (text: string) => {
    const bindings = bindingsOf(text);
    const uses = [...text.matchAll(/\btable\b/g)].map(({ index }) => index);
    return uses.map((use) => {
      const bound = bindings.bindingOf(use);
      return bound === null ? null : uses.indexOf(bound);
    });
  };
  const bodyStart = (text: string) => {
    let start: number | null = null;
    parseSource(text).iterate({
      enter: ({ name, from }) => {
        if (name === BODY) start ??= text.slice(from).search(/\S/) + from;
      },
    });
    return start;
  };
  const script = (opener: string, header: string, body: string) => [opener, `  ${header}`, `    ${body}`, "  end", "  print(table)", "end", ""].join("\n");

  const HEADERS: [string, (number | null)[], number | null][] = [
    ["for table in t", [0], 0],
    ["for i, table in t", [0], 0],
    ["for table in table", [0, null], 0],
    ["for table = 1, 3", [0], 0],
    ["for table = 1, table", [0, null], 0],
    ["for table: number = 1, 3", [0], 0],
    ["for i table in t", [null], null],
    ["for each table in t", [null], null],
    ["for i table = 1, 3", [null], null],
  ];

  describe.each(HEADERS)("`%s`", (header, inHeader, inBody) => {
    test.each(["function run()", "store s = function()"])("in `%s`, binds in the body and not after it", (opener) => {
      const statement = script(opener, header, "local x = table");
      const call = script(opener, header, "print(table)");
      expect(usesOfTable(statement)).toEqual([...inHeader, inBody, null]);
      expect(usesOfTable(call)).toEqual([...inHeader, inBody, null]);
      expect(bodyStart(statement)).toBe(statement.indexOf("local x"));
      expect(bodyStart(call)).toBeNull();
      for (const text of [statement, call]) {
        const luau = text.replace(opener, "function run()");
        expect(syntaxErrors(text).sort()).toEqual([...officialErrorsInReportOrder(luau)].sort());
      }
    });

    test(inBody === null ? "in a scene, is no loop's header, so the lines below bind nothing" : "in a scene, ends with its line, so the lines below bind nothing", () => {
      const text = script("scene start", header, "local x = table");
      const errors = syntaxErrors(text);
      expect(usesOfTable(text)).toEqual([...inHeader, null, null]);
      expect(bodyStart(text)).toBeNull();
      expect(errors).toContain("5:0-5:3 Expected <eof>, got 'end'");
      const expected = inBody === null ? coded("text-starts-with-for", { escaped: `\`\\${header}\`` }) : "Expected 'do' when parsing for loop";
      expect(errors.filter((error) => error.includes(expected))).toHaveLength(1);
      expect(errors).toHaveLength(2);
    });
  });

  test("an explicit `while` with an assignment for its condition binds nothing", () => {
    const text = script("scene start", "& while table = 1", "print(table)");
    expect(usesOfTable(text)).toEqual([null, null, null]);
    expect(syntaxErrors(text)).toContain("1:16-1:17 Expected 'do' when parsing while loop, got '='");
  });
});

const LUAU_BODIES: string[][] = [
  ["local z = 1"], ["local function g()", "end"], ["function g()", "end"], ["function()", "end"], ["return"], ["break"], ["continue"],
  ["while b do", "end"], ["repeat", "until b"], ["for j in t do", "end"], ["if a then", "end"], ["if a then b() else c() end"], [";"], ["do", "end"],
  ["type T = number"], ["export type T = number"], ["const c = 1"], ["@native", "local function g() end"], ["then"],
  ["x"], ["x = 1"], ["x += 1"], ["f(k)"], ["x:f()"], ["x.y = 1"], ['f "a"'], ["f { 1 }"], ["(f)(k)"], ["cycle()"], ["cycle = 1"], ["cycle[1] = 2"], ["queue"], ["match(a)"],
  ["1"], ['"a"'], ["`a`"], ["true"], ["nil"], ["{ 1 }"], ["..."], ["not a"], ["-a"], ["#a"],
];

const STORY_BODIES: string[][] = [
  ...["cycle", "queue", "shuffle", "chain", "shuffle cycle"].map((word) => [`${word} | x = k | y = k end`]),
  ["cycle | f() | g() end"], ["cycle | 1 | 2 end"], ["cycle | hello | there end"], ["cycle", "| x = k", "| y = k", "end"],
  ["match(a) | 1 => x = 2 | 2 => y = 3 end"], ["match a | 1 => x = 2 | 2 => y = 3 end"], ["match a", "| 1 => x = 2", "end"],
  ["plural(a) | one => x = 2 | other => y = 3 end"], ["plural a | one => f() | other => g() end"],
  ["-> next"], ["<- next"], ["::a::"], ["goto a"], ["@ALICE: hello"], ["ALICE: hello"], ["Hello there."], ["* choice"], ["+ choice"], ["# tag"], [": hello"],
  ["[[show image a]]"], ["define foo {", "a = 1", "}"], ["override foo {", "a = 1", "}"], ["replace foo.bar {", "a = 1", "}"], ["define foo as bar"], ["layout l"], ["component c"], ["style s"], ["store s = 1"],
  ["scene next"], ["choose", "* a", "end"], ["animation a"], ["external f()"],
  ["$: PLATFORM 4 -- NIGHT"], ["$ x"], ["%: CUT TO"], ["% x"], ["^: TITLE"], ["^ x"], ["> x"], [">> x"], ["< x"], ["<> x"], ["&: x"], ["& x = 1"], ["& f()"], ["~ x"], ["~ f()"], ["= x"], ["== x"],
  ["! x"], ["? x"], ["| x"], ["/ x"], ["- hello"], ["[x]"], ["((play a))"], ["(quietly)"], ["@: x"], ["@{a}: hi"], ['"Hi" he said'], ["INT. ROOM - DAY"], ["...and"], [". x"], [", x"],
];

const MISREAD_BODIES = ["'tis", "0x", "é", "“Hi”"];

const LOOPS = ["for k in t", "for k = 1, 3", "while a"];

const withBody = (header: string, body: string[]) => placed(`  ${header}`, ...body.map((line) => `    ${line}`), "  end");

describe("a loop with no `do` is never without an error, whatever its body begins with (I-4028)", () => {
  for (const body of LUAU_BODIES) {
    test(`Luau's errors for \`${body.join(" ")}\``, () => {
      for (const header of LOOPS) {
        const luau = withBody(header, body);
        const official = officialErrorsInReportOrder(luau);
        expect(official, header).not.toEqual([]);
        expect(syntaxErrors(`${luau}store after = 1\n`).sort(), header).toEqual([...official].sort());
      }
    });
  }

  for (const body of STORY_BODIES) {
    test(`Luau's first error for \`${body.join(" ")}\``, () => {
      for (const header of LOOPS) {
        const luau = withBody(header, body);
        const [missing] = officialErrorsInReportOrder(luau);
        expect(missing, header).toBeDefined();
        expect(syntaxErrors(`${luau}store after = 1\n`), header).toContain(missing);
      }
    });

    if (body.length === 1) {
      test(`an error with \`${body[0]}\` on the header's line`, () => {
        for (const header of LOOPS) expect(syntaxErrors(`${placed(`  ${header} ${body[0]} end`)}store after = 1\n`), header).not.toEqual([]);
      });
    }

    test(`an error with \`${body.join(" ")}\` below an unfinished header`, () => {
      for (const header of ["for", "for k", "for k in", "for k =", "for k = 1,", "while", "while a and"]) {
        expect(syntaxErrors(`${withBody(header, body)}store after = 1\n`), header).not.toEqual([]);
      }
    });
  }

  test.each(MISREAD_BODIES)("an error for `%s`, which Luau words otherwise", (body) => {
    for (const header of LOOPS) expect(syntaxErrors(`${withBody(header, [body])}store after = 1\n`), header).not.toEqual([]);
  });

  const HOLDERS: [string, string[], string[]][] = [
    ["a story-level store's function", ["store s = function()"], ["end"]],
    ["a function in a store's table", ["store s = {", "f = function()"], ["end,", "}"]],
    ["a scene's store", ["scene start", "store s = function()"], ["end", "Hello.", "end"]],
    ["a scene's local closure", ["scene start", "local s = function()"], ["end", "Hello.", "end"]],
    ["a define's method", ["define foo {", "function m()"], ["end", "}"]],
    ["a define's field", ["define foo {", "m = function()"], ["end", "}"]],
    ["a layout's handler", ["replace layout main {", 'button "a" @click={'], ["}", "}"]],
  ];
  const STRING_BODIES = ['"{a}"', '"hi {k}"', "'{a}'", "`{a}`", "[[{a}]]", 'f "{a}"', 'f("{a}")', 'x = "{a}"', '"{cycle | a | b end}"', "`{cycle | a | b end}`"];

  const missingDos = (errors: string[]) => errors.filter((error) => error.includes("Expected 'do' when parsing"));
  const held = ([, before, after]: (typeof HOLDERS)[number], loop: string[]) => syntaxErrors([...before, ...loop, ...after, ""].join("\n"));
  const inPlainFunction = new Map<string, number>();
  const missingDosInPlainFunction = (loop: string[]) => {
    const text = placed(...loop);
    if (!inPlainFunction.has(text)) inPlainFunction.set(text, missingDos(syntaxErrors(text)).length);
    return inPlainFunction.get(text);
  };
  const ANOTHER_FAULT = new Set(["scene next", "choose * a end", ...MISREAD_BODIES]);

  describe.each(HOLDERS)("in %s", (...holder) => {
    test("a body on the next line gives the missing `do` as often as in a plain function", () => {
      const bodies = [...LUAU_BODIES, ...STORY_BODIES, ...[...MISREAD_BODIES, ...STRING_BODIES].map((line) => [line])];
      const wrong: string[] = [];
      for (const [index, body] of bodies.entries()) {
        const loop = [`  ${LOOPS[index % LOOPS.length]}`, ...body.map((line) => `    ${line}`), "  end"];
        const errors = held(holder, loop);
        const right = ANOTHER_FAULT.has(body.join(" ")) || missingDos(errors).length === missingDosInPlainFunction(loop);
        if (!right || errors.length === 0) wrong.push(`${body.join(" ")}: ${errors.join(", ")}`);
      }
      expect(wrong).toEqual([]);
    });

    test.each(["layout l", "component c", "-> next", "::a::"])("`%s` on the header's line gives it once", (body) => {
      for (const header of LOOPS) expect(missingDos(held(holder, [`  ${header} ${body} end`])), header).toHaveLength(1);
    });
  });

  test.each<[string, (header: string, body: string) => string]>([
    ["a closure in a store's function", (header, body) => `store s = function()\nlocal g = function()\n  ${header}\n    ${body}\n  end\nend\nend\n`],
    ["a store's nested table", (header, body) => `store s = { a = { f = function()\n  ${header}\n    ${body}\n  end\nend } }\n`],
    ["a store's double-quoted interpolation", (header, body) => `store s = "{(function() ${header} ${body} end end)()}"\n`],
    ["a store's backtick interpolation", (header, body) => `store s = \`{(function() ${header} ${body} end end)()}\`\n`],
    ["a store with no end", (header, body) => `store s = function()\n  ${header}\n    ${body}\n  end\n`],
    ["a store with no end above another", (header, body) => `store s = function()\n  ${header}\n    ${body}\n  end\nstore t2 = 1\n`],
  ])("in %s, at a place in the script and at most once", (_, script) => {
    const above = "store pad = 1\n".repeat(9);
    const lower = (error: string) => error.replace(/^(\d+):(\d+)-(\d+):/, (_, from, column, to) => `${+from + 9}:${column}-${+to + 9}:`).replace(/ line (\d+)/g, (_, line) => ` line ${+line + 9}`);
    for (const header of LOOPS) {
      for (const body of ["f(k)", "cycle | x = k | y = k end", '"{a}"', "layout l"]) {
        const errors = syntaxErrors(script(header, body));
        expect(errors, `${header} ${body}`).not.toEqual([]);
        expect(missingDos(errors).length, `${header} ${body}`).toBeLessThanOrEqual(1);
        expect(syntaxErrors(above + script(header, body)).sort(), `${header} ${body}`).toEqual(errors.map(lower).sort());
      }
    }
  });

  test("inside a closure and a scene", () => {
    const loop = ["  for k in t", "    cycle", "      | x = k", "      | y = k", "    end", "  end"].join("\n");
    expect(syntaxErrors(`local g = function()\n${loop}\nend\n`)).toContain("2:4-2:9 Expected 'do' when parsing for loop, got 'cycle'");
    expect(syntaxErrors(`scene start\n${loop}\nend\n`).join()).toContain("Expected 'do' when parsing for loop, got <eof>");
  });

  test.each([
    ["for k in", "    queue do"],
    ["for k in", "    cycle | a | b end do"],
    ["for k in", "    match(a) | 1 => b | 2 => c end do"],
    ["for k in queue do"],
    ["for k in cycle | a | b end do"],
    ["for k = 1,", "    cycle | 3 | 4 end do"],
    ["while cycle do"],
    ["while", "    match do"],
    ["while a and", "    shuffle | a | b end do"],
  ])("but a header with its `do` has none: %s %s", (...header) => {
    const luau = placed(...header.filter(Boolean).map((line, i) => (i === 0 ? `  ${line}` : line)), "    print(1)", "  end");
    expect(syntaxErrors(`${luau}store after = 1\n`)).toEqual([]);
  });
});
