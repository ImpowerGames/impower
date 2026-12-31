// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, it, vi } from "vitest";
import { complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const config = { useBuiltinsPrelude: true, definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const styleOf = (line: string, inBlock: boolean) => `override style.card {\n${inBlock ? `  (& >> *) {\n    ${line}\n  }` : `  ${line}`}\n}\n`;

describe.each([
  ["at the top level of a style", false],
  ["in a block of a style", true],
])("overflow %s (I-3943)", (_, inBlock) => {
  it.each(["overflow", "overflow_x", "overflow_y"])("%s offers its CSS values and true and false, each once and each accepted", (name) => {
    const source = styleOf(`${name} = |`, inBlock);
    const { items } = complete(source.replace("|", "@0"), { program: compile(source.replace("|", "")), config });
    const texts = items.map((item) => (item.textEdit as { newText: string } | undefined)?.newText ?? item.insertText ?? item.label);
    expect(texts).toEqual(['"visible"', '"hidden"', '"clip"', '"scroll"', '"auto"', "true", "false"]);
    for (const text of texts) {
      const found = compile(styleOf(`${name} = ${text}`, inBlock)).diagnostics?.[MAIN] ?? [];
      expect(found.filter(({ code }) => code === "property-type"), text).toEqual([]);
    }
  });
});
