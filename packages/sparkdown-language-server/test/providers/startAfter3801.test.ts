// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";
import { interpreterOptionalDefinitions } from "@impower/spark-engine/src/game/modules/interpreter/interpreterOptionalDefinitions";
import { interpreterSchemaDefinitions } from "@impower/spark-engine/src/game/modules/interpreter/interpreterSchemaDefinitions";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { complete } from "./completionHarness";

const MAIN = "file:///proj/main.sd";

const config = {
  definitions: { schemas: interpreterSchemaDefinitions(), optionals: interpreterOptionalDefinitions() },
} as unknown as SparkdownCompilerConfig;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const labels = (source: string) => complete(source, { config, program: compile("") }).labels;

const hoverAt = async (text: string, word: string) => {
  const line = text.split("\n").findIndex((each) => each.includes(word));
  const character = text.split("\n")[line]!.indexOf(word) + 1;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const hover = await getHover(documents.get(MAIN), documents.tree(MAIN), documents.annotations(MAIN), compile(text), config, { line, character });
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

describe("start_after in a typewriter (I-3801)", () => {
  it("is offered with the other fields of a define typewriter", () => {
    expect(labels("define typewriter.left {\n  sta@0\n}\n")).toContain("start_after");
  });

  it.each(["define typewriter.left {\n  start_after = @0\n}\n", 'define typewriter.left {\n  start_after = "@0"\n}\n'])(
    "offers its three values in %j",
    (source) => {
      expect(labels(source).map((label) => label.replaceAll('"', ""))).toEqual(expect.arrayContaining(["resize", "motion", "nothing"]));
    },
  );

  const script = (value: string) => `define typewriter.left {\n  letter_pause = 0.025\n  start_after = "${value}"\n}\n`;

  it("describes the field, its values and what happens without it", async () => {
    const value = await hoverAt(script("motion"), "start_after");
    expect(value).toContain("typewriter field");
    for (const each of ["resize", "motion", "nothing"]) {
      expect(value).toContain(`"${each}"`);
    }
    expect(value).toContain("Without it");
  });

  it.each([
    ["resize", "its box has its size and shape"],
    ["motion", "nothing in its box is moving"],
    ["nothing", "the line starts"],
  ])("describes the value %s", async (value, meaning) => {
    expect(await hoverAt(script(value), `"${value}"`)).toContain(meaning);
  });

  it("describes a value in a one-line define", async () => {
    expect(await hoverAt('define typewriter.left { letter_pause = 0, start_after = "motion" }\n', '"motion"')).toContain("nothing in its box is moving");
  });

  it.each(["motion", '"motion', `"motion'`])("does not describe %s, which is not a whole quoted value", async (value) => {
    expect(await hoverAt(`define typewriter.left {\n  start_after = ${value}\n}\n`, "motion")).not.toContain("nothing in its box is moving");
  });

  it("says nothing about a value the field does not take, or the same field of another kind", async () => {
    expect(await hoverAt(script("later"), '"later"')).toBe("");
    expect(await hoverAt('define animation.left {\n  start_after = "motion"\n}\n', '"motion"')).not.toContain("nothing in its box");
  });
});
