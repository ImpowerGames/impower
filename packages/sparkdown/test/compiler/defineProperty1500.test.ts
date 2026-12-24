import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { withoutValueRefusals } from "./defineReadings";
import { inPositionOrder, officialErrorList } from "./officialSyntax";
import { messageOf } from "./luauSyntaxReadings";

const URI = "inmemory:///main.sd";

function newCompiler(text: string): SparkdownCompiler {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
}

function errorsOf(compiler: SparkdownCompiler): string[] {
  return inPositionOrder(
    (compiler.compile({ textDocument: { uri: URI } } as never).program.diagnostics?.[URI] ?? [])
      .filter((d) => d.severity === DiagnosticSeverity.Error)
      .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`),
  );
}

const errors = (text: string) => withoutValueRefusals(errorsOf(newCompiler(text)));

const official = (body: string) => {
  const closer = body.split("\n").length;
  return officialErrorList(`do\n${body}end\n`).map((error) =>
    error.replace(new RegExp(`^${closer}:0-${closer}:3 (.*)'end'$`), `${closer}:0-${closer}:1 $1'}'`),
  );
};

const define = (body: string) => `define X {\n${body}}\nscene start\nend\n`;

function positionAt(text: string, offset: number) {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines[lines.length - 1]!.length };
}

const PADDING = "function padding()\n  local p = 0\nend\n";

function expectIncrementalEqualsCold(text: string): void {
  const padded = PADDING + text;
  const body = padded.indexOf("\n", PADDING.length) + 1;
  for (const [offset, removed, insert] of [
    [padded.indexOf("0"), 1, "10000000000"],
    [body, 0, "  z = 1\n"],
    [padded.indexOf("\n", body), 0, " "],
  ] as const) {
    const compiler = newCompiler(padded);
    compiler.compile({ textDocument: { uri: URI } } as never);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: positionAt(padded, offset), end: positionAt(padded, offset + removed) }, text: insert }],
    } as never);
    const edited = padded.slice(0, offset) + insert + padded.slice(offset + removed);
    expect(errorsOf(compiler), `after ${JSON.stringify(insert)}`).toEqual(errorsOf(newCompiler(edited)));
  }
}

const BODIES: string[] = [
  "  y = print(1 2 3)\n",
  "  y = print(1 2 3)\n  z = 2\n",
  "  y = (1 +)\n",
  "  y = print(1 +)\n  z = 2\n",
  "  y = print(1, 2\n",
  "  y = print(1,\n    2 3)\n",
  "  y = 1 +\n    print(2 3)\n",
  "  y = `a {1 2}`\n",
  "  y = print(`a {1 2}`, 3 4)\n",
  "  y = print(x., 1 2)\n",
];

describe("a define body property reports every Luau error of its value once (I-1500)", () => {
  for (const body of BODIES) {
    test(JSON.stringify(body), () => {
      const text = define(body);
      expect(official(body), "the value has errors").not.toEqual([]);
      expect(errors(text)).toEqual(official(body));
      expectIncrementalEqualsCold(text);
    });
  }

  test("an unclosed table value takes the define's `}`, and the define reports its missing `}`", () => {
    const text = define("  y = {1, 2\n");
    expect(errors(text)).toEqual([expect.stringMatching(/^0:0-0:10 This define is missing its closing `}`/)]);
    expectIncrementalEqualsCold(text);
  });

  test("a property followed by a call on its line reports its value's error once", () => {
    const body = "  y = print(1 2); print(3 4)\n";
    const text = define(body);
    const [error] = official(body);
    expect(error).toBe("1:14-1:15 Expected ')' (to close '(' at column 12), got '2'");
    expect(errors(text).filter((e) => e === error)).toEqual([error]);
    expectIncrementalEqualsCold(text);
  });

  const BROKEN_BODY = "  y = print(1 2 3)\n  z = (1 +)\n";
  const BROKEN: [form: string, text: string, header: string][] = [
    ["no name", `define {\n${BROKEN_BODY}}\n`, "This define has no name"],
    ["an unreadable name", `define 2hero {\n${BROKEN_BODY}}\n`, "`2` cannot be a define name"],
    ["a parent that cannot be read", `define X as true {\n${BROKEN_BODY}}\n`, "cannot be an `as` parent"],
    ["a missing `}`", `define X {\n${BROKEN_BODY}`, "missing its closing `}`"],
  ];
  for (const [form, text, header] of BROKEN) {
    test(`a define with ${form} reports its properties' errors`, () => {
      const reported = errors(text);
      expect(reported.filter((e) => e.includes(header)), reported.join("\n")).toHaveLength(1);
      expect(reported.filter((e) => !e.startsWith("0:") && !e.includes(header))).toEqual(official(BROKEN_BODY));
      expectIncrementalEqualsCold(text);
    });
  }

  test("a property Luau reads reports nothing", () => {
    for (const body of ["  y = print(1, 2)\n", "  y = 1 +\n    2\n", "  y = `a {x}`\n"]) {
      expect(official(body), body).toEqual([]);
      expect(errors(define(body)), body).toEqual([]);
    }
  });
});

