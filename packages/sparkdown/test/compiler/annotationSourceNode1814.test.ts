import { RangeSet, Text } from "@codemirror/state";
import type { SyntaxNodeRef } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { type EmittedAnnotations, recordSources } from "../../src/compiler/documents/AnnotationSource";
import { SparkdownAnnotation } from "../../src/compiler/documents/SparkdownAnnotation";
import { SparkdownAnnotator } from "../../src/compiler/documents/SparkdownAnnotator";
import type { SparkdownAnnotators } from "../../src/compiler/documents/SparkdownCombinedAnnotator";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { LocalSyntaxRule } from "../../src/compiler/validators/contracts";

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

type Config = ConstructorParameters<typeof SparkdownDocumentRegistry>[1];

function open(text: string, annotate = ANNOTATE, config?: Config) {
  const registry = new SparkdownDocumentRegistry(annotate, config);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return registry;
}

function positionAt(text: string, offset: number) {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines.at(-1)!.length };
}

let version = 2;

function edit(registry: SparkdownDocumentRegistry, text: string, from: number, to: number, insert: string) {
  registry.update({
    textDocument: { uri: URI, version: version++ },
    contentChanges: [{ range: { start: positionAt(text, from), end: positionAt(text, to) }, text: insert }],
  });
  return text.slice(0, from) + insert + text.slice(to);
}

function replace(registry: SparkdownDocumentRegistry, text: string, find: string, insert: string) {
  const from = text.indexOf(find);
  expect(from, `${find} is in the script`).toBeGreaterThanOrEqual(0);
  return edit(registry, text, from, from + find.length, insert);
}

function snapshot(registry: SparkdownDocumentRegistry, keys = ANNOTATE): string[] {
  const annotations = registry.annotations(URI);
  return keys.flatMap((key) => {
    const found: string[] = [];
    for (const iter = annotations[key].iter(0); iter.value; iter.next()) {
      found.push(`${key} ${iter.from}-${iter.to} ${JSON.stringify(iter.value.type)}`);
    }
    return found;
  });
}

const SCRIPT = [
  "store trust = 0",
  "",
  "define character.mara {",
  '  name = "MARA"',
  "}",
  "",
  "define typewriter.slow {",
  '  tilde_effect = "wave"',
  "}",
  "",
  "define character.finn {",
  "  aliases = { \"the finn\", 'old finn' }",
  "}",
  "",
  "function calc(a, b)",
  '  local label = "sum of all"',
  "  U.S.",
  "  Hi, Bob",
  "  Another line",
  "  local c = a.",
  "",
  "  -- a note",
  "  print(label, 'end')",
  "  if a > b",
  "    return a",
  "  end",
  "  local d = b.",
  "  print(d)",
  "end",
  "",
  "scene room",
  '[[show backdrop "room"]]',
  "mara:",
  '  Hello "you" there.',
  "if trust",
  "  mara: Yes.",
  "end",
  "end",
  "",
].join("\n");

