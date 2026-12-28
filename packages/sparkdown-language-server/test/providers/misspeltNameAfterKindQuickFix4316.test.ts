import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { UNRESOLVED_PATH_CODES } from "@impower/sparkdown/src/compiler/diagnostics";
import { expect, test, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { getCodeActions } from "../../src/utils/providers/getCodeActions";

const MAIN = "file://proj/main.sd";

const script = (value: string) =>
  [
    "define ware { price = 1 }",
    "define ware.lamp { price = 2 }",
    `define tool { declare c = { ${value} } }`,
    "scene start",
    "  Hi.",
    "end",
    "",
  ].join("\n");

const fixes = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const found = (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => UNRESOLVED_PATH_CODES.includes(String(code)));
  const document = TextDocument.create(MAIN, "sparkdown", 1, text);
  return getCodeActions(document, found).map(({ title, edit }) => ({
    title,
    text: TextDocument.applyEdits(document, edit!.changes![MAIN]!),
  }));
};

test.each([
  ["ware.prcie", "ware.price"],
  ["ware.lmap", "ware.lamp"],
  ["ware.lamp.prcie", "ware.lamp.price"],
])("the quick fix of `%s` writes `%s` (I-4316)", (written, match) => {
  expect(fixes(script(written))).toEqual([{ title: `Use ${match} instead`, text: script(match) }]);
});
