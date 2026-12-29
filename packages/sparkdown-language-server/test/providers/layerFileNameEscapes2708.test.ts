// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";

const ROOT = "file://local";
const MAIN = `${ROOT}/main.sd`;
const TEXT = "[[mia]] [[ava]]";
const PATHS = [
  "assets/mia/90 body.png",
  "assets/mia/60 face.happy#2.png",
  "assets/mia/50 face.happy%41/40 brow?.png",
  "assets/ava.png",
  "assets/ava 60 face.happy#2.png",
  "assets/ava 50 face.happy%41.png",
];

const listedAt = async (column: number) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, name: "main", type: "script", ext: "sd", text: TEXT, languageId: "sparkdown", version: 1 },
      ...PATHS.map((path) => {
        const uri = `${ROOT}/${path}`;
        return { uri, type: "image", name: path.split("/").at(-1)!.split(/[. ]/)[0]!, ext: "png", src: uri, version: 1 };
      }),
    ] as never,
  });
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: MAIN, text: TEXT, version: 1, languageId: "sparkdown" } });
  const hover = await getHover(documents.get(MAIN), documents.tree(MAIN), documents.annotations(MAIN), program!, undefined, {
    line: 0,
    character: column,
  });
  const markup = (hover?.contents as { value: string } | undefined)?.value ?? "";
  return [...markup.matchAll(/^- `([^`]+)`$/gm)].map((match) => match[1]);
};

it("lists the web editor's layer files under their exact names on hover (#2708)", async () => {
  expect(await listedAt(3)).toEqual(["90 body.png", "60 face.happy#2.png", "50 face.happy%41/40 brow?.png"]);
  expect(await listedAt(11)).toEqual(["ava.png", "ava 60 face.happy#2.png", "ava 50 face.happy%41.png"]);
});
