import { expect } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const sets = ["declarations", "references", "semantics"] as const;

export function openRegistry(uri: string, text: string) {
  const registry = new SparkdownDocumentRegistry([...sets]);
  registry.add({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  return registry;
}

function position(text: string, offset: number) {
  const prefix = text.slice(0, offset).split("\n");
  return { line: prefix.length - 1, character: prefix.at(-1)!.length };
}

function snapshot(registry: SparkdownDocumentRegistry, uri: string) {
  return sets.flatMap((key) => {
    const result: string[] = [];
    const iter = registry.annotations(uri)![key]!.iter();
    while (iter.value) {
      result.push(`${key}:${iter.from}:${iter.to}:${JSON.stringify(iter.value.type)}`);
      iter.next();
    }
    return result;
  });
}

export function expectParity(registry: SparkdownDocumentRegistry, uri: string, text: string, label: string) {
  const cold = openRegistry(uri, text);
  expect(registry.tree(uri)!.toString(), `${label}: parse trees`).toBe(cold.tree(uri)!.toString());
  const actual = snapshot(registry, uri);
  const expected = snapshot(cold, uri);
  expect({ extra: actual.filter((value) => !expected.includes(value)), missing: expected.filter((value) => !actual.includes(value)) }, label).toEqual({ extra: [], missing: [] });
}

export class Editor {
  version = 2;
  constructor(public registry: SparkdownDocumentRegistry, public uri: string, public text: string) {}
  replace(from: number, to: number, insert: string) {
    const range = { start: position(this.text, from), end: position(this.text, to) };
    this.registry.update({ textDocument: { uri: this.uri, version: this.version++ }, contentChanges: [{ range, text: insert }] });
    this.text = this.text.slice(0, from) + insert + this.text.slice(to);
  }
}
