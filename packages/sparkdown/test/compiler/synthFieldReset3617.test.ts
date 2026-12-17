import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { defineNodeAt, planDefinitionEdits, type FieldOperation } from "../../src/compiler/utils/definitionFieldSources";

const uri = "file:///synth.sd";

const edit = (text: string, line: number, operations: FieldOperation[]) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  registry.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = registry.get(uri)!;
  const define = defineNodeAt(registry.tree(uri)!, document, line);
  if (!define) throw new Error("no define at line " + line);
  const result = planDefinitionEdits(document, define, operations, "synth");
  if ("refused" in result) return result;
  const edits = [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
  let out = text;
  for (const { range, newText } of edits) {
    out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
  }
  return { text: out, count: result.edits.length };
};

describe("resetting a field in a define synth body", () => {
  it("removes the space before a trailing comment with the field", () => {
    const text = "define synth.coin {\n  shape = \"triangle\" -- bright\n  volume = 0.3\n}\n";
    expect(edit(text, 0, [{ kind: "reset", path: ["shape"] }])).toEqual({
      text: "define synth.coin {\n  -- bright\n  volume = 0.3\n}\n",
      count: 1,
    });
  });

  it("keeps an earlier group of the same name when resetting a field of the later one", () => {
    const text = "define synth.coin {\n  envelope = { release = 0.080 }\n  envelope = { attack = 0.010 }\n}\n";
    expect(edit(text, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: text.replace("{ attack = 0.010 }", "{  }"),
      count: 1,
    });
  });
});
