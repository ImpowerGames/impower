// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, it, vi } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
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

const completeAt = (source: string) => {
  const text = source.replace("|", "");
  return complete(source.replace("|", "@0"), { program: compile(text), config }).items;
};

const labelsAt = (source: string) => completeAt(source).map((item) => String(item.label));

const writtenAt = (source: string, label: string) => {
  const item = completeAt(source).find((i) => i.label === label);
  return (item?.textEdit as { newText: string } | undefined)?.newText ?? item?.insertText ?? item?.label;
};

const hoverAt = async (text: string, needle: string, offsetInNeedle = 1) => {
  const documents = new SparkdownDocumentRegistry(["declarations", "references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(MAIN)!;
  const index = text.lastIndexOf(needle);
  expect(index).toBeGreaterThanOrEqual(0);
  const hover = await getHover(
    document,
    documents.tree(MAIN),
    documents.annotations(MAIN),
    compile(text),
    config,
    document.positionAt(index + offsetInNeedle),
  );
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

const spin = (value: string) => `define animation.spin {\n  timing {\n    iterations = ${value}\n  }\n}\n`;

describe("number forms complete in a numeric config define value (I-3640)", () => {
  it("offers Infinity after Inf", () => {
    expect(labelsAt(spin("Inf|"))).toContain("Infinity");
    expect(writtenAt(spin("Inf|"), "Infinity")).toBe("Infinity");
  });

  it("offers NaN and math.huge in an empty numeric value", () => {
    expect(labelsAt(spin("|"))).toEqual(expect.arrayContaining(["Infinity", "NaN", "math.huge", "math.pi"]));
  });

  it("offers the math constants after math.", () => {
    const labels = labelsAt(spin("math.|"));
    expect(labels).toEqual(expect.arrayContaining(["huge", "pi"]));
    expect(writtenAt(spin("math.|"), "huge")).toBe("huge");
  });

  it("offers the math constants after math. and a partial name", () => {
    expect(labelsAt(spin("math.hu|"))).toContain("huge");
  });

  it("offers them on the right of constant arithmetic", () => {
    expect(labelsAt(spin("2 * math.|"))).toContain("pi");
  });

  it("not in a value whose property reads text", () => {
    expect(labelsAt("define style.card {\n  text_align = |\n}\n")).not.toContain("Infinity");
    expect(labelsAt('define animation.spin {\n  timing {\n    easing = |\n  }\n}\n')).not.toContain("Infinity");
  });

  it("not inside a quoted value", () => {
    expect(labelsAt(spin('"Inf|"'))).not.toContain("Infinity");
  });

  it("not in a story-text literal's text, but in its braces", () => {
    expect(labelsAt(spin("@`Inf|`"))).not.toContain("Infinity");
    expect(labelsAt(spin("@`|`"))).not.toContain("Infinity");
    expect(labelsAt(spin("@`{Inf|}`"))).toContain("Infinity");
  });
});

describe("number forms explain themselves on hover in a config define value (I-3640)", () => {
  it("Infinity", async () => {
    const value = await hoverAt(spin("Infinity"), "Infinity", 2);
    expect(value).toContain("number");
    expect(value).toContain("infinity");
  });

  it("NaN", async () => {
    const value = await hoverAt(spin("NaN"), "NaN", 1);
    expect(value).toContain("number");
    expect(value).toContain("not a number");
  });

  it("math.huge, on either part", async () => {
    for (const offset of [1, 6]) {
      const value = await hoverAt(spin("math.huge"), "math.huge", offset);
      expect(value).toContain("number");
      expect(value).toContain("infinity");
    }
  });

  it("math.pi", async () => {
    const value = await hoverAt(spin("math.pi"), "math.pi", 6);
    expect(value).toContain("3.14159");
  });

  it("constant arithmetic states the number it reads as", async () => {
    const value = await hoverAt(spin("2 * 3 + 1"), "2 * 3 + 1", 2);
    expect(value).toContain("number");
    expect(value).toContain("7");
  });

  it("not a plain number literal", async () => {
    expect(await hoverAt(spin("12"), "12", 1)).toBe("");
  });
});
