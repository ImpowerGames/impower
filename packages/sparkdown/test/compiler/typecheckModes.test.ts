import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { TYPE_ERROR_KINDS } from "../../src/compiler/typecheck/luau/Error";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { programContent } from "../programListing";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";
const HELPER = "inmemory:///helper.sdm";

const LUAU = `local x: string = 1\nmissing()\n`;
const NONSTRICT = ["UnknownSymbol"];
const STRICT = ["TypeMismatch", "UnknownSymbol"];
const NOCHECK: string[] = [];

interface Project {
  frontMatter?: string;
  keyword?: string;
  config?: string;
  luau?: string;
}

async function compile(project: Project): Promise<SparkProgram> {
  const lines: string[] = [];
  if (project.frontMatter !== undefined) lines.push("---", "title: Modes", `${project.keyword ?? "typecheck"}: ${project.frontMatter}`, "---", "");
  if (project.config !== undefined) lines.push("override config.typecheck {", `  mode = "${project.config}"`, "}", "");
  if (project.luau !== undefined) lines.push('run "helper"');
  else lines.push("local x: string = 1", "& missing()");
  const files = [
    { uri: MAIN, type: "script", name: "main", ext: "sd", text: lines.join("\n") + "\n", version: 1, languageId: "sparkdown" },
  ];
  if (project.luau !== undefined) {
    files.push({ uri: HELPER, type: "script", name: "helper", ext: "sdm", text: project.luau, version: 1, languageId: "sparkdown" });
  }
  const compiler = new SparkdownCompiler();
  compiler.configure({ files });
  return (await compileTyped(compiler, MAIN)).program;
}

function typeWarnings(program: SparkProgram, uri: string): string[] {
  return (program.diagnostics?.[uri] ?? []).filter((d) => TYPE_ERROR_KINDS.has(String(d.code))).map((d) => String(d.code));
}

function modeWarnings(program: SparkProgram): { at: string; message: string }[] {
  return Object.entries(program.diagnostics ?? {}).flatMap(([uri, diagnostics]) =>
    diagnostics
      .filter((d) => d.code === "unknown-typecheck-mode")
      .map((d) => ({
        at: `${uri}:${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`,
        message: reportText(d),
      })),
  );
}

