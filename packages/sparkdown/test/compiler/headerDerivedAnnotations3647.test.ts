import { afterEach, describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { ColorAnnotator } from "../../src/compiler/documents/annotators/ColorAnnotator";
import { FormattingAnnotator } from "../../src/compiler/documents/annotators/FormattingAnnotator";
import { ReferenceAnnotator } from "../../src/compiler/documents/annotators/ReferenceAnnotator";
import { ValidationAnnotator } from "../../src/compiler/documents/annotators/ValidationAnnotator";
import type { SparkdownAnnotators } from "../../src/compiler/documents/SparkdownCombinedAnnotator";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { programContent } from "../programListing";

const URI = "inmemory:///main.sd";

const ANNOTATE: (keyof SparkdownAnnotators)[] = [
  "characters",
  "colors",
  "declarations",
  "formatting",
  "links",
  "lenses",
  "references",
  "semantics",
  "validations",
  "implicits",
];

function open(text: string) {
  const registry = new SparkdownDocumentRegistry(ANNOTATE);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return registry;
}

function positionAt(text: string, offset: number) {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines.at(-1)!.length };
}

let version = 2;

function changeOf(text: string, from: number, to: number, insert: string) {
  return {
    textDocument: { uri: URI, version: version++ },
    contentChanges: [{ range: { start: positionAt(text, from), end: positionAt(text, to) }, text: insert }],
  };
}

function edit(registry: SparkdownDocumentRegistry, text: string, from: number, to: number, insert: string) {
  registry.update(changeOf(text, from, to, insert));
  return text.slice(0, from) + insert + text.slice(to);
}

function spanOf(text: string, find: string): [from: number, to: number] {
  const from = text.indexOf(find);
  expect(from, `${find} is in the script`).toBeGreaterThanOrEqual(0);
  return [from, from + find.length];
}

function annotationsOf(annotations: ReturnType<SparkdownDocumentRegistry["annotations"]>): string[] {
  return ANNOTATE.flatMap((key) => {
    const found: string[] = [];
    for (const iter = annotations[key].iter(0); iter.value; iter.next()) {
      found.push(`${key} ${iter.from}-${iter.to} ${JSON.stringify(iter.value.type)}`);
    }
    return found;
  });
}

function expectSameAsCold(registry: SparkdownDocumentRegistry, text: string, label = text) {
  const cold = open(text);
  expect(registry.tree(URI)!.toString(), `${label}: tree`).toBe(cold.tree(URI)!.toString());
  expect(annotationsOf(registry.annotations(URI)), label).toEqual(annotationsOf(cold.annotations(URI)));
}

const lines = (count: number, line: (i: number) => string) => Array.from({ length: count }, (_, i) => line(i)).join("\n");

const LAYOUT = "layout main {\n  row big {\n    text title\n\n    box {\n      label caption\n    }\n  }\n}\n";
const STYLE = 'define style.card {\n  (@hovered) {\n    color = "red"\n  }\n}\n';
const FRAMES = `define style.card {\n  frames = {\n${lines(12, (i) => `    { step_${i} = ${i} }`)}\n  }\n}\n`;

const RENAMES: [name: string, script: string, find: string, insert: string][] = [
  ["a block's key", 'define style.card {\n  (> text) {\n    text_color = "white"\n    size = 2\n  }\n}\n', "> text", "> label"],
  ["a definition with nested keys", STYLE, "card", "cart"],
  ["a definition with plain keys", 'define character.mara {\n  name = "MARA"\n  color = "teal"\n}\n', "mara", "sara"],
  ["a definition with a store field", "define character.companion {\n  store trust = 0\n}\n", "companion", "compaxnion"],
  ["a kind with its own body", "define mood {\n  level = 1\n  calm = 2\n}\n", "mood", "moods"],
  ["a layout", LAYOUT, "main", "menu"],
  ["an element with a block", LAYOUT, "row", "column"],
  ["an element's class", LAYOUT, "big", "tall"],
  ["a style's kind to one without colors", 'define --[[ a ]] style.other {\n  color = "blue"\n}\n', "style", "character"],
  ["a kind to a style's", 'define --[[ a ]] character.other {\n  color = "blue"\n}\n', "character", "style"],
  ["a kind to a character's", 'define --[[ a ]] style.other {\n  color = "blue"\n  aliases = { finn }\n}\n', "style", "character"],
  ["a kind to a style's, over a hyphenated state", "define --[[ a ]] mood.other {\n  size = 1\n  (@is-open) {\n    size = 2\n  }\n}\n", "mood", "style"],
  ["a definition to an amendment", 'define character.mara {\n  name = "M"\n  color = "teal"\n}\n', "define", "override define"],
];

