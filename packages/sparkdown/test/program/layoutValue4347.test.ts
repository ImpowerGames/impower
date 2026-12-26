import { describe, expect, test } from "vitest";
import { OWN_KEYWORD_KINDS } from "../../src/compiler/syntax/defineSyntax";
import { compileScript, errorsOf, MAIN_URI, programCompiler, warningsOf } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""];

const script = (...lines: string[]) => [...lines, ...SCENE].join("\n");

const compiled = (lines: string[], seedBuiltinsIntoStory = true) => compileScript(script(...lines), { seedBuiltinsIntoStory }).program;

const messagesOf = (lines: string[], seedBuiltinsIntoStory = true) => {
  const program = compiled(lines, seedBuiltinsIntoStory);
  return [...errorsOf(program), ...warningsOf(program)];
};

const missing = (path: string, match?: string) =>
  `Cannot find item or path named \`${path}\`${match ? `. Did you mean \`${match}\`?` : ""}`;

const PLACES: [place: string, before: string[], write: (value: string) => string][] = [
  ["a kind's own block", [], (value) => `define tool { declare c = ${value} }`],
  ["a property without `declare`", [], (value) => `define tool { c = ${value} }`],
  ["a definition", ["define tool { }"], (value) => `define tool.saw { declare c = ${value} }`],
  ["an override of a kind", ["define tool { c: any = 1 }"], (value) => `override tool { c = ${value} }`],
  ["an override", ["define tool { }", "define tool.saw { declare c: any = 1 }"], (value) => `override tool.saw { c = ${value} }`],
  ["a replace", ["define tool { }", "define tool.saw { declare c: any = 1 }"], (value) => `replace tool.saw { c = ${value} }`],
  ["a table", [], (value) => `define tool { declare c = { a = ${value} } }`],
  ["a list", [], (value) => `define tool { declare c = { ${value} } }`],
  ["a nested block", [], (value) => `define tool { declare c { a = ${value} } }`],
];

describe.each([...OWN_KEYWORD_KINDS])("a definition value that names a %s (I-4347)", (kind) => {
  const shop = `${kind} shop { text "x" }`;
  const inTable = (value: string) => `define tool { declare c = { a = ${value} } }`;

  test.each(PLACES)("is silent for a declared one and reports a misspelt one once in %s", (_place, before, write) => {
    for (const seeded of [true, false]) {
      const read = (name: string) => messagesOf([shop, ...before, write(`${kind}.${name}`)], seeded);
      expect(read("shop")).toEqual([]);
      expect(read("shpo")).toEqual([[before.length + 1, missing(`${kind}.shpo`, `${kind}.shop`)]]);
      expect(read("nothing")).toEqual([[before.length + 1, missing(`${kind}.nothing`)]]);
    }
  });

  test("is silent for one declared further down", () => {
    expect(messagesOf([`define tool { declare c = ${kind}.shop }`, shop])).toEqual([]);
  });

  test.each(["", " :: any"])("offers the close name as a quick fix on the name alone%s", (cast) => {
    const line = `define tool { declare c = { a = ${kind}.shpo${cast} } }`;
    const { diagnostics } = compiled([shop, line]);
    const found = Object.values(diagnostics ?? {}).flat().map(({ data, range }) => [data, line.slice(range.start.character, range.end.character)]);
    const closeMatch = expect.objectContaining({ match: `${kind}.shop` });
    expect(found).toEqual([[expect.objectContaining({ closeMatch }), `${kind}.shpo`]]);
  });

  test("warns about a longer path only when its first name is unknown", () => {
    const warnings = (value: string) => warningsOf(compiled([shop, inTable(value)]));
    expect(warnings(`${kind}.shop.title`)).toEqual([]);
    expect(warnings(`${kind}.shpo.title`)).toEqual([[1, missing(`${kind}.shpo.title`, `${kind}.shop.title`)]]);
  });

  test("keeps one error for a longer path, which cannot be read", () => {
    const messages = (line: string) => messagesOf([shop, line]);
    expect(messages(`define tool { declare c = ${kind}.shop.title }`)).toEqual([[1, missing(`${kind}.shop.title`)]]);
    expect(messages(`define tool { declare c = ${kind}.shpo.title }`)).toEqual([[1, missing(`${kind}.shpo.title`)]]);
    expect(messages(inTable(`${kind}.shop.title`))).toEqual([[1, expect.stringContaining("attempt to index nil")]]);
  });

  test("keeps the one error of a property that holds a number", () => {
    const lines = [shop, "define tool { c = 1 }", `define tool.saw { c = ${kind}.shpo }`];
    expect(messagesOf(lines)).toEqual([[2, "Cannot assign 'object' to 'number' property"]]);
  });

  test("is silent for a parameter or a local of the same name", () => {
    const body = [`  define tool { c = ${kind}.shpo, d = { ${kind}.shpo.deep } }`, "  return tool", "end"];
    expect(messagesOf([shop, `function _f(${kind})`, ...body])).toEqual([]);
    expect(messagesOf([shop, "function _f()", `  local ${kind} = { shpo = { deep = 1 } }`, ...body])).toEqual([]);
    expect(warningsOf(compiled([shop, "function _f()", ...body]))).toHaveLength(2);
  });

  test("follows a rename in another file", () => {
    const OTHER_URI = "inmemory:///other.sd";
    const names = ["shop", "shpo", "shop"];
    const other = (name: string) => `${kind} ${name} { text "x" }\n`;
    const main = script(`define tool { declare c = ${kind}.shop }`);
    const session = programCompiler({ [MAIN_URI]: main, [OTHER_URI]: other("shop") });
    const seen = names.map((name, index) => {
      if (index > 0) {
        const start = kind.length + 1;
        session.compiler.updateDocument({
          textDocument: { uri: OTHER_URI, version: index + 1 },
          contentChanges: [{ range: { start: { line: 0, character: start }, end: { line: 0, character: start + 4 } }, text: name }],
        } as never);
      }
      return warningsOf(session.compile().program);
    });
    const fresh = names.map((name) => warningsOf(programCompiler({ [MAIN_URI]: main, [OTHER_URI]: other(name) }).compile().program));
    expect(seen).toEqual([[], [[0, missing(`${kind}.shop`, `${kind}.shpo`)]], []]);
    expect(seen).toEqual(fresh);
  });
});

test("a built-in layout is silent as a definition value (I-4347)", () => {
  expect(messagesOf(["define tool { declare c = layout.main, declare d = { layout.main } }"])).toEqual([]);
});

test("script code that reads a layout keeps its warning (I-4347)", () => {
  const lines = ['layout shop { text "x" }', "function _f()", "  return layout.shop", "end"];
  expect(messagesOf(lines)).toEqual([[2, missing("layout.shop")]]);
});

test("a parameter named as a kind is not read as the kind (I-4347)", () => {
  const lines = ["define ware { price = 1 }", "function _f(ware)", "  define tool { c = ware.prcie }", "  return tool", "end"];
  expect(messagesOf(lines)).toEqual([]);
});