const NAMELESS_KEYS: string[] = ["(@hover)", "(.title)", "(stats)", '["y"]', "[1 + 2]", "declare y", "read y", "store [1]", "if", "名"];
const KEYED_VALUES: string[] = [
  "{\n    opacity = 1 +\n  }\n",
  "{\n    opacity = print(1 2 3)\n  }\n",
  "{\n    opacity = (\n  }\n",
  "{\n    opacity = 1 2\n  }\n",
  "{\n    opacity = 1 +,\n    color = 2 *\n  }\n",
  "{\n    opacity = `a {1 2}`\n  }\n",
  "{ opacity = 1 + }\n",
  "{ opacity = print(1 2 3) }\n",
  "{ opacity = ( }\n",
  "{ opacity = 1 2 }\n",
  "print(1 2 3)\n",
  "print(1 2 3)\n  z = 2\n",
  "1 +\n",
  "x.\n",
];

describe("a define property whose key Luau cannot assign to reports every Luau error of its value once (I-3699)", () => {
  for (const key of NAMELESS_KEYS) {
    test(key, () => {
      for (const value of KEYED_VALUES) {
        const expected = official(`  ${"y".repeat(key.length)} = ${value}`);
        expect(expected, "the value has errors").not.toEqual([]);
        expect(errors(define(`  ${key} = ${value}`)), value).toEqual(expected);
      }
      expectIncrementalEqualsCold(define(`  ${key} = ${KEYED_VALUES[0]}`));
      expectIncrementalEqualsCold(define(`  ${key} = ${KEYED_VALUES[1]}`));
    });
  }

  const nested = (header: string, open: string, key: string) =>
    `${header} {\n  ${open} {\n    ${key} = {\n      opacity = print(1 2)\n    }\n  }\n}\nscene start\nend\n`;

  for (const [header, open, key, name] of [
    ["define style.s", "inner", "(@hover)", "yyyyyyyy"],
    ["define animation.f", "keyframes", "(from)", "from"],
    ["define character.h", "inner", "(stats)", "yyyyyyy"],
  ] as const) {
    test(`${key} in a block of \`${header}\` reports what a name key does`, () => {
      const expected = ["3:24-3:25 Expected ')' (to close '(' at column 22), got '2'"];
      expect(errors(nested(header, open, name)), name).toEqual(expected);
      expect(errors(nested(header, open, key)), key).toEqual(expected);
      expectIncrementalEqualsCold(nested(header, open, key));
    });
  }

  test("a property's errors stop at the next field on its line", () => {
    const error = "1:17-1:18 Expected '}' (to close '{' at column 10), got '2'";
    for (const next of ["(.b) = 3", "(.b) { c = 1 }", "z = 3"]) {
      for (const key of ["(.a)", "yyyy"]) {
        const text = define(`  ${key} = { a = 1 2 }, ${next}\n`);
        expect(errors(text), text).toEqual([error]);
      }
    }
    expect(errors(define("  (.a) = { a = 1 2 }, (.b) = { c = 1 2 }\n"))).toEqual([
      error,
      "1:37-1:38 Expected '}' (to close '{' at column 30), got '2'",
    ]);
  });

  test("a parenthesised key that holds an assignment keeps the property's own value", () => {
    const styled = (value: string) => `define style.s {\n  (@click={ x = 1 }) = ${value}\n}\nscene start\nend\n`;
    expect(errors(styled("{ opacity = 1 + }"))).toEqual(["1:39-1:40 Expected identifier when parsing expression, got '}'"]);
    const { program } = newCompiler(styled("{ opacity = 1 }")).compile({ textDocument: { uri: URI } } as never);
    expect(program.context?.["style"]?.["s"]).toMatchObject({ "@click={ x = 1 }": { opacity: "1" } });
  });

  test("a computed key that holds an assignment leaves the property's own value read", () => {
    const key = '[(function() local a = 1 return "k" end)()]';
    expect(errors(define(`  ${key} = print(1 2 3)\n`))).toEqual(official(`  ${"y".repeat(key.length)} = print(1 2 3)\n`));
  });

  test("a mistake inside a computed key is reported beside the value's", () => {
    for (const [key, at, token] of [["[1 +]", 6, "]"], ["[not]", 6, "]"], ["[f(1 +)]", 8, ")"], ["[{ a = 1 + }]", 13, "}"]] as const) {
      const error = `1:${at}-1:${at + 1} Expected identifier when parsing expression, got '${token}'`;
      expect(errors(define(`  ${key} = 3\n`)), key).toContain(error);
      expect(errors(define(`  ${key} = print(1 2 3)\n`)), key).toEqual([error, ...official(`  ${"y".repeat(key.length)} = print(1 2 3)\n`)]);
    }
  });

  test("a hyphen in a config table's key is one error on the key, beside the table's other errors", () => {
    const name = "1:15-1:18 A name holds letters, digits and underscores, not hyphens: write `_` where this name has `-`.";
    const styled = (body: string) => define(body).replace("define X", "define style.s");
    for (const key of ["(@hover)", "yyyyyyyy"]) {
      expect(errors(styled(`  ${key} = { a-b = 1 }\n`)), key).toEqual([name]);
      expect(errors(styled(`  ${key} = { a-b = 1 + }\n`)), key).toEqual([
        name,
        "1:25-1:26 Expected identifier when parsing expression, got '}'",
      ]);
    }
  });

  test("a value Luau reads reports nothing", () => {
    for (const key of ["(@hover)", '["y"]', "[1 + 2]", "read y"]) {
      for (const value of ["{\n    opacity = 1\n  }\n", "print(1, 2)\n", "1 +\n    2\n"]) {
        expect(errors(define(`  ${key} = ${value}`)), `${key} = ${value}`).toEqual([]);
      }
    }
  });
});