const EDITED_WORDS =
  /(?<=character\.)\w+|(?<=typewriter\.)\w+|(?<=")[^"\n]+(?=")|(?<=')[^'\n]+(?=')|\b(?:name|tilde_effect|aliases|label|Another|Bob|print|trust)\w*/g;

const LETTERS = "abcdefghij";

function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const IMAGE_SCENE = "scene start\n  Once upon a time.\n  There was a hill.\n  [[show portrait bunny]]\n  And a house.\n  The end.\nend\n";

function compilerFor(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
}

function diagnosticsOf(compiler: SparkdownCompiler): string[] {
  const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
  return (program.diagnostics?.[URI] ?? []).map(({ range, message }) => JSON.stringify([range, message])).sort();
}

function rangeSetWork(work: () => void): { updates: number; read: number } {
  const { update } = RangeSet.prototype;
  let updates = 0;
  let read = 0;
  let depth = 0;
  RangeSet.prototype.update = function (spec) {
    const { filter } = spec;
    if (depth === 0) updates++;
    depth++;
    try {
      if (!filter) return update.call(this, spec);
      return update.call(this, {
        ...spec,
        filter: (...args) => {
          read++;
          return filter(...args);
        },
      });
    } finally {
      depth--;
    }
  };
  try {
    work();
  } finally {
    RangeSet.prototype.update = update;
  }
  return { updates, read };
}

function annotationsReadBy(scenes: number, find: string, insert: string): number {
  const padding = (name: string) =>
    Array.from({ length: scenes }, (_, i) => `scene ${name}_${i}\nmara:\n  Line ${i}.\nend\n`).join("\n");
  const text = `${padding("before")}\n${SCRIPT}\n${padding("after")}`;
  const registry = open(text);
  return rangeSetWork(() => replace(registry, text, find, insert)).read;
}

class ProbeAnnotator extends SparkdownAnnotator<SparkdownAnnotation<string>> {}

type Emission = [type: string, at: number, node: { from: number; to: number }, onLeave?: boolean];

function emissions(...found: Emission[]): EmittedAnnotations<SparkdownAnnotation<string>> {
  const emitted: EmittedAnnotations<SparkdownAnnotation<string>> = { marks: [], sources: [] };
  for (const [type, at, node, onLeave] of found) {
    emitted.marks.push(SparkdownAnnotation.mark(type).range(at));
    recordSources(emitted, emitted.marks.length - 1, node, onLeave);
  }
  return emitted;
}

function typesOf(annotator: ProbeAnnotator): string[] {
  const found: string[] = [];
  for (const iter = annotator.current.iter(0); iter.value; iter.next()) found.push(iter.value.type);
  return found;
}

function anchoredRule(word: string, from: number, to: number): Config {
  const rule: LocalSyntaxRule = {
    name: "siblingAnchorProbe",
    nodes: ["LuauFunctionName"],
    check(node) {
      if (!node.text().startsWith(word)) return [];
      const message = `calls ${node.text()}`;
      return [{ kind: "diagnostic", from, to, code: "SIBLING_ANCHOR_PROBE", severity: DiagnosticSeverity.Warning, message }];
    },
  };
  return { validations: { rules: [rule] } };
}

describe("an annotation placed away from the node that emitted it (I-1814)", () => {
  it("is replaced when its property is read again under a renamed define", () => {
    const incremental = open(SCRIPT);
    let text = replace(incremental, SCRIPT, "sum of all", "sum of alll");
    text = replace(incremental, text, "character.mara", "character.sara");

    const references = snapshot(incremental, ["references"]);
    expect(references).toEqual(snapshot(open(text), ["references"]));
    expect(references.filter((entry) => entry.includes("character.mara.") || entry.includes('"name":"mara","property"'))).toEqual([]);
    expect(references.filter((entry) => entry.includes("character.sara.name"))).toHaveLength(1);
    expect(references.filter((entry) => entry.includes("character.?.name=MARA"))).toHaveLength(1);
  });

  it("is replaced, not kept beside its replacement, when a rule reports a new message at an earlier sibling", () => {
    const config = anchoredRule("last", 0, 8);
    const lines = Array.from({ length: 30 }, (_, i) => `  local pad_${i} = ${i}`);
    const script = ["function long()", ...lines, "  last()", "end", ""].join("\n");
    const incremental = open(script, ["validations"], config);
    let text = replace(incremental, script, "pad_29", "pad_x");
    const before = snapshot(incremental, ["validations"]).filter((entry) => entry.includes("calls"));
    expect(before).toHaveLength(1);

    text = replace(incremental, text, "last()", "lastly()");
    const after = snapshot(incremental, ["validations"]).filter((entry) => entry.includes("calls"));
    expect(after).toHaveLength(1);
    expect(after[0]).toContain("calls lastly");
    expect(snapshot(incremental, ["validations"])).toEqual(snapshot(open(text, ["validations"], config), ["validations"]));
  });

  it("stays the same object when emitted again unchanged beside an edit, and is a new one when the text under it changed", () => {
    const props = Array.from({ length: 20 }, (_, i) => `  prop_${i} = "value_${i}"`);
    const script = ["define style.card {", '  image = "mia:sad"', ...props, "}", ""].join("\n");
    const registry = open(script);
    const at = (key: "references" | "implicits", text: string, word: string) => {
      const from = text.indexOf(word);
      const found: unknown[] = [];
      registry.annotations(URI)[key].between(from, from + word.length, (start, end, value) => {
        if (start === from && end === from + word.length) found.push(value);
      });
      expect(found.length, `${key} on ${word}`).toBeGreaterThan(0);
      return found;
    };
    const reference = at("references", script, "mia:sad");
    const implicit = at("implicits", script, "mia:sad");

    let text = replace(registry, script, "value_15", "value_x");
    at("references", text, "mia:sad").forEach((value, i) => expect(value).toBe(reference[i]));
    at("implicits", text, "mia:sad").forEach((value, i) => expect(value).toBe(implicit[i]));

    text = replace(registry, text, "mia:sad", "mia:mad");
    at("references", text, "mia:mad").forEach((value) => expect(reference).not.toContain(value));
    at("implicits", text, "mia:mad").forEach((value) => expect(implicit).not.toContain(value));
  });

  it.each([
    ["types a letter", "Another line", "Another linen"],
    ["joins two lines at the top level", "}\n\ndefine typewriter.slow", "} define typewriter.slow"],
    ["deletes across the start of an unindented line", '"]]\nmara:', '"]]ra:'],
    ["deletes a whole line", '[[show backdrop "room"]]\n', ""],
  ])("reads as many annotations in a long script as in a short one when an edit %s", (_name, find, insert) => {
    const short = annotationsReadBy(10, find, insert);
    expect(short).toBeGreaterThan(0);
    expect(annotationsReadBy(100, find, insert)).toBe(short);
  });

  it("costs as many passes over the annotations in a long block as in a short one", () => {
    const passes = (length: number) => {
      const props = Array.from({ length }, (_, i) => `  prop_${i} = "value_${i}"`);
      const script = ["define style.big {", ...props, "}", ""].join("\n");
      const registry = open(script);
      return rangeSetWork(() => replace(registry, script, "value_5", "value_x")).updates;
    };
    expect(passes(80)).toBe(passes(20));
  });

  it.each([
    ["alone in its set", ""],
    ["beside another diagnostic", "function earlier()\n  local z = a.\n  print(z)\nend\n\n"],
  ])("goes with the text it stands on when its node stays, %s", (_name, earlier) => {
    const at = "function long()\n".length + 4;
    const config = anchoredRule("trigger", at, at + 8);
    const readAfterwards = (functions: number) => {
      const pads = Array.from({ length: 30 }, (_, i) => `  local pad_${i} = ${i}`);
      const others = Array.from({ length: functions }, (_, i) => `function t_${i}()\n  local v = a.\n  print(v)\nend\n`);
      const script = `${earlier}${["function long()", ...pads, "  trigger()", "end", "", ...others].join("\n")}`;
      const registry = open(script, ["validations"], config);
      const probes = () => snapshot(registry, ["validations"]).filter((entry) => entry.includes("calls"));
      expect(probes()).toHaveLength(1);
      let text = replace(registry, script, "  local pad_0 = 0\n", "");
      expect(probes()).toEqual([]);
      const { read } = rangeSetWork(() => {
        text = replace(registry, text, "trigger()", "trigger2()");
      });
      expect(snapshot(registry, ["validations"])).toEqual(snapshot(open(text, ["validations"], config), ["validations"]));
      return read;
    };
    expect(readAfterwards(100)).toBe(readAfterwards(10));
  });

  it.each<[string, string[]]>([
    ["new", []],
    ["changed", ["operator before the edit"]],
  ])("is placed between the marks of an empty node before its own node and of one inside it when it is %s", (_name, old) => {
    const script = "function f(a)\n  local c = a..b\nend\n";
    const tree = open(script).tree(URI)!;
    let operator: { from: number; to: number } | undefined;
    const empty: boolean[] = [];
    tree.iterate({
      enter: (node: SyntaxNodeRef) => {
        if (node.name === "LuauConcatOperator") operator ??= { from: node.from, to: node.to };
        const at = script.indexOf("..");
        if (node.from === at && node.to === at && !node.node.firstChild) empty.push(!!operator);
      },
    });
    expect(empty).toContain(false);
    expect(empty.filter(Boolean)).toHaveLength(1);
    const { from, to } = operator!;
    const annotator = new ProbeAnnotator();
    annotator.update(tree, Text.of(script.split("\n")));
    annotator.replaceAll(
      emissions(
        ["before", from, { from, to: from }],
        ...old.map((type): Emission => [type, from, { from, to }]),
        ["inside", from, { from, to: from }],
      ),
    );
    annotator.replaceEmittedWithin(to, to, emissions(["operator", from, { from, to }]));
    expect(typesOf(annotator)).toEqual(["before", "operator", "inside"]);
  });

  it("is placed after the marks of the nodes inside its own node when it is emitted on leaving", () => {
    const annotator = new ProbeAnnotator();
    annotator.replaceAll(emissions(["indent", 10, { from: 9, to: 10 }], ["end", 10, { from: 0, to: 10 }, true]));
    annotator.replaceEmittedWithin(0, 5, emissions(["new end", 10, { from: 0, to: 10 }, true]));
    expect(typesOf(annotator)).toEqual(["indent", "new end"]);
  });

  it.each([1, 2, 50])(
    "matches a cold annotation over edits beside quoted values and sibling-anchored diagnostics (seed %i)",
    (seed) => {
      const random = randomFrom(seed * 7919);
      const incremental = open(SCRIPT);
      let text = SCRIPT;
      for (let step = 0; step < 30; step++) {
        const words = [...text.matchAll(EDITED_WORDS)];
        const word = words[Math.floor(random() * words.length)]!;
        const from = word.index + Math.floor(random() * word[0].length);
        const deletes = word[0].length > 3 && random() < 0.4;
        const insert = deletes ? "" : LETTERS[Math.floor(random() * LETTERS.length)]!;
        text = edit(incremental, text, from, deletes ? from + 1 : from, insert);

        const cold = open(text);
        expect(incremental.tree(URI)!.toString(), `step ${step}: tree`).toBe(cold.tree(URI)!.toString());
        expect(snapshot(incremental), `step ${step}: ${word[0]} edited at ${from}`).toEqual(snapshot(cold));
      }
    },
  );

  it.each([
    ["a directive's line", IMAGE_SCENE, "  [[show portrait bunny]]\n", ""],
    ["a directive's line, for a story line", IMAGE_SCENE, "  [[show portrait bunny]]\n", "  A bunny came by.\n"],
    ["a line of a function", "function f()\n  local y = nope.x\n  return 1\nend\n", "  local y = nope.x\n", ""],
    ["a table and its line break, for a line break", "store items = { a = 1, b = 2 }\n\n", "store items = { a = 1, b = 2 }\n", "\n"],
    ["the text between two broken lines", "define{  Room #1 is here.\nend", "  Room #1 is here.\n", ""],
  ])("goes with its node when an edit deletes %s", (_name, script, find, insert) => {
    const incremental = open(script);
    const text = replace(incremental, script, find, insert);
    expect(snapshot(incremental)).toEqual(snapshot(open(text)));
  });

  it("goes with its node when the last of several changes in one update deletes the line", () => {
    const script = "while    & trust = trust + 1\n\n";
    const incremental = open(script);
    const changes: [number, number, string][] = [
      [23, 23, "."],
      [5, 5, " w"],
      [7, 32, ""],
    ];
    let text = script;
    const contentChanges = changes.map(([from, to, insert]) => {
      const range = { start: positionAt(text, from), end: positionAt(text, to) };
      text = text.slice(0, from) + insert + text.slice(to);
      return { range, text: insert };
    });
    incremental.update({ textDocument: { uri: URI, version: version++ }, contentChanges });
    expect(snapshot(incremental)).toEqual(snapshot(open(text)));
  });

  it("keeps its place among the marks at its offset when its node is walked again and theirs are not", () => {
    const script = `${"The rain falls. ".repeat(6)}The end.\nfunction f(a)\n  local c = a..\nend\n`;
    const incremental = open(script);
    const text = edit(incremental, script, script.length, script.length, "scene e\n");
    expect(snapshot(incremental)).toEqual(snapshot(open(text)));
  });

  it.each([
    ["deleted", ""],
    ["replaced by a story line", "  A bunny came by.\n"],
  ])("leaves no missing-image error after a compile when its line is %s", (_name, insert) => {
    const find = "  [[show portrait bunny]]\n";
    const compiler = compilerFor(IMAGE_SCENE);
    expect(diagnosticsOf(compiler)).toHaveLength(1);
    const from = IMAGE_SCENE.indexOf(find);
    compiler.updateDocument({
      textDocument: { uri: URI, version: version++ },
      contentChanges: [
        { range: { start: positionAt(IMAGE_SCENE, from), end: positionAt(IMAGE_SCENE, from + find.length) }, text: insert },
      ],
    } as never);
    expect(diagnosticsOf(compiler)).toEqual(diagnosticsOf(compilerFor(IMAGE_SCENE.replace(find, insert))));
    expect(diagnosticsOf(compiler)).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5, 6])("matches a cold annotation over edits that delete or replace lines and spans of lines (seed %i)", (seed) => {
    const keys = ANNOTATE.filter((key) => key !== "semantics");
    const random = randomFrom(seed * 7919);
    const pick = (count: number) => Math.floor(random() * count);
    const spare = `${SCRIPT}${IMAGE_SCENE}`.split("\n").filter((line) => line.trim());
    for (let round = 0; round < 8; round++) {
      let text = round % 2 ? IMAGE_SCENE : SCRIPT;
      const incremental = open(text, keys);
      for (let step = 0; step < 3; step++) {
        const lines = text.split("\n");
        const startOf = (line: number) => lines.slice(0, line).reduce((sum, { length }) => sum + length + 1, 0);
        const first = pick(lines.length - 1);
        const last = Math.min(lines.length - 1, first + 1 + pick(4));
        const inside = random() < 0.3;
        const from = startOf(first) + (inside ? pick(lines[first]!.length) : 0);
        const to = Math.max(from, startOf(last) - (inside ? pick(lines[last - 1]!.length) : 0));
        const insert = random() < 0.5 ? "" : `${spare[pick(spare.length)]}\n`;
        const edited = `round ${round} step ${step}: ${JSON.stringify(text.slice(from, to))} at ${from} for ${JSON.stringify(insert)}`;
        text = edit(incremental, text, from, to, insert);

        const cold = open(text, keys);
        expect(incremental.tree(URI)!.toString(), `${edited}: tree`).toBe(cold.tree(URI)!.toString());
        expect(snapshot(incremental, keys), edited).toEqual(snapshot(cold, keys));
      }
    }
  });
});
