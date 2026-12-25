import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { createNodeAnalysisBackend } from "@impower/sparkdown/src/analysis-backend/node-loader";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import { compileWithTypes } from "@impower/sparkdown/src/typecheck/compileWithTypes";
import { ProgramTypeChecks } from "@impower/sparkdown/src/typecheck/ProgramTypeChecks";
import { afterAll, describe, expect, test } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
import { getCodeActions, type ActionableDiagnostic } from "../../src/utils/providers/getCodeActions";

const MAIN = "file://proj/main.sd";
const CODES = ["UnknownProperty", "CannotExtendTable"];

const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });

afterAll(() => checks.dispose());

const script = (line: string) =>
  [
    "define character.hero {",
    '  name = "Hero"',
    '  declare ["battle cry"] = "Ha!"',
    "  declare timing {",
    "    duration = 1",
    "    direction = 1",
    "  }",
    "}",
    "",
    "scene start",
    `  ${line}`,
    "end",
    "",
  ].join("\n");

const reported = async (text: string): Promise<SparkDiagnostic[]> => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = await compileWithTypes(compiler, { textDocument: { uri: MAIN } }, checks);
  return (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => CODES.includes(code as string));
};

const offered = async (line: string) => {
  const text = script(line);
  const found = await reported(text);
  expect(found).toHaveLength(1);
  const document = TextDocument.create(MAIN, "sparkdown", 1, text);
  return getCodeActions(document, [found[0] as ActionableDiagnostic]).map(({ title, kind, isPreferred, edit }) => ({
    title,
    kind,
    preferred: isPreferred,
    text: TextDocument.applyEdits(document, edit!.changes![MAIN]!),
  }));
};

const use = (name: string, line: string, preferred = true) => ({
  title: `Use ${name} instead`,
  kind: "quickfix",
  preferred,
  text: script(line),
});

describe("the quick fixes of an undeclared property in script code", { timeout: 240_000 }, () => {
  test("put the declared name in place of the one a read or a write has", async () => {
    expect(await offered("& print(character.hero.nmae)")).toEqual([use("name", "& print(character.hero.name)")]);
    expect(await offered('& character.hero.nmae = "Hal"')).toEqual([use("name", '& character.hero.name = "Hal"')]);
    expect(await offered("Hello {character.hero.nmae}.")).toEqual([use("name", "Hello {character.hero.name}.")]);
  });

  test("offer each close name", async () => {
    expect(await offered("& print(character.hero.timing.durction)")).toEqual([
      use("duration", "& print(character.hero.timing.duration)"),
      use("direction", "& print(character.hero.timing.direction)", false),
    ]);
  });

  test("write the path to a property that stands deeper", async () => {
    expect(await offered("& print(character.hero.duration)")).toEqual([
      use("timing.duration", "& print(character.hero.timing.duration)"),
    ]);
  });

  test("keep the quotes of a name in brackets", async () => {
    expect(await offered('& print(character.hero["battel cry"])')).toEqual([
      use('"battle cry"', '& print(character.hero["battle cry"])'),
    ]);
  });

  test("are none for a property near no other", async () => {
    expect(await offered("& print(character.hero.zzqx)")).toEqual([]);
  });
});
