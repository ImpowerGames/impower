import { expect } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { withTypes } from "./compiledTypes";

export const MAIN = "inmemory:///main.sd";
const CODES = ["unresolved-variable", "UnknownSymbol", "missing-handler"];

export const lines = (...text: string[]) => text.join("\n") + "\n";
export const scene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");

export const compilerOf = (text: string, others: Readonly<Record<string, string>> = {}): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: Object.entries({ main: text, ...others }).map(([name, own]) => ({
      uri: `inmemory:///${name}.sd`,
      type: "script",
      name,
      ext: "sd",
      text: own,
      version: 1,
      languageId: "sparkdown",
    })),
  } as never);
  return compiler;
};

export const programOf = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: MAIN } }).program;

export const textOf = (compiler: SparkdownCompiler): string => {
  const document = compiler.documents.get(MAIN)!;
  return document.read(0, document.length);
};

export const reported = (text: string, { diagnostics }: SparkProgram): string[] =>
  (diagnostics?.[MAIN] ?? [])
    .filter(({ code }) => CODES.includes(code as string))
    .sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character)
    .map(({ range: { start, end }, code, message, severity }: SparkDiagnostic) => {
      expect(end.line).toBe(start.line);
      expect(severity).toBe(DiagnosticSeverity.Warning);
      const written = text.split("\n")[start.line]!.slice(start.character, end.character);
      return `${start.line}:${start.character} ${written} ${code}: ${typeof message === "string" ? message : message.value}`;
    });

export const found = async (text: string, others?: Record<string, string>): Promise<string[]> => {
  const compiler = compilerOf(text, others);
  return reported(text, (await withTypes(compiler, programOf(compiler))).program);
};

export const missing = (at: string, name = "nowhere") => `${at} ${name} unresolved-variable: Cannot find variable named \`${name}\``;
export const unknown = (at: string) => `${at} nowhere UnknownSymbol: Unknown global 'nowhere'; consider assigning to it first`;

export const edit = (compiler: SparkdownCompiler, find: string, replacement: string): void => {
  const document = compiler.documents.get(MAIN)!;
  const at = textOf(compiler).indexOf(find);
  expect(at).toBeGreaterThanOrEqual(0);
  compiler.updateDocument({
    textDocument: { uri: MAIN, version: document.version + 1 },
    contentChanges: [{ range: document.range(at, at + find.length), text: replacement }],
  });
};
