import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { dumpTree, stripAnsi } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const CONTROLS = {
  match: "alpha",
  plural: "string",
  queue: "alpha",
  cycle: "alpha",
  chain: "alpha",
  shuffle: "alphabe",
} as const;
type Word = keyof typeof CONTROLS;
const WORDS = Object.keys(CONTROLS) as Word[];

const HEAD = "store gold = 1\nstore i = 1\nstore WORD = {4, {7, name = \"deep\"}}\n\n";
const scene = (body: string) => `${HEAD}scene start\n${body}\n  After.\nend\n`;
const fn = (body: string) => `${HEAD}function f()\n${body}\n  return 3\nend\n\nscene start\n  Value {f()}.\nend\n`;

const STORY_LINE = "a story line";

const PLACES: [string, (e: string) => string][] = [
  ["a story if", (e) => scene(`  if ${e} then\n    Hi.\n  end`)],
  ["a story elseif", (e) => scene(`  if gold == 2 then\n    Hi.\n  elseif ${e} then\n    Ho.\n  end`)],
  ["a story while", (e) => scene(`  while ${e} do\n    Hi.\n    break\n  end`)],
  ["a story for in", (e) => scene(`  for x in ${e} do\n    Hi.\n  end`)],
  ["a story for range", (e) => scene(`  for x = 1, ${e} do\n    Hi.\n  end`)],
  ["a story until", (e) => scene(`  repeat\n    Hi.\n  until ${e}`)],
  ["an interpolation", (e) => scene(`  Hi {${e}}.`)],
  ["a top-level store", (e) => `${HEAD}store z = ${e}\n\nscene start\n  After.\nend\n`],
  ["a story assignment", (e) => scene(`  gold = ${e}`)],
  [STORY_LINE, (e) => scene(`  ${e}`)],
  ["a story assignment's target", (e) => scene(`  ${e} = 5`)],
  ["an alternator's arm", (e) => scene(`  Hi {cycle | ${e} | "b" end}.`)],
  ["a parenthesized story if", (e) => scene(`  if (${e}) then\n    Hi.\n  end`)],
  ["a function's if", (e) => fn(`  if ${e} then\n    gold = 2\n  end`)],
  ["a function's while", (e) => fn(`  while ${e} do\n    break\n  end`)],
  ["a function's for in", (e) => fn(`  for x in ${e} do\n    gold = 2\n  end`)],
  ["a function's until", (e) => fn(`  repeat\n    gold = 2\n  until ${e}`)],
  ["a function's local", (e) => fn(`  local b = ${e}`)],
  ["a function's assignment target", (e) => fn(`  ${e} = 5`)],
];

const PATHS = ["WORD[1]", "WORD [1]", "WORD[1][2]", "WORD[2].name", "WORD[i] == 2", "not WORD[1]", "WORD[WORD[1]]", 'WORD["k"]', "WORD[1", "WORD[1] | 1 end", "WORD[1]| 1 | 2 end"];

const spell = (text: string, name: string) => text.replaceAll("WORD", name);
const tree = (text: string) => stripAnsi(dumpTree(text));

function errorsOf(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return errorsFrom(compiler);
}

function errorsFrom(compiler: SparkdownCompiler): string[] {
  const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => {
      const message = typeof d.message === "string" ? d.message : (d.message as { value: string }).value;
      return `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${message}`;
    })
    .sort();
}

function play(text: string, context: RecordingContext) {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: story.ContinueMaximally() };
}

