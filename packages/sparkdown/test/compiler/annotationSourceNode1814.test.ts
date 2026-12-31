import { RangeSet } from "@codemirror/state";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { type EmittedAnnotations, recordSources } from "../../src/compiler/documents/AnnotationSource";
import { SparkdownAnnotation } from "../../src/compiler/documents/SparkdownAnnotation";
import { SparkdownAnnotator } from "../../src/compiler/documents/SparkdownAnnotator";
import type { SparkdownAnnotators } from "../../src/compiler/documents/SparkdownCombinedAnnotator";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { LocalSyntaxRule } from "../../src/compiler/validators/contracts";
import { expectEditCompilesAsCold } from "../program/coldParity";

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
      const { type, offNode, startDepth } = iter.value;
      const depth = iter.from === iter.to && !offNode ? ` start depth ${startDepth}` : "";
      found.push(`${key} ${iter.from}-${iter.to} ${JSON.stringify(type)}${depth}`);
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

interface ProbeNode {
  from: number;
  to: number;
  parent?: ProbeNode;
}

type Emission = [type: string, at: number, node: ProbeNode, onLeave?: boolean];

function emissions(walkFrom: number, ...found: Emission[]): EmittedAnnotations<SparkdownAnnotation<string>> {
  const emitted: EmittedAnnotations<SparkdownAnnotation<string>> = { marks: [], sources: [] };
  for (const [type, at, node, onLeave] of found) {
    emitted.marks.push(SparkdownAnnotation.mark(type).range(at));
    recordSources(emitted, emitted.marks.length - 1, { from: node.from, to: node.to, node } as unknown as SyntaxNodeRef, walkFrom, onLeave);
  }
  return emitted;
}

function typesOf(annotator: ProbeAnnotator): string[] {
  const found: string[] = [];
  for (const iter = annotator.current.iter(0); iter.value; iter.next()) found.push(iter.value.type);
  return found;
}