describe("type checking modes", () => {
  test("non-strict is the default, for a .sd file and for a .sdm file", async () => {
    const program = await compile({});
    expect(typeWarnings(program, MAIN)).toEqual(NONSTRICT);
    expect(typeWarnings(await compile({ luau: LUAU }), HELPER)).toEqual(NONSTRICT);
    expect(modeWarnings(program)).toEqual([]);
  });

  test("every type warning is a plain-text warning with its Luau error kind as its code, at the exact range", async () => {
    const [mismatch, unknown] = ((await compile({ frontMatter: "strict" })).diagnostics?.[MAIN] ?? []).filter((d) =>
      TYPE_ERROR_KINDS.has(String(d.code)),
    );
    expect(mismatch).toMatchObject({
      code: "TypeMismatch",
      severity: 2,
      range: { start: { line: 5, character: 18 }, end: { line: 5, character: 19 } },
      message: "Expected this to be 'string', but got 'number'",
    });
    expect(unknown).toMatchObject({
      code: "UnknownSymbol",
      severity: 2,
      range: { start: { line: 6, character: 2 }, end: { line: 6, character: 9 } },
      message: "Unknown global 'missing'; consider assigning to it first",
    });
  });

  test("type checking leaves the compiled program as it would be without it", async () => {
    const source = "---\ntypecheck: strict\n---\n\nlocal x: string = 1\nlocal y = (x :: any) + 2\n\nscene start\n  & x = y\n  The end.\nend\n";
    const compiled = async (skipValidation: boolean) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        skipValidation,
        files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
      });
      const program = skipValidation
        ? compiler.compile({ textDocument: { uri: MAIN } }).program
        : (await compileTyped(compiler, MAIN)).program;
      return { program, compiled: programContent(program.chunks) };
    };
    const checked = await compiled(false);
    expect(typeWarnings(checked.program, MAIN).length).toBeGreaterThan(0);
    expect(checked.compiled).toEqual((await compiled(true)).compiled);
  });

  test("the project's config selects strict and no-check", async () => {
    expect(typeWarnings(await compile({ config: "strict" }), MAIN)).toEqual(STRICT);
    expect(typeWarnings(await compile({ config: "nocheck" }), MAIN)).toEqual(NOCHECK);
    expect(typeWarnings(await compile({ config: "nonstrict" }), MAIN)).toEqual(NONSTRICT);
    expect(typeWarnings(await compile({ config: "strict", luau: LUAU }), HELPER)).toEqual(STRICT);
  });

  test("a .sd file's front matter selects strict and no-check", async () => {
    expect(typeWarnings(await compile({ frontMatter: "strict" }), MAIN)).toEqual(STRICT);
    expect(typeWarnings(await compile({ frontMatter: "nocheck" }), MAIN)).toEqual(NOCHECK);
    expect(typeWarnings(await compile({ frontMatter: "nonstrict" }), MAIN)).toEqual(NONSTRICT);
  });

  test.each(["Typecheck", "TYPECHECK", "typeCheck"])("the front matter keyword is read in any case: %s", async (keyword) => {
    expect(typeWarnings(await compile({ keyword, frontMatter: "strict" }), MAIN)).toEqual(STRICT);
    expect(typeWarnings(await compile({ keyword, config: "strict", frontMatter: "nocheck" }), MAIN)).toEqual(NOCHECK);

    const unknown = await compile({ keyword, config: "strict", frontMatter: "bogus" });
    expect(modeWarnings(unknown)).toEqual([
      { at: `${MAIN}:2:11-2:16`, message: coded("unknown-typecheck-mode", { mode: "\"bogus\"", modes: "\"nonstrict\", \"strict\", \"nocheck\"" }) },
    ]);
    expect(typeWarnings(unknown, MAIN)).toEqual(STRICT);
  });

  test.each(["//", "--"])("a .sdm file's first line selects strict and no-check, as a %s comment", async (sign) => {
    expect(typeWarnings(await compile({ luau: `${sign}!strict\n${LUAU}` }), HELPER)).toEqual(STRICT);
    expect(typeWarnings(await compile({ luau: `${sign}!nocheck\n${LUAU}` }), HELPER)).toEqual(NOCHECK);
    expect(typeWarnings(await compile({ luau: `${sign}!nonstrict\n${LUAU}` }), HELPER)).toEqual(NONSTRICT);
    expect(typeWarnings(await compile({ config: "strict", luau: `${sign}!nonstrict\n${LUAU}` }), HELPER)).toEqual(NONSTRICT);
  });

  test("the more specific setting wins", async () => {
    expect(typeWarnings(await compile({ config: "strict", frontMatter: "nocheck" }), MAIN)).toEqual(NOCHECK);
    expect(typeWarnings(await compile({ config: "nocheck", frontMatter: "strict" }), MAIN)).toEqual(STRICT);
    expect(typeWarnings(await compile({ config: "strict", luau: `--!nonstrict\n${LUAU}` }), HELPER)).toEqual(NONSTRICT);
    expect(typeWarnings(await compile({ config: "nocheck", luau: `--!strict\n${LUAU}` }), HELPER)).toEqual(STRICT);
    expect(typeWarnings(await compile({ frontMatter: "strict", luau: LUAU }), HELPER)).toEqual(NONSTRICT);
  });

  test("an unknown mode warns where it is written, and the next setting applies", async () => {
    const configured = await compile({ config: "strictt" });
    expect(modeWarnings(configured)).toEqual([
      {
        at: `${MAIN}:1:9-1:18`,
        message: coded("unknown-typecheck-mode", { mode: "\"strictt\"", modes: "\"nonstrict\", \"strict\", \"nocheck\"" }),
      },
    ]);
    expect(typeWarnings(configured, MAIN)).toEqual(NONSTRICT);

    const fronted = await compile({ config: "strict", frontMatter: "loose" });
    expect(modeWarnings(fronted)).toEqual([
      { at: `${MAIN}:2:11-2:16`, message: coded("unknown-typecheck-mode", { mode: "\"loose\"", modes: "\"nonstrict\", \"strict\", \"nocheck\"" }) },
    ]);
    expect(typeWarnings(fronted, MAIN)).toEqual(STRICT);
  });

  test.each(["//", "--"])("a .sdm file's %s directive Luau would not read is warned about as Luau's linter warns, and the project's mode applies", async (sign) => {
    const directives = (program: SparkProgram) =>
      (program.diagnostics?.[HELPER] ?? [])
        .filter((d) => d.code === "CommentDirective")
        .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.message}`);

    const misspelt = await compile({ config: "nocheck", luau: `${sign}!strictt\n${LUAU}` });
    expect(directives(misspelt)).toEqual(["0:0-0:10 Unknown comment directive 'strictt'; did you mean 'strict'?"]);
    expect(typeWarnings(misspelt, HELPER)).toEqual(NOCHECK);

    const accented = await compile({ luau: `${sign}!stríct\n${LUAU}` });
    expect(directives(accented)).toEqual(["0:0-0:9 Unknown comment directive 'stríct'; did you mean 'strict'?"]);
    expect(typeWarnings(accented, HELPER)).toEqual(NONSTRICT);

    const late = await compile({ luau: `${sign}!strict\n${sign}!nocheck\n${LUAU}${sign}!nocheck\n` });
    expect(directives(late)).toEqual([
      "1:0-1:10 Comment directive with the type checking mode has already been used",
      "4:0-4:10 Comment directive is ignored because it is placed after the first non-comment token",
    ]);
    expect(typeWarnings(late, HELPER)).toEqual(STRICT);

    const extra = await compile({ luau: `${sign}!strict please\n${LUAU}` });
    expect(directives(extra)).toEqual(["0:0-0:16 Comment directive with the type checking mode has extra symbols at the end of the line"]);
    expect(typeWarnings(extra, HELPER)).toEqual(NONSTRICT);
  });
});
