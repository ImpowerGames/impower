import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { testCompiler, testStory } from "../engineUnderTest";
import type { Edit } from "../incremental/incremental";
import { storyRun } from "./programHarness";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNTIME_FIXTURES = join(HERE, "..", "runtime", "fixtures");
const MAIN_FILE = "main.sd";
const SEED = 7;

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

export interface Transcript extends ReturnType<typeof storyRun> {
  thrown: string | null;
}

export const transcriptOf = (root: ProgramRoot): Transcript => {
  try {
    const story = quietly(() => testStory(root));
    story.resetSeed = SEED;
    return {
      ...quietly(() => {
        story.ResetState();
        return storyRun(story);
      }),
      thrown: null,
    };
  } catch (error) {
    return {
      beats: [],
      errors: [],
      continues: 0,
      menus: [],
      thrown: String((error as Error)?.message ?? error),
    };
  }
};
