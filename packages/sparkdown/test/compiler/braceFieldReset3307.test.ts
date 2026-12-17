import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { defineNodeAt, planDefinitionEdits } from "../../src/compiler/utils/definitionFieldSources";

const uri = "file:///synth.sd";

const reset = (text: string, line: number, path: string[]) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  registry.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = registry.get(uri)!;
  const define = defineNodeAt(registry.tree(uri)!, document, line);
  if (!define) throw new Error(`no define at line ${line}`);
  const result = planDefinitionEdits(document, define, [{ kind: "reset", path }], "synth");
  if ("refused" in result) return result.refused;
  let out = text;
  for (const { range, newText } of [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start))) {
    out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
  }
  return out;
};

const body = (fields: string[]) => fields.map((field) => `  ${field}\n`).join("");
const brace = (fields: string[]) => `define synth.coin {\n${body(fields)}}\n`;
const keyword = (fields: string[]) => `define coin as synth with\n${body(fields)}end\n`;

const FIELDS = ["volume = 0.5", "envelope = { attack = 0.010 }", 'shape = "triangle"'];

describe("resetting a field with a comment after it on its line keeps the comment where it was (I-3307)", () => {
  for (const [at, path] of [
    [0, ["volume"]],
    [1, ["envelope"]],
    [2, ["shape"]],
  ] as const) {
    const noted = FIELDS.map((field, i) => (i === at ? `${field} -- keep this note` : field));
    const expected = FIELDS.map((field, i) => (i === at ? "-- keep this note" : field));

    it(`the ${["first", "middle", "last"][at]} field of a brace body`, () => {
      expect(reset(brace(noted), 0, [...path])).toBe(brace(expected));
    });

    it(`the ${["first", "middle", "last"][at]} field of a brace body, as a \`with\` body leaves it`, () => {
      expect(reset(brace(noted), 0, [...path])).toBe(reset(keyword(noted), 0, [...path]).toString().replace("define coin as synth with", "define synth.coin {").replace(/end\n$/, "}\n"));
    });
  }

  it("a field written after a comma on the line before", () => {
    const noted = ["volume = 0.5,", "envelope = { attack = 0.010 } -- keep this note"];
    expect(reset(brace(noted), 0, ["envelope"])).toBe(brace(["volume = 0.5", "-- keep this note"]));
  });

  it("a field indented by four spaces keeps four", () => {
    const text = 'define synth.coin {\n    volume = 0.5\n    shape = "triangle" -- keep this note\n}\n';
    expect(reset(text, 0, ["shape"])).toBe("define synth.coin {\n    volume = 0.5\n    -- keep this note\n}\n");
  });
});
