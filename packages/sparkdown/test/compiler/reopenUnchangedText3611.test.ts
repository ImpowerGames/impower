import { describe, expect, it, vi } from "vitest";
import "../../src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";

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
