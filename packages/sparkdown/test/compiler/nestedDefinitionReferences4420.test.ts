import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { expectEditCompilesAsCold } from "../program/coldParity";

const URI = "inmemory:///main.sd";

function open(text: string) {
  const registry = new SparkdownDocumentRegistry(["references"]);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return registry;
}

function insertAfter(registry: SparkdownDocumentRegistry, text: string, find: string, insert: string) {
  const at = text.indexOf(find) + find.length;
  const lines = text.slice(0, at).split("\n");
  const position = { line: lines.length - 1, character: lines.at(-1)!.length };
  registry.update({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start: position, end: position }, text: insert }],
  });
  return text.slice(0, at) + insert + text.slice(at);
}

function referencesOf(registry: SparkdownDocumentRegistry) {
  const found: string[] = [];
  for (const iter = registry.annotations(URI).references.iter(0); iter.value; iter.next()) {
    found.push(`${iter.from}-${iter.to} ${JSON.stringify(iter.value.type)}`);
  }
  return found;
}

function idsOf(registry: SparkdownDocumentRegistry, text: string, written: RegExp) {
  const found: string[] = [];
  for (const iter = registry.annotations(URI).references.iter(0); iter.value; iter.next()) {
    const { declaration, symbolIds } = iter.value.type;
    if (declaration === "property" && written.test(text.slice(iter.from, iter.to))) found.push(symbolIds![0]!);
  }
  return found;
}

const KEYS = Array.from({ length: 8 }, (_, i) => `  key_${i} = ${i}`).join("\n");
const keyIds = (owner: string) => Array.from({ length: 8 }, (_, i) => `${owner}.key_${i}`);

const FINN = 'define character.finn {\n  name = "FINN"\n}\n';
const HUD = "layout hud {\n  column\n}\n";
const TWO_DEEP = `define character.finn {\n  name = "FINN"\n${HUD}  color = "teal"\n}\n`;

const OWNERS: [header: string, owner: string][] = [
  ["define typewriter.slow", "typewriter.slow"],
  ["define slow", "slow.$default"],
  ["define style.slow", "style.slow"],
  ["override typewriter.slow", "typewriter.slow"],
];

const INNERS: [name: string, inner: string][] = [
  ["a define", FINN],
  ["a layout", HUD],
  ["a define and then a layout", FINN + HUD],
  ["a define with a layout inside it", TWO_DEEP],
];

const CASES = OWNERS.flatMap(([header, owner]) =>
  INNERS.map(([name, inner]) => ({ header, owner, name, script: `${header} {\n  first = 1\n${inner}${KEYS}\n}\n` })),
);

describe("keys written after a definition nested in an unclosed define (I-4420)", () => {
  it.each(CASES)("of `$header` belong to it after $name", ({ owner, script }) => {
    expect(idsOf(open(script), script, /^key_/)).toEqual(keyIds(owner));
  });

  it.each(CASES)("of `$header` read the same after an edit as in a cold read, after $name", ({ owner, script }) => {
    const registry = open(script);
    const text = insertAfter(registry, script, "key_6", "x");
    expect(referencesOf(registry)).toEqual(referencesOf(open(text)));
    expect(idsOf(registry, text, /^key_/)).toEqual(keyIds(owner).map((id) => id.replace("key_6", "key_6x")));
    const at = script.indexOf("key_6") + "key_6".length;
    expectEditCompilesAsCold(script, at, at, "x");
  });

  it.each(["layout", "screen", "component"])("of an outer %s belong to it after a define", (kind) => {
    const script = `${kind} main {\n  row\n${FINN}  box\n  label\n}\n`;
    const elements = /^(?:row|box|column|label)$/;
    const ids = (...names: string[]) => names.map((name) => `${kind}.main.${name}`);
    const registry = open(script);
    expect(idsOf(registry, script, elements)).toEqual(ids("row", "box", "label"));
    const text = insertAfter(registry, script, "box", "\n  column");
    expect(referencesOf(registry)).toEqual(referencesOf(open(text)));
    expect(idsOf(registry, text, elements)).toEqual(ids("row", "box", "column", "label"));
    const at = script.indexOf("box") + "box".length;
    expectEditCompilesAsCold(script, at, at, "\n  column");
  });

  it("leave the nested definitions their own keys", () => {
    const script = `define typewriter.slow {\n${TWO_DEEP}${KEYS}\n}\n`;
    expect(idsOf(open(script), script, /^(?:name|color)$/)).toEqual(["character.finn.name", "character.finn.color"]);
  });
});
