// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, it, vi } from "vitest";
import { complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const itemsAt = (body: string) => {
  const source = `override style.card {\n${body}\n}\n`;
  return complete(source.replace("|", "@0"), { program: compile(source.replace("|", "")), config }).items;
};

const labelsAt = (body: string) => itemsAt(body).map((item) => String(item.label));

describe("completion after a config key with an empty value (I-3532)", () => {
  it("offers the empty key's options on its own line", () => {
    expect(labelsAt("  margin = |\n  padding = ")).toContain("auto");
  });

  it("offers the empty key's options above a block (I-3897)", () => {
    for (const block of ["(> text) { opacity = 1 }", "text { opacity = 1 }", '["> text"] { opacity = 1 }']) {
      expect(labelsAt(`  margin = |\n  ${block}`), block).toContain("auto");
      expect(labelsAt(`  margin =|\n  ${block}`), block).toContain("auto");
    }
  });

  it("does not offer the previous key's options after the next key's equals sign", () => {
    expect(labelsAt("  margin = \n  padding = |")).not.toContain("auto");
  });

  it("does not offer the previous key's options inside the next key's quotes", () => {
    expect(labelsAt('  margin = \n  padding = "|"')).not.toContain("auto");
    expect(labelsAt('  margin = \n  padding = "r|"')).not.toContain("auto");
  });

  it("does not offer the previous key's options over a typed word on the next line", () => {
    expect(labelsAt("  margin = \n  padding = ra|")).not.toContain("auto");
  });

  it("offers the next key's own options on its line, replacing the typed word", () => {
    expect(labelsAt("  padding = \n  margin = |")).toContain("auto");
    const item = itemsAt("  padding = \n  margin = au|").find((i) => i.label === "auto");
    const range = (item!.textEdit as { range: { start: { character: number }; end: { character: number } } }).range;
    expect([range.start.character, range.end.character]).toEqual(["  margin = ".length, "  margin = au".length]);
  });

  it("offers the next key's own options right after its equals sign", () => {
    expect(labelsAt("  padding = \n  margin =| ")).toContain("auto");
    expect(labelsAt("  padding = \n  margin =| auto")).toContain("auto");
  });

  it("offers no value options in the indentation of the next line", () => {
    expect(labelsAt("  margin = \n |  padding = ")).not.toContain("auto");
  });

  it("reads an escaped quote on the next line as part of its string", () => {
    expect(labelsAt('  margin = \n  padding = "a\\"|"')).not.toContain("auto");
    expect(labelsAt('  padding = \n  margin = "a\\"b" au|')).not.toContain("auto");
  });

  it("ends the next line's value before a trailing comment", () => {
    expect(labelsAt("  padding = \n  margin = au| -- note")).toContain("auto");
    expect(labelsAt("  padding = \n  margin = auto -- no|te")).toEqual(labelsAt("  padding = 1\n  margin = auto -- no|te"));
    const item = itemsAt("  padding = \n  margin = au| -- note").find((i) => i.label === "auto");
    const range = (item!.textEdit as { range: { start: { character: number }; end: { character: number } } }).range;
    expect([range.start.character, range.end.character]).toEqual(["  margin = ".length, "  margin = au".length]);
  });

  it("offers key names, not the previous key's options, on a fresh line after it", () => {
    const labels = labelsAt("  margin = \n  pa|");
    expect(labels).not.toContain("auto");
    expect(labels).toContain("padding");
  });
});
