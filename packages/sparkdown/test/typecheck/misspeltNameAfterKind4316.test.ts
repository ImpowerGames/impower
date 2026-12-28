import { afterAll, expect, test } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { compileWithTypes } from "../../src/typecheck/compileWithTypes";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { errorsOf, MAIN_URI, programCompiler, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });

afterAll(() => checks.dispose());

const typedMessages = async (mode: string, value: string) => {
  const text = [
    "---",
    `typecheck: ${mode}`,
    "---",
    "define ware { price = 1 }",
    "define ware.lamp { price = 2 }",
    `define tool { declare c = { ${value} } }`,
    "scene start",
    "  Hi.",
    "  & print(ware.lamp.prcie)",
    "end",
    "",
  ].join("\n");
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  const { program } = await compileWithTypes(compiler, { textDocument: { uri: MAIN_URI } }, checks);
  return [...errorsOf(program), ...warningsOf(program)];
};

const IN_CODE = [8, coded("undeclared-key-with-match", { property: "prcie", table: "lamp", match: "price" })];

test.each(["nonstrict", "strict"])(
  "a misspelt name in a definition value has one message where the script is checked as %s (I-4316)",
  async (mode) => {
    expect(await typedMessages(mode, "ware.lamp.price")).toEqual([IN_CODE]);
    expect(await typedMessages(mode, "ware.prcie")).toEqual([
      [5, coded("unresolved-path-with-match", { path: "ware.prcie", match: "ware.price" })],
      IN_CODE,
    ]);
    expect(await typedMessages(mode, "ware.lamp.prcie")).toEqual([
      [5, coded("unresolved-path-with-match", { path: "ware.lamp.prcie", match: "ware.lamp.price" })],
      IN_CODE,
    ]);
  },
  240_000,
);