const UNCLOSED_BODIES: string[] = [
  "  y = (\n",
  "  y = (1\n",
  "  y = ((1)\n",
  "  y = -(1\n",
  "  y = 1 + (2\n",
  "  y = f((1\n",
  "  y = (1 -- note\n\n",
  "  y = (\n  z = (2\n",
  "  y = (1\n  z = 2\n",
  "  y = (1\n  t.f(2 +)\n",
  "  y = 1\n  z = (2\n",
  "  y = 1\n  t.f((2\n",
  "  y = 1\n  t.a = (2\n",
];

const CONTROL_BODIES: string[] = [
  "  y = 1 +\n",
  "  y = print(1\n",
  "  y = 1\n  t.f(2 +)\n",
  "  y = 1\n  t.f(1 2 3)\n  z = 1 +\n",
];

describe("a define property whose value leaves a `(` open reports it at the token Luau stops on (I-3973)", () => {
  for (const body of [...UNCLOSED_BODIES, ...CONTROL_BODIES]) {
    test(JSON.stringify(body), () => {
      const text = define(body);
      expect(official(body), "the value has errors").not.toEqual([]);
      expect(errors(text)).toEqual(official(body));
      expectIncrementalEqualsCold(text);
    });
  }

  for (const [text, expected] of [
    ["define style.s {\n  opacity = (\n}\n", "2:0-2:1 Expected identifier when parsing expression, got '}'"],
    ["define style.s {\n  opacity = (1\n}\n", "2:0-2:1 Expected ')' (to close '(' at line 2), got '}'"],
    ["define style.s {\n  hover {\n    opacity = (\n  }\n}\n", "3:2-3:3 Expected identifier when parsing expression, got '}'"],
    ["define style.s {\n  hover {\n    opacity = (1\n  }\n  color = 2\n}\n", "3:2-3:3 Expected ')' (to close '(' at line 3), got '}'"],
    ["define style.s { opacity = (1 }\n", "0:30-0:31 Expected ')' (to close '(' at column 28), got '}'"],
    ["define style.s { hover { opacity = (1 } }\n", "0:38-0:39 Expected ')' (to close '(' at column 36), got '}'"],
  ] as const) {
    test(JSON.stringify(text), () => {
      expect(errors(`${text}scene start\nend\n`)).toEqual([expected]);
    });
  }
});
