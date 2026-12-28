import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { compareEnginesFull, formatDivergences, treeScopeStackAt, vscodeScopeStacksPerChar } from "./scopeEquality";

const URI = "inmemory:///main.sd";
const HEAD =
  "define item {\n  sharpness = 3\n  function describe()\n    return 1\n  end\n}\n\ndefine item.sword {\n  sharpness = 8\n}\n\nstore x = 1\n\n";

const PLACES: [string, (form: string) => string][] = [
  ["a function's local", (form) => `${HEAD}function f()\n  local a = ${form}\n  return a\nend\n`],
  ["a function's return", (form) => `${HEAD}function f()\n  return ${form}\nend\n`],
  ["a call's argument", (form) => `${HEAD}function f()\n  print(${form}, 1)\nend\n`],
  ["a marked local", (form) => `${HEAD}scene start\n  & local a = ${form}\n  Hello.\nend\n`],
  ["a marked assignment", (form) => `${HEAD}scene start\n  & x = ${form}\n  Hello.\nend\n`],
  ["an interpolation", (form) => `${HEAD}scene start\n  It is {${form}} now.\nend\n`],
  ["a story if", (form) => `${HEAD}scene start\n  if ${form} then\n    Hello.\n  end\nend\n`],
  ["a match's subject", (form) => `${HEAD}scene start\n  It is {match ${form} | 3 => "three" | other => "other" end}.\nend\n`],
  ["a top-level store", (form) => `${HEAD}store a = ${form}\n\nscene start\n  It is {a}.\nend\n`],
  ["a define's field", (form) => `${HEAD}define other {\n  a = ${form}\n  b = 1\n}\n`],
];

const NAMES = ["item", "item.sword"];
const SUFFIXES = [
  '["sharpness"]',
  ' ["sharpness"]',
  " .sharpness",
  ". sharpness",
  '["sharpness"] .sharpness',
  ' ["sharpness"] + 2',
  " --[[note]] .sharpness",
  '--[==[note]==]["sharpness"]',
  ":describe()",
  "().sharpness",
  "{ a = 1 }.sharpness",
  '{ a = 1 }["sharpness"]',
  ' "a" .sharpness',
  " [[a]].sharpness",
];
const FORMS = [...NAMES.flatMap((name) => SUFFIXES.map((suffix) => `new ${name}${suffix}`)), "new item.sword.sharpness"];

const PROPERTY_SCOPE = "variable.other.property.luau";

function unreadNodes(source: string): string[] {
  const found: string[] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (/invalid|error|unread/i.test(node.name)) found.push(`${node.name} ${JSON.stringify(source.slice(node.from, node.to))}`);
    },
  });
  return found;
}

function diagnosticsOf(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
  return (program.diagnostics?.[URI] ?? []).map(({ message }) =>
    typeof message === "string" ? message : (message as { value: string }).value,
  );
}

describe("what follows `new` and a definition's name (I-4506)", () => {
  describe.each(PLACES)("in %s", (_, place) => {
    test.each(FORMS)("`%s` is read as an expression by both engines", async (form) => {
      const source = place(form);
      expect(unreadNodes(source)).toEqual([]);
      const scopes = (await vscodeScopeStacksPerChar(source)).flat();
      expect(scopes.filter((scope) => /invalid|illegal/.test(scope))).toEqual([]);
      const { divergences } = await compareEnginesFull(source);
      expect(divergences, formatDivergences(source, divergences)).toEqual([]);
    });

    test.each(["new item .sharpness", "new item. sharpness", "new item.sword.sharpness", "new item.sword .sharpness"])(
      "`%s` colours the last name as a property",
      (form) => {
        const source = place(form);
        const offset = source.indexOf(form) + form.lastIndexOf("sharpness");
        expect(treeScopeStackAt(parseSource(source), offset)).toContain(PROPERTY_SCOPE);
      },
    );

    test("`new item.sharpness` still names a definition", () => {
      const source = place("new item.sharpness");
      const offset = source.indexOf("new item.sharpness") + "new item.".length;
      expect(treeScopeStackAt(parseSource(source), offset)).toContain("entity.name.type.new.luau");
    });
  });

  test.each(["new item[\"sharpness\"]", "new item.sword .sharpness", "new item.sword.sharpness"])("a top-level store takes `%s`", (form) => {
    expect(diagnosticsOf(`${HEAD}store a = ${form}\n\nscene start\n  It is {a}.\nend\n`)).toEqual([]);
  });

  test("the compiler reports nothing for a form", () => {
    const place = (form: string) => `${PLACES[0]![1](form)}\nscene start\n  It is {f()}.\nend\n`;
    expect(Object.fromEntries(FORMS.map((form) => [form, diagnosticsOf(place(form))]))).toEqual(
      Object.fromEntries(FORMS.map((form) => [form, []])),
    );
  });

  test("a line of story text shows the value and no text of the form", (context) => {
    const text = `${HEAD}scene start\n  & local a = new item ["sharpness"]\n  It is {new item["sharpness"]}, {new item .sharpness}, {new item.sword.sharpness} and {a}.\n  A {match new item["sharpness"] | 3 => "three" | other => "other" end}.\nend\n`;
    const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
    expect({ errors: errorMessages, output: story.ContinueMaximally() }).toEqual({ errors: [], output: "It is 3, 3, 8 and 3.\nA three.\n" });
  });

  test.each(PLACES)("in %s, typing the index reads as a new parse does", (_, place) => {
    const text = place("new item");
    const editor = new Editor(openRegistry(URI, text), URI, text);
    const start = place("@").lastIndexOf("@") + "new item".length;
    [..."[1]"].forEach((char, i) => {
      editor.replace(start + i, start + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${char}`);
    });
    expect(editor.text).toBe(place("new item[1]"));
  });

  test.each(["new item.", "new item.sword ."])("the dot of an unfinished `%s` is still coloured as an error", (form) => {
    expect(unreadNodes(PLACES[0]![1](form))).not.toEqual([]);
  });
});
