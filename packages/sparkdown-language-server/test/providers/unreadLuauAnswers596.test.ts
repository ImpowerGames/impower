import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it, vi } from "vitest";
import { answerPreviewLine } from "../../src/utils/providers/answerPreviewLine";
import { getDocumentColors } from "../../src/utils/providers/getDocumentColors";
import { getSemanticTokens } from "../../src/utils/providers/getSemanticTokens";
import { getSynthFields } from "../../src/utils/providers/getSynthFields";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///project/main.sd";
const TOOLS = "file:///project/tools.luau";
const MAIN_TEXT = `define color.brand = "#ff8800"

define synth.beep {
  volume = 0.5
}

function helper()
  return 1
end

scene start
  Hello.
end
`;

const answers = async (documents: SparkdownDocumentRegistry, program: SparkProgram | undefined) => {
  const document = documents.get(TOOLS)!;
  const annotations = documents.annotations(TOOLS);
  const source = {
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    currentProgram: async () => program,
    compilerConfig: undefined,
  };
  const preview = [];
  for (let line = 0; line < document.lineCount; line++) {
    preview.push(await answerPreviewLine(source as never, { textDocument: { uri: TOOLS }, line } as never));
  }
  return {
    colors: getDocumentColors(document, annotations, program),
    tokens: getSemanticTokens(document, annotations, program),
    synth: await getSynthFields(source as never, TOOLS),
    preview,
  };
};

describe("what the editor asks about a Luau file that no script reads", () => {
  it.each([
    ["names from main.sd", `local a = "brand"\nlocal c = "#ff0000"\nhelper()\nlocal d = start\nreturn { start = start }\n`, 1],
    ["a color in a define", `define style.box {\n  background_color = "brand"\n  color = "#00ff00"\n}\n`, 1],
    ["a synth", `define synth.boop as synth.beep {\n  volume = 0.2\n}\n`, 0],
    ["a divert", `local x = 1\n-> start\n& helper()\n`, 0],
  ])("is answered the same with main.sd's program and with none: %s", async (_title, text, colors) => {
    const files = [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: MAIN_TEXT, version: 1, languageId: "sparkdown" },
      { uri: TOOLS, type: "script", name: "tools", ext: "luau", text, version: 1, languageId: "sparkdown-luau" },
    ];
    const compiler = new SparkdownCompiler();
    compiler.configure({ files } as never);
    const { program } = compiler.compile({ textDocument: { uri: MAIN } } as never);
    const documents = new SparkdownDocumentRegistry(["colors", "semantics", "characters", "declarations", "references"]);
    for (const { uri, text, languageId } of files) documents.set({ textDocument: { uri, text, version: 1, languageId } });

    expect(program.scripts).not.toHaveProperty([TOOLS]);
    const withProgram = await answers(documents, program);
    expect(withProgram.colors).toHaveLength(colors);
    expect(await answers(documents, undefined)).toEqual(withProgram);
  });
});