describe.each(WORDS)("`%s` before an index is a name (I-4014)", (word) => {
  const control = CONTROLS[word];
  const asWord = (text: string) => text.replace(new RegExp(`\\b${control}\\b`, "g"), word);

  test.each(PLACES)("in %s it reads as any other name does", (name, place) => {
    for (const path of PATHS) {
      const text = place(path);
      expect(tree(spell(text, word)), path).toBe(asWord(tree(spell(text, control))));
    }
    const text = place("WORD[1]");
    if (name === STORY_LINE) {
      expect(errorsOf(spell(text, word))).toEqual([expect.stringContaining(`To show this line as text, write \`\\${word}[1]\`.`)]);
    } else {
      expect(errorsOf(spell(text, word))).toEqual(errorsOf(spell(text, control)).map(asWord));
    }
  });

  test("it plays the values it indexes", (context) => {
    const text = scene(
      [
        "  if WORD[1] == 4 then",
        "    If {WORD[1]}.",
        "  end",
        "  if gold == 2 then",
        "    No.",
        "  elseif WORD[2][1] == 7 then",
        "    Elseif {WORD[2].name}.",
        "  end",
        "  while WORD[1] < 6 do",
        "    WORD[1] = WORD[1] + 1",
        "  end",
        "  for x in WORD[2] do",
        "    For {x}.",
        "    break",
        "  end",
        "  repeat",
        "    Until {WORD[1]}.",
        "  until WORD[1]",
      ].join("\n"),
    ).replace("scene start", "store z = WORD[1]\n\nscene start\n  Store {z}.");
    expect(play(spell(text, word), context)).toEqual({
      errors: [],
      output: "Store 4.\nIf 4.\nElseif deep.\nFor 1.\nUntil 6.\nAfter.\n",
    });
  });

  test.each(PLACES)("in %s, typing the index reads as a new parse does", (_, place) => {
    const text = spell(place("WORD"), word);
    const editor = new Editor(openRegistry(URI, text), URI, text);
    const start = spell(place("@"), word).indexOf("@") + word.length;
    ["[", "1", "]"].forEach((char, i) => {
      editor.replace(start + i, start + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${char}`);
    });
    expect(editor.text).toBe(spell(place("WORD[1]"), word));
    editor.replace(start, start + 3, "");
    expectParity(editor.registry, URI, editor.text, "index removed");
  });

  test("typing the index reports what a new compile does", () => {
    const text = spell(scene("  if WORD then\n    Hi.\n  end"), word);
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    expect(errorsFrom(compiler)).toEqual([]);
    const column = `  if ${word}`.length;
    const line = text.split("\n").findIndex((l) => l.startsWith("  if "));
    let typed = "";
    for (const char of "[1]") {
      const at = { line, character: column + typed.length };
      typed += char;
      compiler.updateDocument({
        textDocument: { uri: URI, version: 1 + typed.length },
        contentChanges: [{ range: { start: at, end: at }, text: char }],
      } as never);
      expect(errorsFrom(compiler), typed).toEqual(errorsOf(text.replace(`if ${word}`, `if ${word}${typed}`)));
    }
    expect(errorsFrom(compiler)).toEqual([]);
  });

  test.each(PLACES.filter(([name]) => !/story line|target/.test(name)))("in %s its arms still make it an alternator", (_, place) => {
    for (const form of ["WORD | 1 | 2 end", "WORD i | 1 end", "WORD (i) | 1 end", "WORD [[k]] | 1 end", "WORD alpha[1] | 1 end"]) {
      const text = spell(place(form), word);
      expect(tree(text), form).toMatch(/LuauControlKeyword \[\d+\.\.\d+\]: "(?:match|plural|queue|cycle|chain|shuffle)"[^]*AlternatorArms \[/);
      const at = text.indexOf(spell(form, word), text.indexOf("\n\n"));
      expect(tree(text), form).toContain(`LuauControlKeyword [${at}..${at + word.length}]: "${word}"`);
    }
  });

  test("both engines give an index the same scopes", async () => {
    const result = await compareEnginesFull(spell(scene("  if WORD[1] then\n    Hi {WORD[1][2]}.\n  end\n  WORD[1] = 5\n  match [[k]]\n    | k => Hi.\n  end"), word));
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });
});

test("`shuffle` before an indexed sequential word keeps the word's index whole", () => {
  const text = scene("  Hi {shuffle queue[1] | 1 end}.").replaceAll("WORD", "queue");
  expect(tree(text)).toMatch(/LuauVariableName \[\d+\.\.\d+\]: "queue"[^]*LuauVariableName \[\d+\.\.\d+\]: "queue"/);
  expect(tree(text)).toMatch(/AlternatorArms \[/);
  expect(errorsOf(text)).toEqual([expect.stringContaining("A `shuffle` takes no value before its first `|`")]);
});
