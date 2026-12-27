import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { expect } from "vitest";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { compilerOf, edit, lines, MAIN, textOf } from "./undeclaredPropertyReports";

export const STRICT = lines("---", "typecheck: strict", "---");
export const SCENE = lines("scene start", "  A coin.", "end");

export const ITEM = lines("define item {", '  name = ""', "  sharpness = 1", "  timing {", "    duration = 1", "  }", '  tags = { "old" }', "}", "define item.sword {", "  sharpness = 5", "}");

export const written = (text: string, { range: { start, end } }: SparkDiagnostic): string => {
  const line = text.split("\n")[start.line]!;
  return start.line === end.line ? line.slice(start.character, end.character) : `${line.slice(start.character)}…`;
};

export const shown = (text: string, diagnostic: SparkDiagnostic): string => {
  const { message, severity } = diagnostic;
  const said = (typeof message === "string" ? message : message.value).split("\n")[0]!;
  return `${severity === DiagnosticSeverity.Warning ? "" : `severity ${severity} `}${written(text, diagnostic)}: ${said}`;
};

export const withoutUnused = (diagnostics: SparkDiagnostic[] = []): SparkDiagnostic[] => diagnostics.filter(({ code }) => !/Unused$/.test(String(code)));

export const reports = async (text: string, files: Record<string, string> = {}, uri = MAIN): Promise<string[]> => {
  const all: Record<string, string> = { [MAIN]: text, ...files };
  const { program } = await compileTyped(compilerOf(all), MAIN);
  return withoutUnused(program.diagnostics?.[uri]).map((diagnostic) => shown(all[uri]!, diagnostic));
};

const reportsIn = async (compiler: SparkdownCompiler, texts: Readonly<Record<string, string>>, checks: ProgramTypeChecks) => {
  const { program, stats } = await compileTyped(compiler, MAIN, checks);
  const found = Object.fromEntries(Object.entries(texts).map(([uri, text]) => [uri, withoutUnused(program.diagnostics?.[uri]).map((diagnostic) => shown(text, diagnostic))]));
  return { found, checked: stats!.checkedUnits };
};

export const newSessionReports = async (texts: Readonly<Record<string, string>>): Promise<Record<string, string[]>> => {
  const checks = newTypeChecks();
  try {
    return (await reportsIn(compilerOf(texts), texts, checks)).found;
  } finally {
    await checks.dispose();
  }
};

export const livingSession = (files: Readonly<Record<string, string>>) => {
  const compiler = compilerOf(files);
  const checks = newTypeChecks();
  return {
    edit: (uri: string, from: string, to: string) => edit(compiler, uri, from, to),
    async step(): Promise<{ found: string[]; checked: number }> {
      const texts = Object.fromEntries(Object.keys(files).map((uri) => [uri, textOf(compiler, uri)]));
      const { found, checked } = await reportsIn(compiler, texts, checks);
      expect(found).toEqual(await newSessionReports(texts));
      return { found: found[MAIN]!, checked };
    },
  };
};

export const wrong = (value: string, expected: string, found: string) => `${value}: Expected this to be '${expected}', but got '${found}'`;

export const notATime = (value: string, key: string) => `${value}: \`${key}\` takes a time in seconds or \`ms\`/\`s\` (e.g. \`${key} = 0.5\`).`;

export const inScene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");
