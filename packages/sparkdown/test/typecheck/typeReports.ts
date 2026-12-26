import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { compileTyped } from "./compiledTypes";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";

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

export const wrong = (value: string, expected: string, found: string) => `${value}: Expected this to be '${expected}', but got '${found}'`;

export const notATime = (value: string, key: string) => `${value}: \`${key}\` takes a time in seconds or \`ms\`/\`s\` (e.g. \`${key} = 0.5\`).`;

export const inScene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");
