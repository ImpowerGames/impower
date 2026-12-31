// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";

const uri = "file:///proj/main.sd";
const lines = (...rows: string[]) => [...rows, ""].join("\n");

const DEFINED = lines("define character.MIA {", "  avatar = image.mia:face.sad", "}", "scene start", "  MIA: Hello.", "end");

const boxIn = async (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text },
      {
        uri: "file:///proj/assets/mia.svg",
        type: "image",
        name: "mia",
        ext: "svg",
        src: "/src/mia.svg",
        data: `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.sad"/></svg>`,
      },
    ],
  });
  const { program } = compiler.compile({ textDocument: { uri } });
  expect(program.diagnostics?.[uri] ?? []).toEqual([]);
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const position = document.positionAt(text.indexOf("override") + 1);
  const hover = await getHover(document, documents.tree(uri), documents.annotations(uri), program, undefined, position);
  return /```sparkdown\n([\s\S]*?)\n```/.exec((hover?.contents as { value: string }).value)![1]!;
};

test("the hover on an `override` header writes a picture with options as a script writes it (I-4766)", { timeout: 60_000 }, async () => {
  const box = await boxIn(DEFINED + lines("override character.MIA {", "}"));
  expect(box).toContain("avatar = image.mia:face.sad\n");
  expect(await boxIn(DEFINED + lines(`override ${box}`))).toBe(box);
});