const SHORT_SCRIPTS: [script: string, from: number, to: number, insert: string][] = [
  ["define to{\n)r=", 8, 8, "."],
  ["layout a{\n e", 8, 8, "e"],
  ["layout d{\n t", 7, 7, "x"],
  ["define{(){\n1a=", 8, 8, "|"],
  ["define ro{\n\nt=", 8, 8, "}"],
  ["layout ht{\n t", 8, 8, "  "],
  ['define--[==[]==]style.other {\n"b', 17, 28, ""],
  ["define ro{\nx n=", 8, 8, "-"],
  ["layout om{\n b", 8, 8, "  "],
  ["layout cx{\n t", 8, 8, "  "],
  ["layout m{to{\n d", 10, 10, "\n"],
  ["define {\n]r=", 7, 7, "e"],
  ["define ve{=\n i=", 8, 8, ")"],
];

const CONTINUED = 'component card {\n  image #width=100\n    #height=50\n    .wide\n    .tall\n    "ui_box"\n  text "after"\n}\n';

const CONTINUED_EDITS: [name: string, script: string, find: string, insert: string][] = [
  ["is renamed from an image", CONTINUED, "image", "text"],
  ["is renamed to an image", CONTINUED.replace("image", "text"), "text", "image"],
  ["is removed", CONTINUED, "  image #width=100\n", ""],
  ["gains a block", CONTINUED, "#width=100", "{ slot }"],
  ["is directly above the content", 'component card {\n  image #width=100\n    "ui_box"\n}\n', "image", "text"],
  ["gives way to another element", CONTINUED, "    .wide\n", "    .wide\n  text\n"],
];

const SCRIPT = [
  STYLE,
  FRAMES,
  'define character.mara {\n  name = "MARA"\n  color = "teal"\n  stats {\n    trust = 1\n    deep {\n      more = 2\n    }\n  }\n}\n',
  "define mood {\n  level = 1\n  function up(a)\n    return a + 1\n  end\n}\n",
  LAYOUT,
  "component button {\n  row {\n    text caption\n  }\n}\n",
  CONTINUED,
].join("\n");

const DEFINITION = /Luau(?:Define|Layout|Screen|Component)$/;

function nestsDefinition(registry: SparkdownDocumentRegistry): boolean {
  let open = 0;
  let nests = false;
  registry.tree(URI)!.iterate({
    enter: ({ name }) => {
      if (DEFINITION.test(name) && open++ > 0) nests = true;
    },
    leave: ({ name }) => {
      if (DEFINITION.test(name)) open--;
    },
  });
  return nests;
}

