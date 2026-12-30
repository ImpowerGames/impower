import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { expect } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { compileTyped } from "./compiledTypes";

export const MAIN = "inmemory:///main.sd";
export const OTHER = "inmemory:///other.sd";
const CODES = ["UnknownProperty", "CannotExtendTable"];

export const lines = (...text: string[]) => text.join("\n") + "\n";

const ASSET_TYPES: Readonly<Record<string, string>> = { mp3: "audio", mp4: "video", ttf: "font" };

const asset = (uri: string, type: string) => ({
  uri,
  type,
  name: uri.replace(/^.*\/|\.\w+$/g, ""),
  ext: uri.replace(/^.*\./, ""),
  src: uri,
  version: 1,
  languageId: "",
});

export const compilerOf = (files: Readonly<Record<string, string>>): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS },
    files: [
      ...Object.entries(files).map(([uri, text]) => {
        const type = ASSET_TYPES[uri.replace(/^.*\./, "")];
        return type ? asset(uri, type) : { ...asset(uri, "script"), src: undefined, text, languageId: "sparkdown" };
      }),
      asset("inmemory:///portrait.png", "image"),
    ],
  } as never);
  return compiler;
};

export const undeclaredIn = (program: SparkProgram, uri = MAIN): SparkDiagnostic[] =>
  (program.diagnostics?.[uri] ?? []).filter(({ code }) => CODES.includes(code as string));

export const place = (text: string, { range, code, message }: SparkDiagnostic): string => {
  const written = text.split("\n")[range.start.line]!.slice(range.start.character, range.end.character);
  return `${range.start.line === range.end.line ? written : "(several lines)"} ${code}: ${message as string}`;
};

export const check = async (text: string, files: Record<string, string> = {}, checks?: ProgramTypeChecks): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text, ...files }), MAIN, checks);
  return undeclaredIn(program).map((diagnostic) => place(text, diagnostic));
};

export const inFunction = (...body: string[]) => lines("function probe(key)", ...body.map((line) => `  ${line}`), "end");

export const missing = (key: string, table: string, suggestion = "", written = key) =>
  `${written} UnknownProperty: Key \`${key}\` not found in table \`${table}\`${suggestion && `. Did you mean ${suggestion}?`}`;

export const extended = (key: string, owner: string, suggestion = "", written = key) =>
  `${written} CannotExtendTable: Cannot add property \`${key}\` to ${owner}${suggestion && `. Did you mean ${suggestion}?`}`;

export const edit = (compiler: SparkdownCompiler, uri: string, find: string, replacement: string) => {
  const document = compiler.documents.get(uri)!;
  const text = document.read(0, document.length);
  const at = text.indexOf(find);
  expect(at).toBeGreaterThanOrEqual(0);
  compiler.updateDocument({
    textDocument: { uri, version: document.version + 1 },
    contentChanges: [{ range: document.range(at, at + find.length), text: replacement }],
  });
};

export const textOf = (compiler: SparkdownCompiler, uri: string) => {
  const document = compiler.documents.get(uri)!;
  return document.read(0, document.length);
};
