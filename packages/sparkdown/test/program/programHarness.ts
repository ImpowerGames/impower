import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkdownCompilerConfig } from "../../src/compiler/types/configTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { ProgramResolver } from "../../src/program/ProgramResolver";
import type { ProgramRoot, SequenceRow } from "../../src/program/ProgramRoot";
import { blockCount } from "../../src/program/ProgramChunk";
import type { CorpusStory } from "../corpus/CorpusStory";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { describeRoot, flowRows } from "./describeRoot";

export type { RecordingContext };

export { describeRoot };
export {
  storyBeats,
  storyRun,
  type Beat,
  type Menu,
  type MenuChoice,
} from "./storyRun";

ChunkStore.verifyBuilds = true;
ProgramResolver.verifyFacts = true;

export const MAIN_URI = "inmemory:///main.sd";

export const scriptFiles = (texts: Record<string, string>) =>
  Object.entries(texts).map(([uri, text]) => ({
    uri,
    type: "script",
    name: uri.split("/").at(-1)!.split(".")[0]!,
    ext: uri.endsWith(".luau") ? "luau" : "sd",
    text,
    version: 1,
    languageId: uri.endsWith(".luau") ? "luau" : "sparkdown",
  }));

export function assertNoSilentNoProgram(program: SparkProgram): void {
  if (program.chunks) {
    return;
  }
  const errors = Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1);
  if (errors.length === 0) {
    throw new Error("The compile made no program and reported no error.");
  }
}

export function programCompiler(
  texts: Record<string, string>,
  config: SparkdownCompilerConfig = {},
) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: scriptFiles(texts) as never,
    ...config,
  });
  return {
    compiler,
    compile(uri = MAIN_URI): { program: SparkProgram } {
      ProgramResolver.factFailures = [];
      const program = compiler.compile({ textDocument: { uri } }).program;
      if (ProgramResolver.factFailures.length > 0) {
        throw new Error(
          `ProgramResolver.verifyFacts: ${ProgramResolver.factFailures.join("; ")}`,
        );
      }
      assertNoSilentNoProgram(program);
      return { program };
    },
  };
}

function diagnosticsOf(program: SparkProgram, severity: number): [number, string][] {
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === severity)
    .map((d) => [
      d.range.start.line,
      typeof d.message === "string" ? d.message : d.message.value,
    ]);
}

export function errorsOf(program: SparkProgram): [number, string][] {
  return diagnosticsOf(program, 1);
}

export function placedProblemsOf(
  program: SparkProgram,
): ["error" | "warning", string, string][] {
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1 || d.severity === 2)
    .map(({ severity, range: { start, end }, message }) => [
      severity === 1 ? "error" : "warning",
      `${start.line}:${start.character}-${end.line}:${end.character}`,
      typeof message === "string" ? message : message.value,
    ]);
}

export function placedErrorsOf(program: SparkProgram): [string, string][] {
  return placedProblemsOf(program)
    .filter(([severity]) => severity === "error")
    .map(([, place, message]) => [place, message]);
}

export const placeOf = (line: number, character: number, text: string): string =>
  `${line}:${character}-${line}:${character + text.length}`;

export function warningsOf(program: SparkProgram): [number, string][] {
  return diagnosticsOf(program, 2);
}

export function compileScript(
  text: string,
  config: SparkdownCompilerConfig = {},
): { program: SparkProgram; compiler: SparkdownCompiler } {
  const c = programCompiler({ [MAIN_URI]: text }, config);
  return { ...c.compile(), compiler: c.compiler };
}

const PROJECT_URI = "inmemory:///";

const projectPathOf = (uri: string): string => {
  if (!uri.startsWith(PROJECT_URI)) {
    throw new Error(`A recorded story's files are under ${PROJECT_URI}, and ${uri} is not.`);
  }
  return uri.slice(PROJECT_URI.length);
};

export function recordedScript(
  texts: string | Record<string, string>,
  context: RecordingContext,
): CorpusStory {
  const files = typeof texts === "string" ? { [MAIN_URI]: texts } : texts;
  return recordedStory(
    new Map(Object.entries(files).map(([uri, text]) => [projectPathOf(uri), text])),
    "story",
    context,
  ).story;
}

export function programSession(
  text: string,
  configure?: (compiler: SparkdownCompiler) => void,
) {
  const c = programCompiler({ [MAIN_URI]: text });
  configure?.(c.compiler);
  let current = text;
  let version = 1;
  let program: SparkProgram;
  const quiet = <T>(run: () => T): T => {
    const { warn, error, log } = console;
    console.warn = console.error = console.log = () => {};
    try {
      return run();
    } finally {
      console.warn = warn;
      console.error = error;
      console.log = log;
    }
  };
  const posAt = (offset: number) => {
    const before = current.slice(0, offset).split("\n");
    return { line: before.length - 1, character: before.at(-1)!.length };
  };
  const compile = () => quiet(() => (program = c.compile().program));
  const replace = (from: number, to: number, insert: string): ProgramRoot => {
    version += 1;
    c.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start: posAt(from), end: posAt(to) }, text: insert }],
    });
    current = current.slice(0, from) + insert + current.slice(to);
    return compile().chunks!;
  };
  return {
    compiler: c.compiler,
    root: compile().chunks!,
    get program(): SparkProgram {
      return program;
    },
    get text(): string {
      return current;
    },
    edit(before: string, after: string): ProgramRoot {
      const at = current.indexOf(before);
      if (at < 0) {
        throw new Error(`No ${JSON.stringify(before)} to edit.`);
      }
      return replace(at, at + before.length, after);
    },
    replace,
    reseed() {
      reseedBinaryTable(c.compiler);
    },
  };
}

export function reseedBinaryTable(compiler: SparkdownCompiler): void {
  const story = (compiler as any)._story;
  const table = story.binaryTable;
  const grown = table.strings.length * 2 + 600;
  for (let i = 0; i < grown; i += 1) {
    table.strings.push(`unused ${i}`);
  }
  story.maybeReseedBinaryTable();
}

export const rootChunks = (root: ProgramRoot): Int32Array[] => [
  ...flowRows(root).flatMap((flow) => sequenceChunks(root, flow)),
  ...root.initialization,
];

const sequenceChunks = (root: ProgramRoot, sequence: SequenceRow): Int32Array[] =>
  sequence.arrays.chunks.flatMap((chunk) => [
    chunk,
    ...Array.from({ length: blockCount(chunk) }, (_, k) => {
      const body = root.body(chunk, k);
      return body ? sequenceChunks(root, body) : [];
    }).flat(),
  ]);
