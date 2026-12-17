import type { RangeSet, RangeValue } from "@codemirror/state";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { describe, expect, it, vi } from "vitest";
import "../../src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { stripAnsi } from "./grammarSnapshot";

const URI = "inmemory:///main.sd";

function script(scenes: number) {
  const lines: string[] = [];
  for (let i = 0; i < scenes; i++) {
    lines.push(`scene s${i}`);
    lines.push(`  Line one of scene ${i}.`);
    lines.push(`  store x${i} = 0 + 1`);
    lines.push("end");
    lines.push("");
  }
  return lines.join("\n");
}

function open(registry: SparkdownDocumentRegistry, text: string, version: number) {
  registry.add({ textDocument: { uri: URI, languageId: "sparkdown", version, text } });
}

function setup() {
  const registry = new SparkdownDocumentRegistry(["semantics", "validations", "formatting"]);
  const parse = vi.spyOn(registry.parserFor(URI), "parse");
  return { registry, parse };
}

function ranges(set: RangeSet<RangeValue>) {
  const out: string[] = [];
  for (const cursor = set.iter(); cursor.value; cursor.next()) {
    out.push(`${cursor.from}-${cursor.to} ${JSON.stringify((cursor.value as { type?: unknown }).type)}`);
  }
  return out;
}

function observed(registry: SparkdownDocumentRegistry) {
  const text = registry.get(URI)!.getText();
  const annotations = registry.annotations(URI);
  return {
    tree: stripAnsi(printTree(registry.tree(URI)!, text)),
    semantics: ranges(annotations.semantics),
    validations: ranges(annotations.validations),
    formatting: ranges(annotations.formatting),
  };
}

const insert = (line: number, character: number, text: string) => ({
  range: { start: { line, character }, end: { line, character } },
  text,
});

describe("re-adding a script to the registry (#3611)", () => {
  it("keeps the tree and annotations when the text is unchanged", () => {
    const { registry, parse } = setup();
    const text = script(40);
    open(registry, text, 1);
    const tree = registry.tree(URI);
    const annotations = registry.annotations(URI);
    const semantics = annotations.semantics;
    const validations = annotations.validations;
    parse.mockClear();

    open(registry, text.replace(/\n/g, "\r\n"), 7);

    expect(parse).not.toHaveBeenCalled();
    expect(registry.get(URI)?.version).toBe(7);
    expect(registry.tree(URI)).toBe(tree);
    expect(parse).not.toHaveBeenCalled();
    const after = registry.annotations(URI);
    expect(after.semantics).toBe(semantics);
    expect(after.validations).toBe(validations);
  });

  it("gives edits after an unchanged re-add the tree and annotations a fresh parse of the edited text gives", () => {
    const { registry, parse } = setup();
    const text = script(40);
    open(registry, text, 1);
    registry.annotations(URI);
    open(registry, text, 2);
    parse.mockClear();

    registry.update({ textDocument: { uri: URI, version: 3 }, contentChanges: [insert(6, 2, "Edited line.\n  ")] });
    registry.update({ textDocument: { uri: URI, version: 4 }, contentChanges: [insert(18, 0, "scene extra\n  store y = \nend\n\n")] });

    expect(parse).toHaveBeenCalledTimes(2);
    const fresh = new SparkdownDocumentRegistry(["semantics", "validations", "formatting"]);
    open(fresh, registry.get(URI)!.getText(), 1);
    const expected = observed(fresh);
    expect(expected.validations.length).toBeGreaterThan(0);
    expect(observed(registry)).toEqual(expected);
  });

  it("parses again when the reopened text differs", () => {
    const { registry, parse } = setup();
    const text = script(40);
    open(registry, text, 1);
    const tree = registry.tree(URI);
    parse.mockClear();

    const changed = text.replace("Line one of scene 3.", "Line two of scene 3.");
    open(registry, changed, 2);

    expect(parse).toHaveBeenCalledTimes(1);
    expect(registry.tree(URI)).not.toBe(tree);
    expect(registry.get(URI)?.getText()).toBe(changed);
    expect(registry.tree(URI)?.length).toBe(changed.length);
  });

  it("parses the unchanged text when the kept tree is stale", () => {
    const { registry, parse } = setup();
    const text = script(10);
    registry.add({ textDocument: { uri: URI, languageId: "sparkdown", version: 1, text } }, { defer: true });
    parse.mockClear();

    open(registry, text, 2);

    expect(parse).toHaveBeenCalledTimes(1);
    expect(registry.tree(URI)?.length).toBe(text.length);
  });
});