function anchoredRule(
  word: string,
  from: number,
  to: number,
  messagesFor = (name: string) => [`calls ${name}`],
): Config {
  const rule: LocalSyntaxRule = {
    name: "siblingAnchorProbe",
    nodes: ["LuauFunctionName"],
    check(node) {
      if (!node.text().startsWith(word)) return [];
      return messagesFor(node.text()).map((message) => ({
        kind: "diagnostic",
        from,
        to,
        code: "SIBLING_ANCHOR_PROBE",
        severity: DiagnosticSeverity.Warning,
        message,
      }));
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

    const end = text.indexOf("last()") + "last".length;
    text = edit(incremental, text, end, end, "ly");
    const after = snapshot(incremental, ["validations"]).filter((entry) => entry.includes("calls"));
    expect(after).toHaveLength(1);
    expect(after[0]).toContain("calls lastly");
    expect(snapshot(incremental, ["validations"])).toEqual(snapshot(open(text, ["validations"], config), ["validations"]));
  });

  it("stays the same object when emitted again unchanged beside an edit, and is a new one when the text under it changed", () => {
    const props = Array.from({ length: 20 }, (_, i) => `  prop_${i} = "value_${i}"`);
    const script = ["override style.card {", '  image = "mia:sad"', ...props, "}", ""].join("\n");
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

  it("comes in the order of a cold annotation when its node reports two at one place in the other order", () => {
    const config = anchoredRule("last", 0, 8, (name) => (name === "last" ? ["one", "two"] : ["two", "new", "one"]));
    const lines = Array.from({ length: 30 }, (_, i) => `  local pad_${i} = ${i}`);
    const script = ["function long()", ...lines, "  last()", "end", ""].join("\n");
    const incremental = open(script, ["validations"], config);
    const end = script.indexOf("last()") + "last".length;
    const text = edit(incremental, script, end, end, "ly");
    const found = snapshot(incremental, ["validations"]);
    expect(found).toHaveLength(3);
    expect(found).toEqual(snapshot(open(text, ["validations"], config), ["validations"]));
  });

  const line: ProbeNode = { from: 5, to: 60 };
  const operator: ProbeNode = { from: 10, to: 50, parent: line };
  const emptyBefore: ProbeNode = { from: 10, to: 10, parent: line };
  const emptyInside: ProbeNode = { from: 10, to: 10, parent: operator };
  const wrapper: ProbeNode = { from: 10, to: 60, parent: line };

  it.each<[string, Emission[], Emission[], string[]]>([
    [
      "a new mark between an empty node before its node and one inside it",
      [["before", 10, emptyBefore], ["inside", 10, emptyInside]],
      [["new", 10, operator]],
      ["before", "new", "inside"],
    ],
    [
      "a changed mark between the same two",
      [["before", 10, emptyBefore], ["old", 10, operator], ["inside", 10, emptyInside]],
      [["new", 10, operator]],
      ["before", "new", "inside"],
    ],
    ["a new mark after an empty node before its node", [["before", 10, emptyBefore]], [["new", 10, operator]], ["before", "new"]],
    ["a new mark before an empty node inside its node", [["inside", 10, emptyInside]], [["new", 10, operator]], ["new", "inside"]],
    [
      "a new mark after an empty node that shares an outer node with its node",
      [["before", 10, { from: 10, to: 10, parent: wrapper }]],
      [["wrapper", 10, wrapper], ["new", 10, { from: 10, to: 50, parent: wrapper }]],
      ["wrapper", "before", "new"],
    ],
    [
      "a mark emitted on leaving after one inside its node",
      [["inside", 10, { from: 9, to: 10 }], ["old", 10, { from: 0, to: 50 }, true]],
      [["new", 10, { from: 0, to: 50 }, true]],
      ["inside", "new"],
    ],
    [
      "a mark emitted on leaving when the one emitted on entering is gone",
      [["enter", 10, { from: 0, to: 50 }], ["inside", 10, { from: 5, to: 10 }], ["leave", 10, { from: 0, to: 50 }, true]],
      [["new", 10, { from: 0, to: 50 }, true]],
      ["inside", "new"],
    ],
    [
      "two marks whose nodes trade them, around one that stays",
      [["one", 10, { from: 0, to: 50 }], ["stays", 10, { from: 2, to: 3 }], ["two", 10, { from: 5, to: 50 }]],
      [["two", 10, { from: 0, to: 50 }], ["one", 10, { from: 5, to: 50 }]],
      ["two", "stays", "one"],
    ],
  ])("puts %s", (_name, before, walked, expected) => {
    const annotator = new ProbeAnnotator();
    annotator.replaceAll(emissions(0, ...before));
    annotator.replaceEmittedWithin(30, 40, emissions(30, ...walked));
    expect(typesOf(annotator)).toEqual(expected);
  });

  it("knows the empty nodes around an operator from the parsed script", () => {
    const script = "function f(a)\n  local c = a..b\nend\n";
    const at = script.indexOf("..");
    const nodes: SyntaxNode[] = [];
    open(script)
      .tree(URI)!
      .iterate({
        from: at,
        to: at,
        enter: ({ node }) => {
          if (node.from === at && !(node.to === at && node.firstChild)) nodes.push(node);
        },
      });
    const first = nodes.findIndex(({ name }) => name === "LuauConcatOperator");
    const kept = nodes.filter(({ to }) => to === at);
    expect(first).toBeGreaterThan(0);
    expect(nodes.indexOf(kept.at(-1)!)).toBeGreaterThan(first);
    const mark = (node: SyntaxNode, i: number): Emission => [`${i}`, at, node as unknown as ProbeNode];
    const annotator = new ProbeAnnotator();
    annotator.replaceAll(emissions(0, ...kept.map(mark)));
    annotator.replaceEmittedWithin(at + 2, at + 2, emissions(at + 2, ["operator", at, nodes[first] as unknown as ProbeNode]));
    const expected = kept.map((_, i) => `${i}`);
    expected.splice(kept.filter((node) => nodes.indexOf(node) < first).length, 0, "operator");
    expect(typesOf(annotator)).toEqual(expected);
  });

  it("reads only the places of two enclosing nodes that are walked again, not what stands between them", () => {
    const emitted = (walkFrom: number, ...nodes: ProbeNode[]) => {
      const found: EmittedAnnotations<SparkdownAnnotation<string>> = { marks: [], sources: [] };
      for (const node of nodes) {
        found.marks.push(SparkdownAnnotation.mark("node").range(node.from, node.to));
        recordSources(found, found.marks.length - 1, { from: node.from, to: node.to, node } as unknown as SyntaxNodeRef, walkFrom);
      }
      return found;
    };
    const enclosing = [{ from: 0, to: 1000 }, { from: 800, to: 1000 }];
    const small = Array.from({ length: 100 }, (_, i) => ({ from: i * 10 + 1, to: i * 10 + 5 }));
    const annotator = new ProbeAnnotator();
    annotator.replaceAll(emitted(0, ...enclosing, ...small));
    const { read } = rangeSetWork(() => annotator.replaceEmittedWithin(900, 910, emitted(900, ...enclosing, small[90]!)));
    expect(annotator.current.size).toBe(102);
    expect(read).toBeLessThan(10);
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
    const from = script.indexOf(find);
    expectEditCompilesAsCold(script, from, from + find.length, insert);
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

  it.each([
    ["beside one reported again there", ["A", "mid", "B"]],
    ["with none reported again there", ["A", "B"]],
  ])("keeps the order of its nodes when a deletion brings marks to one offset, %s", (_name, order) => {
    const pads = (name: string) => Array.from({ length: 15 }, (_, i) => `  local ${name}_${i} = ${i}`);
    const cut = "  local cut_me = 999\n";
    const script = ["function long()", "  local first = 1", ...pads("top"), `${cut}${pads("bot")[0]}`, ...pads("bot").slice(1), "  local last = 2", "end", ""].join("\n");
    const cutFrom = script.indexOf(cut);
    let cutTo = cutFrom + cut.length;
    const rule: LocalSyntaxRule = {
      name: "deletionOrderProbe",
      nodes: ["LuauVariableName"],
      check(node) {
        const reports: Record<string, [message: string, from: number, to: number]> = {
          first: ["cover", 0, cutTo],
          top_0: ["A", cutFrom, cutFrom],
          bot_0: ["mid", cutFrom, cutFrom],
          last: ["B", cutTo, cutTo],
        };
        const report = reports[node.text()];
        if (!report || (report[0] === "mid" && !order.includes("mid"))) return [];
        const [message, from, to] = report;
        return [{ kind: "diagnostic", from, to, code: "DELETION_ORDER_PROBE", severity: DiagnosticSeverity.Warning, message }];
      },
    };
    const config = { validations: { rules: [rule] } };
    const incremental = open(script, ["validations"], config);
    cutTo = cutFrom;
    const text = replace(incremental, script, cut, "");
    const found = snapshot(incremental, ["validations"]);
    expect(found.map((entry) => /"message":"(\w+)"/.exec(entry)?.[1])).toEqual(["cover", ...order]);
    expect(found).toEqual(snapshot(open(text, ["validations"], config), ["validations"]));
  });

  it("has the order it had before an edit that was tried and undone", () => {
    const outer: ProbeNode = { from: 50, to: 100 };
    const annotator = new ProbeAnnotator();
    annotator.replaceAll(emissions(0, ["outer", 10, outer], ["inner", 10, { from: 50, to: 50, parent: outer }]));
    const before = annotator.snapshot();
    annotator.replaceEmittedWithin(45, 55, emissions(45, ["inner", 10, { from: 50, to: 50 }]));
    annotator.restore(before);
    annotator.replaceEmittedWithin(60, 70, emissions(60, ["outer again", 10, outer]));
    expect(typesOf(annotator)).toEqual(["outer again", "inner"]);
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
    expect(expectEditCompilesAsCold(IMAGE_SCENE, from, from + find.length, insert).chunks).not.toBeNull();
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
