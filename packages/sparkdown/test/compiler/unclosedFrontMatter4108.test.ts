import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import frontMatterLines from "../../src/compiler/validators/script/frontMatterLines.diagnostics";
import { compileTyped } from "../typecheck/compiledTypes";

const URI = "file:///proj/main.sd";
const STORY = ["", "scene start", '  local x: number = "hello"', "  He walks into the room.", "end", ""];
const MESSAGE =
  "This front matter is missing its closing `---`. Without it, the rest of the script is read as part of this front matter.";

const compilerFor = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const diagnostics = async (compiler: SparkdownCompiler) =>
  ((await compileTyped(compiler, URI)).program.diagnostics?.[URI] ?? []).map(
    ({ range, severity, code, message }) => ({
      range,
      severity,
      code,
      message: typeof message === "string" ? message : message.value,
    }),
  );

const unclosed = async (compiler: SparkdownCompiler) =>
  (await diagnostics(compiler))
    .filter(({ message }) => message.includes("missing its closing"))
    .map(({ range, severity, message }) => ({ range, severity, message }));

const reportAt = (line: number, dashes = 3) => ({
  range: { start: { line, character: 0 }, end: { line, character: dashes } },
  severity: 1,
  message: MESSAGE,
});

describe("a front matter with no closing `---` is reported on its opening `---` (I-4108)", () => {
  test.each([
    ["the ticket's script", ["---", "title: The Heist", "typecheck = strict", ...STORY], 0, 3],
    ["no fields", ["---", ...STORY], 0, 3],
    ["nothing after the opening line", ["---"], 0, 3],
    ["spaces after a longer opening line", ["-----  ", "title: A", ...STORY], 0, 5],
    ["a comment above it", ["-- note", "---", "title: A", ...STORY], 1, 3],
    ["an indented closing line", ["---", "title: A", "  ---", ...STORY], 0, 3],
    ["a closing line of two dashes", ["---", "title: A", "--", ...STORY], 0, 3],
    ["a second front matter below a closed one", ["---", "title: A", "---", "", "---", ...STORY], 4, 3],
  ])("%s", async (_, lines, line, dashes) => {
    for (const eol of ["\n", "\r\n"]) {
      expect(await unclosed(compilerFor(lines.join(eol)))).toEqual([reportAt(line, dashes)]);
    }
  });

  test("the lines it takes in get no report of their own", async () => {
    const codes = (await diagnostics(compilerFor(["---", "title: The Heist", "typecheck = strict", ...STORY].join("\n")))).map(({ code }) => code);
    expect(codes.filter((code) => Object.hasOwn(frontMatterLines, String(code)))).toEqual([]);
  });

  test("the report follows an edit that closes and reopens it", async () => {
    const compiler = compilerFor(["---", "title: A", "typecheck: strict", ...STORY].join("\n"));
    expect(await unclosed(compiler)).toEqual([reportAt(0)]);
    const at = { line: 3, character: 0 };
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: at, end: at }, text: "---" }],
    } as never);
    expect((await diagnostics(compiler)).map(({ code }) => code)).toEqual(["TypeMismatch"]);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{ range: { start: at, end: { line: 3, character: 3 } }, text: "" }],
    } as never);
    expect(await unclosed(compiler)).toEqual([reportAt(0)]);
  });
});

test.each([
  ["a closed front matter", ["---", "title: A", "---", ...STORY]],
  ["a closed empty front matter", ["---", "---", ...STORY]],
  ["a closing line that ends the script", ["---", "title: A", "---"]],
  ["a longer closing line", ["---", "title: A", "-----  ", ...STORY]],
  ["a closing line below an indented value", ["---", "notes:", "  one", "  two", "---", ...STORY]],
  ["a dashed comment", ["--- note", ...STORY]],
  ["no front matter", STORY],
])("%s is not reported", async (_, lines) => {
  expect(await unclosed(compilerFor(lines.join("\n")))).toEqual([]);
});
