import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import {
  defineNodeAt,
  planDefinitionEdits,
  type FieldOperation,
} from "../../src/compiler/utils/definitionFieldSources";

const uri = "file:///synth.sd";

const open = (text: string) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  registry.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  return { document: registry.get(uri)!, tree: registry.tree(uri)! };
};

const edit = (text: string, operations: FieldOperation[], line = 0) => {
  const { document, tree } = open(text);
  const result = planDefinitionEdits(document, defineNodeAt(tree, document, line)!, operations, "synth");
  if ("refused" in result) return result;
  const edits = [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
  let out = text;
  for (const { range, newText } of edits) {
    out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
  }
  return { text: out, count: result.edits.length };
};

const chime = `define chime as synth with
  shape = "sine"
  arpeggio = {
    on = true,
    rate = 12,
    steps = {
      { tone = 0 },
      -- the quiet triangle note
      { tone = 2 + 2, level = 0.65, shape = "triangle" }, -- soft
      { tone = 7 }
    }
  }
end
`;

const STEPS = ["arpeggio", "steps"];

describe("arpeggio step records", () => {
  it("moves a step with its members, expressions and same-line comment, leaving the comment line between steps in place", () => {
    expect(edit(chime, [{ kind: "move", path: STEPS, from: 1, to: 2 }])).toMatchObject({
      text: chime.replace(
        '      { tone = 2 + 2, level = 0.65, shape = "triangle" }, -- soft\n      { tone = 7 }\n',
        '      { tone = 7 },\n      { tone = 2 + 2, level = 0.65, shape = "triangle" } -- soft\n',
      ),
    });
    expect(edit(chime, [{ kind: "move", path: STEPS, from: 1, to: 0 }])).toMatchObject({
      text: chime.replace(
        '      { tone = 0 },\n      -- the quiet triangle note\n      { tone = 2 + 2, level = 0.65, shape = "triangle" }, -- soft\n',
        '      { tone = 2 + 2, level = 0.65, shape = "triangle" }, -- soft\n      -- the quiet triangle note\n      { tone = 0 },\n',
      ),
    });
  });

  it("moves a step on a one-line list across several positions", () => {
    const inline = 'define tap as synth with\n  arpeggio = { steps = { { tone = 0 }, { level = 0 }, { tone = 7, shape = "square" } } }\nend\n';
    expect(edit(inline, [{ kind: "move", path: STEPS, from: 2, to: 0 }])).toMatchObject({
      text: 'define tap as synth with\n  arpeggio = { steps = { { tone = 7, shape = "square" }, { tone = 0 }, { level = 0 } } }\nend\n',
    });
  });

  it("refuses a move outside the written list", () => {
    expect(edit(chime, [{ kind: "move", path: STEPS, from: 2, to: 3 }])).toEqual({ refused: "arpeggio.steps has no record 4." });
  });

  it("keeps a neutral step when clearing its only override", () => {
    const one = "define tap as synth with\n  arpeggio = { steps = { { tone = 0 }, { shape = \"triangle\" } } }\nend\n";
    expect(edit(one, [{ kind: "reset", path: [...STEPS, "1", "shape"] }])).toMatchObject({
      text: "define tap as synth with\n  arpeggio = { steps = { { tone = 0 }, {} } }\nend\n",
    });
    const only = "define tap as synth with\n  arpeggio = { steps = { { level = 0 } } }\nend\n";
    expect(edit(only, [{ kind: "reset", path: [...STEPS, "0", "level"] }])).toMatchObject({
      text: "define tap as synth with\n  arpeggio = { steps = { {} } }\nend\n",
    });
  });

  it("clears one member and keeps the step's other members and the comments around it", () => {
    expect(edit(chime, [{ kind: "reset", path: [...STEPS, "1", "shape"] }])).toMatchObject({
      text: chime.replace('{ tone = 2 + 2, level = 0.65, shape = "triangle" }', "{ tone = 2 + 2, level = 0.65 }"),
    });
  });

  it("writes an empty list when the last step is removed, calculated or not", () => {
    const only = "define tap as synth with\n  arpeggio = { rate = 4, steps = { { level = 0 } } }\nend\n";
    expect(edit(only, [{ kind: "set", path: STEPS, value: [] }])).toMatchObject({
      text: "define tap as synth with\n  arpeggio = { rate = 4, steps = {} }\nend\n",
    });
    const calculated = "define tap as synth with\n  arpeggio = { rate = 4, steps = { { tone = 2 + 2 } } }\nend\n";
    expect(edit(calculated, [{ kind: "set", path: STEPS, value: [] }])).toMatchObject({
      text: "define tap as synth with\n  arpeggio = { rate = 4, steps = {} }\nend\n",
    });
    expect(edit(calculated, [{ kind: "set", path: STEPS, value: [{ tone: 1 }] }])).toEqual({
      refused: "arpeggio.steps.0.tone is calculated on line 2. Edit it in the script.",
    });
  });
});
