import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { SymbolKind } from "../../src/program/ProgramSymbols";
import { testCompiler, testStory, type TestExternals, type TestStory } from "../engineUnderTest";
import type { Edit } from "../incremental/incremental";
import { storyRun } from "./programHarness";
import { addressOf } from "../../src/program/ProgramChunk";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNTIME_FIXTURES = join(HERE, "..", "runtime", "fixtures");
const MAIN_FILE = "main.sd";
const SEED = 7;
const FLOW_CONTINUES = 200;

export interface ScriptProject {
  name: string;
  mainUri: string;
  files: readonly { uri: string; text: string }[];
}

const scriptsUnder = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      scriptsUnder(full, out);
    } else if (name.endsWith(".sd")) {
      out.push(full);
    }
  }
  return out;
};

const slashed = (path: string): string => path.split(sep).join("/");

export const scriptProject = (
  name: string,
  texts: Iterable<readonly [string, string]>,
): ScriptProject => {
  const base = `inmemory://${name}/`;
  return {
    name,
    mainUri: `${base}${MAIN_FILE}`,
    files: [...texts].map(([path, text]) => ({ uri: `${base}${path}`, text })),
  };
};

const projectsUnder = (dir: string, out: ScriptProject[]): ScriptProject[] => {
  const name = slashed(relative(RUNTIME_FIXTURES, dir));
  if (existsSync(join(dir, MAIN_FILE))) {
    out.push(
      scriptProject(
        name,
        scriptsUnder(dir).map((file) => [
          slashed(relative(dir, file)),
          readFileSync(file, "utf8"),
        ]),
      ),
    );
    return out;
  }
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      projectsUnder(full, out);
    } else if (entry.endsWith(".sd")) {
      out.push(
        scriptProject(`${name}/${entry.slice(0, -3)}`, [
          [MAIN_FILE, readFileSync(full, "utf8")],
        ]),
      );
    }
  }
  return out;
};

export const runtimeFixtureProjects = (): ScriptProject[] =>
  projectsUnder(RUNTIME_FIXTURES, []);

export const quietly = <T>(run: () => T): T => {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.log = log;
    console.warn = warn;
    console.error = error;
  }
};

const positionAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

export interface EditingSession {
  readonly compiler: SparkdownCompiler;
  readonly text: string;
  compile(): ProgramRoot | undefined;
  edit(changes: readonly Edit[]): ProgramRoot | undefined;
}

export const editingSession = (project: ScriptProject): EditingSession => {
  const compiler = testCompiler();
  compiler.configure({
    files: project.files.map(({ uri, text }) => ({
      uri,
      type: "script",
      name: uri.split("/").at(-1)!.replace(/\.sd$/, ""),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })) as never,
  });
  let text = project.files.find((file) => file.uri === project.mainUri)!.text;
  let version = 1;
  const compile = () =>
    quietly(
      () => compiler.compile({ textDocument: { uri: project.mainUri } }).program.chunks,
    );
  return {
    compiler,
    get text() {
      return text;
    },
    compile,
    edit(changes) {
      const descending = [...changes].sort((a, b) => b.from - a.from);
      version += 1;
      compiler.updateDocument({
        textDocument: { uri: project.mainUri, version },
        contentChanges: descending.map((change) => ({
          range: { start: positionAt(text, change.from), end: positionAt(text, change.to) },
          text: change.insert,
        })),
      });
      for (const change of descending) {
        text = text.slice(0, change.from) + change.insert + text.slice(change.to);
      }
      return compile();
    },
  };
};

export const firstDifference = (a: Uint8Array, b: Uint8Array): number => {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i += 1) {
    if (a[i] !== b[i]) {
      return i;
    }
  }
  return a.length === b.length ? -1 : shared;
};

export const bodyRowsAwayFromTheirHolder = (root: ProgramRoot): string[] =>
  [...root.sequences()].flatMap((row) => {
    if (row.owner < 0) {
      return [];
    }
    const holder = root.flowAt(addressOf(row.owner, 0));
    if (!holder) {
      return [`row ${row.id} is owned by chunk ${row.owner}, which no top-level sequence holds`];
    }
    return holder.flow !== row.flow || holder.kind !== row.kind || holder.uri !== row.uri
      ? [
          `row ${row.id} names ${root.table.symbols[row.flow]}, its statement stands in ${root.table.symbols[holder.flow]}`,
        ]
      : [];
  });

type StoryRun = ReturnType<typeof storyRun>;

interface PlayedRun extends StoryRun {
  thrown: string | null;
}

export interface FlowRun extends PlayedRun {
  flow: string;
}

export interface Transcript extends PlayedRun {
  globals: [string, string][];
  hostCalls: unknown[][];
  flows: FlowRun[];
}

const TABLE_INSIDE_ITSELF = "a table it is inside";

const hostValue = (value: unknown, inside: readonly unknown[] = []): unknown => {
  if (!(value instanceof Map)) {
    return value;
  }
  if (inside.includes(value)) {
    return TABLE_INSIDE_ITSELF;
  }
  return [...value].map(([key, held]) => [
    key,
    hostValue((held as { valueObject?: unknown } | null)?.valueObject ?? null, [...inside, value]),
  ]);
};

class RecordedHost extends Map<string, (...args: unknown[]) => unknown> {
  readonly calls: unknown[][] = [];

  override get(name: string): (...args: unknown[]) => unknown {
    return (...args) => {
      this.calls.push([name, ...args.map((arg) => hostValue(arg))]);
      return null;
    };
  }
}

const unplayed = (error: unknown): PlayedRun => ({
  beats: [],
  errors: [],
  continues: 0,
  menus: [],
  thrown: String((error as Error)?.message ?? error),
});

const played = (run: () => StoryRun): PlayedRun => {
  try {
    return { ...quietly(run), thrown: null };
  } catch (error) {
    return unplayed(error);
  }
};

const enterableFlows = (root: ProgramRoot): string[] =>
  [...root.parts.flows.keys()]
    .filter((symbol) => root.parts.definitions.kind[symbol] !== SymbolKind.Function)
    .map((symbol) => root.table.symbols[symbol]!)
    .filter((name) => name.codePointAt(0) !== 0);

export const transcriptOf = (root: ProgramRoot): Transcript => {
  const host = new RecordedHost();
  let story: TestStory;
  try {
    story = quietly(() => testStory(root, host as TestExternals));
  } catch (error) {
    return { ...unplayed(error), globals: [], hostCalls: [], flows: [] };
  }
  story.resetSeed = SEED;
  const start = played(() => {
    story.ResetState();
    return storyRun(story);
  });
  const globals = [...story.variablesState.globalEntries].map(
    ([name, value]): [string, string] => [name, String(value)],
  );
  const flows = enterableFlows(root).map((flow) => ({
    flow,
    ...played(() => {
      story.ResetState();
      return storyRun(story, [], { from: flow, maxContinues: FLOW_CONTINUES });
    }),
  }));
  return { ...start, globals, hostCalls: host.calls, flows };
};
export const shows = (transcript: Transcript): boolean =>
  transcript.hostCalls.length > 0 ||
  [transcript, ...transcript.flows].some((run) => run.beats.length + run.menus.length > 0);
