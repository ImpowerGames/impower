import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { ValidationAnnotator } from "../../src/compiler/documents/annotators/ValidationAnnotator";
import { SparkdownCombinedAnnotator } from "../../src/compiler/documents/SparkdownCombinedAnnotator";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const URI = "file:///project/main.sd";

const LANGUAGE_SERVER_ANNOTATORS = [
  "characters",
  "colors",
  "declarations",
  "formatting",
  "links",
  "lenses",
  "references",
  "semantics",
  "validations",
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the validation walk of an edit (I-3385)", () => {
  it("enters only nodes inside the window validationWindow returns for a one-word edit, and counts them", () => {
    const { files, target } = buildPreviewFixture();
    const text = files.get("main.sd") as string;
    const registry = new SparkdownDocumentRegistry([...LANGUAGE_SERVER_ANNOTATORS]);
    registry.add({ textDocument: { uri: URI, languageId: "sparkdown", version: 1, text } });
    const tree = registry.tree(URI)!;
    let total = 0;
    tree.iterate({ enter: () => void total++ });
    expect(registry.validationNodes(URI)).toBe(total);

    const enter = ValidationAnnotator.prototype.enter;
    const entered: { from: number; to: number }[] = [];
    vi.spyOn(ValidationAnnotator.prototype, "enter").mockImplementation(function (this: ValidationAnnotator, ...args) {
      entered.push({ from: args[1].from, to: args[1].to });
      return enter.apply(this, args);
    });
    const windows = vi.spyOn(SparkdownCombinedAnnotator.prototype as never, "validationWindow" as never);

    const line = target.line - 1;
    const character = target.lineText.indexOf(target.word);
    expect(character).toBeGreaterThan(0);
    registry.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: { start: { line, character }, end: { line, character: character + target.word.length } },
          text: "confused",
        },
      ],
    });

    expect(windows).toHaveBeenCalledTimes(1);
    const window = (windows.mock.results[0] as { value: { from: number; to: number | undefined } }).value;
    const edited = registry.get(URI)!;
    const walkFrom = window.from > 0 ? edited.offsetAt({ line: edited.positionAt(window.from - 1).line, character: 0 }) : 0;
    const walkTo = window.to ?? edited.length;
    expect(walkTo - walkFrom).toBeLessThan(edited.length / 20);
    expect(entered.length).toBeGreaterThan(0);
    expect(registry.validationNodes(URI)).toBe(entered.length);
    expect(entered.filter((node) => node.to < walkFrom || node.from > walkTo)).toEqual([]);
    expect(entered.length * 20).toBeLessThan(total);
  });
});
