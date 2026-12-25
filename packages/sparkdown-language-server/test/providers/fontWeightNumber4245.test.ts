import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { compileTyped } from "@impower/sparkdown/test/typecheck/compiledTypes";
import { describe, expect, test, vi } from "vitest";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///proj/main.sd";
const STORY = "\nscene start\n  Hi.\nend\n";

vi.setConfig({ testTimeout: 1_200_000 });

const compile = async (source: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS },
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source + STORY, version: 1, languageId: "sparkdown" },
    ],
  } as never);
  const { program } = await compileTyped(compiler, URI);
  return {
    messages: Object.values(program.diagnostics ?? {})
      .flat()
      .map(({ message }) => (typeof message === "string" ? message : message.value)),
    weight: program.context?.["font"]?.["title"]?.["font_weight"],
  };
};

const font = (line: string) => compile(`define font.title {\n  ${line}\n}\n`);

describe("a font's weight is a number or a string (#4245)", () => {
  test.each([1, 100, 400, 450, 700, 900, 1000])("the number %d is accepted and kept", async (weight) => {
    expect(await font(`font_weight = ${weight}`)).toEqual({ messages: [], weight });
  });

  test.each(["normal", "bold", "700", "100 900"])('the string "%s" is accepted and kept', async (weight) => {
    expect(await font(`font_weight = "${weight}"`)).toEqual({ messages: [], weight });
  });

  test("a value of another type is still reported", async () => {
    expect((await font("font_weight = true")).messages).toEqual(["Expected this to be 'number | string', but got 'boolean'"]);
  });

  test("a number is still reported where only words are listed", async () => {
    expect((await font("font_style = 50")).messages).toEqual(["Expected this to be 'string', but got 'number'"]);
  });

  test("completion offers the same words and no number of the range", () => {
    const { labels } = complete("define font.mine {\n  font_weight = @1\n}\n", {
      program: compileProject("define font.mine {\n}\n"),
      config: { definitions: { schemas: DEFAULT_SCHEMA_DEFINITIONS } },
    });
    const weights = labels.filter((label) => /^(normal|bold|\d+)$/.test(label));
    expect(weights).toEqual(["normal", "bold", "100", "200", "300", "400", "500", "600", "700", "800", "900"]);
  });
});