function nodesEntered(annotator: { prototype: { enter: (...args: never[]) => unknown } }, work: () => void): number {
  const enter = vi.spyOn(annotator.prototype, "enter");
  work();
  const { length } = enter.mock.calls;
  enter.mockRestore();
  return length;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("annotations that take their meaning from a header above them (I-3647)", () => {
  it.each(RENAMES)("follow a change of %s", (_name, script, find, insert) => {
    const registry = open(script);
    expectSameAsCold(registry, edit(registry, script, ...spanOf(script, find), insert));
  });

  it.each(SHORT_SCRIPTS)("match a cold read of %j edited at %i to %i with %j", (script, from, to, insert) => {
    const registry = open(script);
    expectSameAsCold(registry, edit(registry, script, from, to, insert));
  });

  it.each(CONTINUED_EDITS)("follow the element a continued line belongs to when it %s", (_name, script, find, insert) => {
    const registry = open(script);
    expectSameAsCold(registry, edit(registry, script, ...spanOf(script, find), insert));
  });

  it("carry the new name and no longer the old one", () => {
    const registry = open(STYLE);
    edit(registry, STYLE, ...spanOf(STYLE, "card"), "cart");
    const references = annotationsOf(registry.annotations(URI)).filter((entry) => entry.startsWith("references"));
    expect(references.filter((entry) => entry.includes("style.cart.hovered.color"))).toHaveLength(1);
    expect(references.filter((entry) => entry.includes("card"))).toEqual([]);
  });

  it("follow the number of an unnamed block when one is added or removed before it", () => {
    const registry = open(FRAMES);
    const [, end] = spanOf(FRAMES, "{ step_0 = 0 }");
    let text = edit(registry, FRAMES, end, end, "\n    { added = 1 }");
    expectSameAsCold(registry, text);
    text = edit(registry, text, ...spanOf(text, "    { step_1 = 1 }\n"), "");
    expectSameAsCold(registry, text);
  });

  it("leave the same program and diagnostics as a cold compile", () => {
    const script = 'define --[[ a ]] character.mara {\n  color = "blue"\n  aliases = { finn }\n}\n';
    const compilerFor = (text: string) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
      } as never);
      return compiler;
    };
    const compiled = (compiler: SparkdownCompiler) => {
      const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
      return {
        diagnostics: (program.diagnostics?.[URI] ?? []).map(({ range, message }) => JSON.stringify([range, message])).sort(),
        chunks: programContent(program.chunks),
        annotations: annotationsOf(compiler.documents.annotations(URI)),
      };
    };
    const compiler = compilerFor(script);
    const before = compiled(compiler);
    expect(before.diagnostics.join()).toContain("alias");
    const [from, to] = spanOf(script, "character.mara");
    compiler.updateDocument(changeOf(script, from, to, "style.mara") as never);
    const after = compiled(compiler);
    expect(after.diagnostics.join()).not.toContain("An alias is a quoted name");
    expect(after).toEqual(compiled(compilerFor(script.replace("character.mara", "style.mara"))));
  });

  it("are read again only for the edits and the sets that need it", () => {
    const work = (length: number) => {
      const script = `define character.mara {\n${lines(length, (i) => `  prop_${i} = "value_${i}"`)}\n}\n`;
      const registry = open(script);
      let text = script;
      const replacing = (find: string, insert: string) => () => {
        text = edit(registry, text, ...spanOf(text, find), insert);
      };
      return {
        referencesOnBodyEdit: nodesEntered(ReferenceAnnotator, replacing('"value_9"', '"value_x"')),
        colorsOnRename: nodesEntered(ColorAnnotator, replacing("mara", "sara")),
        formattingOnRename: nodesEntered(FormattingAnnotator, replacing("sara", "tara")),
        validationsOnRename: nodesEntered(ValidationAnnotator, replacing("tara", "lara")),
      };
    };
    const short = work(30);
    expect(Math.min(...Object.values(short))).toBeGreaterThan(0);
    expect(work(120)).toEqual(short);
  });

  it("are validated once when the kind changes below another statement", () => {
    const script = `const x = 1\ndefine --[[ a ]] character.mara {\n${lines(60, (i) => `  prop_${i} = "blue"`)}\n}\n`;
    const registry = open(script);
    let text = script;
    const again = nodesEntered(ValidationAnnotator, () => {
      text = edit(registry, script, ...spanOf(script, "character"), "style");
    });
    const cold = nodesEntered(ValidationAnnotator, () => open(text));
    expect(again).toBeGreaterThan(cold / 2);
    expect(again).toBeLessThan(cold * 1.5);
    expectSameAsCold(registry, text);
  });

  it.each([1, 2, 3, 4, 5, 6])("match a cold read over edits of header and key lines (seed %i)", (seed) => {
    let state = (seed * 7919) >>> 0;
    const pick = (count: number) => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return Math.floor((state / 4294967296) * count);
    };
    const inserts = ["a", "x", " ", ".", "}", "{", ")", "\n", "=", '"', "{ q = 1 }\n", "style"];
    for (let round = 0; round < 6; round++) {
      let text = SCRIPT;
      const registry = open(text);
      for (let step = 0; step < 6; step++) {
        const headers = [...text.matchAll(/^.*\{.*$|^ *(?:image|text|[.]|#).*$/gm)];
        const header = headers[pick(headers.length)]!;
        const from = header.index + pick(header[0].length + 1);
        const deletes = pick(5) < 2;
        const to = deletes ? Math.min(text.length, from + 1 + pick(2)) : from;
        const insert = deletes ? "" : inserts[pick(pick(2) ? 2 : inserts.length)]!;
        const label = `round ${round} step ${step}: ${JSON.stringify(text.slice(from, to))} at ${from} for ${JSON.stringify(insert)}`;
        text = edit(registry, text, from, to, insert);
        if (nestsDefinition(registry)) break;
        expectSameAsCold(registry, text, label);
      }
    }
  });
});
