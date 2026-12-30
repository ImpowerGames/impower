import { afterAll, expect, test } from "vitest";
import { createNodeAnalysisBackend } from "../../src/analysis-backend/node-loader";
import { compileWithTypes } from "../../src/typecheck/compileWithTypes";
import { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { errorsOf, MAIN_URI, programCompiler, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

const checks = new ProgramTypeChecks(createNodeAnalysisBackend(), { checkDeadlineMs: 60_000 });

afterAll(() => checks.dispose());

const typedMessages = async (mode: string, kind: string, name: string) => {
  const lines = ["---", `typecheck: ${mode}`, "---", `${kind} shop { text "x" }`, `define tool { declare c = ${kind}.${name}, declare d: any = ${kind}.${name} }`];
  const { compiler } = programCompiler({ [MAIN_URI]: `${lines.join("\n")}\nscene start\n  Hi.\nend\n` });
  const { program } = await compileWithTypes(compiler, { textDocument: { uri: MAIN_URI } }, checks);
  return [...errorsOf(program), ...warningsOf(program)];
};

test.each(["nonstrict", "strict"])(
  "a layout or component value has at most one message where the script is checked as %s (I-4347)",
  async (mode) => {
    for (const kind of ["layout", "component"]) {
      const misspelt = [4, coded("unresolved-path-with-match", { path: `${kind}.shpo`, match: `${kind}.shop` })];
      expect(await typedMessages(mode, kind, "shop")).toEqual([]);
      expect(await typedMessages(mode, kind, "shpo")).toEqual([misspelt, misspelt]);
    }
  },
  240_000,
);
