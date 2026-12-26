import { RangeSet } from "@codemirror/state";
import { describe, expect, it } from "vitest";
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

function annotationsReadBy(scenes: number, find: string, insert: string): number {
  const padding = (name: string) =>
    Array.from({ length: scenes }, (_, i) => `scene ${name}_${i}\nmara:\n  Line ${i}.\nend\n`).join("\n");
  const text = `${padding("before")}\n${SCRIPT}\n${padding("after")}`;
  const registry = open(text);
  const { update } = RangeSet.prototype;
  let read = 0;
  RangeSet.prototype.update = function (spec) {
    const { filter } = spec;
    if (!filter) return update.call(this, spec);
    return update.call(this, {
      ...spec,
      filter: (...args) => {
        read++;
        return filter(...args);
      },
    });
  };
  try {
    replace(registry, text, find, insert);
  } finally {
    RangeSet.prototype.update = update;
  }
  return read;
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
    const rule: LocalSyntaxRule = {
      name: "siblingAnchorProbe",
      nodes: ["LuauFunctionName"],
      check(node) {
        if (node.text() !== "last" && node.text() !== "lastly") return [];
        return [
          {
            kind: "diagnostic",
            from: 0,
            to: 8,
            code: "SIBLING_ANCHOR_PROBE",
            severity: DiagnosticSeverity.Warning,
            message: `calls ${node.text()}`,
          },
        ];
      },
    };
    const config: Config = { validations: { rules: [rule] } };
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
    const rooms = Array.from({ length: 10 }, (_, i) => [`scene room_${i}`, "  The rain falls.", "end", ""]).flat();
    const script = [...rooms, "scene start", "  [[show backdrop mia:sad]]", "  mara:", "    Hello there.", "end", ""].join("\n");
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

    let text = replace(registry, script, "Hello there.", "Hello there!\n    Again.");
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
  ])("reads as many annotations in a long script as in a short one when an edit %s", (_name, find, insert) => {
    const short = annotationsReadBy(10, find, insert);
    expect(short).toBeGreaterThan(0);
    expect(annotationsReadBy(100, find, insert)).toBe(short);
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
});
