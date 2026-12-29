import { describe, expect, test } from "vitest";
import type { File } from "../../src/compiler/types/programTypes";
import { testCompiler, testStory } from "../engineUnderTest";
import { reportText } from "../reportText";

type Project = Record<string, string>;

const uriOf = (name: string) => `file://proj/${name}.sd`;

const lines = (...rows: string[]) => `${rows.join("\n")}\n`;

const files = (project: Project): File[] =>
  Object.entries(project).map(([name, text]) => ({
    uri: uriOf(name),
    type: "script",
    name,
    ext: "sd",
    text,
    version: 1,
    languageId: "sparkdown",
  }));

function quiet<T>(fn: () => T): T {
  const { warn, error } = console;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
  }
}

function positionAt(text: string, offset: number) {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
}

function reading(program: any) {
  const diagnostics = Object.entries(program.diagnostics ?? {})
    .flatMap(([uri, list]) =>
      (list as any[]).map((d) => {
        const { start, end } = d.range;
        return `${uri} ${d.severity} ${start.line}:${start.character}-${end.line}:${end.character} ${reportText(d)}`;
      }),
    )
    .sort();
  const story = testStory(program.chunks);
  const raised: string[] = [];
  story.onError = (message: string) => raised.push(message);
  return { diagnostics, output: quiet(() => story.ContinueMaximally()), raised };
}

type Reading = ReturnType<typeof reading>;

const refusals = ({ diagnostics }: Reading) => diagnostics.filter((d) => / starting-value-/.test(d)).length;

const cold = (project: Project): Reading =>
  quiet(() => {
    const compiler = testCompiler();
    compiler.configure({ files: files(project) });
    return reading(compiler.compile({ textDocument: { uri: uriOf("main") } }).program);
  });

interface Edit {
  readonly file: string;
  readonly find: string;
  readonly replace: string;
}

function afterEdits(project: Project, edits: readonly Edit[]) {
  const texts = { ...project };
  const compiler = testCompiler();
  const compile = () =>
    quiet(() => reading(compiler.compile({ textDocument: { uri: uriOf("main") } }).program));
  compiler.configure({ files: files(project) });
  const steps = [{ incremental: compile(), fresh: cold(texts) }];
  edits.forEach(({ file, find, replace }, i) => {
    const text = texts[file]!;
    const at = text.indexOf(find);
    expect(at).toBeGreaterThanOrEqual(0);
    texts[file] = text.replace(find, () => replace);
    compiler.updateDocument({
      textDocument: { uri: uriOf(file), version: i + 2 },
      contentChanges: [
        { range: { start: positionAt(text, at), end: positionAt(text, at + find.length) }, text: replace },
      ],
    });
    steps.push({ incremental: compile(), fresh: cold(texts) });
  });
  return steps;
}

const DOUBLE = lines("function double(x)", "  return x * 2", "end");

const PLAIN = "  Go {f(2)}.";

const main = (above: string, body: string[] = [PLAIN], below = "") =>
  `${above}\nstore f = double\n\n${lines("scene start", ...body, "end")}\n${below}`;

const OTHER = lines("store unrelated = 1");

const added = (file: string, find: string): Edit => ({ file, find, replace: `${DOUBLE}${find}` });

const removed = (file: string): Edit => ({ file, find: DOUBLE, replace: "" });

const renamed = (file: string, from: string, to: string): Edit => ({
  file,
  find: `function ${from}(`,
  replace: `function ${to}(`,
});

describe("a store's line that names a function reads as a cold compile after edits elsewhere", () => {
  test.each<[string, Project, Edit[], number[]]>([
    [
      "the function added above it, then deleted",
      { main: main(OTHER) },
      [added("main", OTHER), removed("main")],
      [1, 0, 1],
    ],
    [
      "the function deleted below it, then added",
      { main: main("", [PLAIN], `${DOUBLE}${OTHER}`) },
      [removed("main"), added("main", OTHER)],
      [0, 1, 0],
    ],
    [
      "the function renamed away and back",
      { main: main(DOUBLE) },
      [renamed("main", "double", "triple"), renamed("main", "triple", "double")],
      [0, 1, 0],
    ],
    [
      "the function added to another script, renamed, renamed back and deleted",
      { main: main(""), library: OTHER },
      [
        added("library", OTHER),
        renamed("library", "double", "triple"),
        renamed("library", "triple", "double"),
        removed("library"),
      ],
      [1, 0, 1, 0, 1],
    ],
    [
      "the function moved from one script to another",
      { main: main(DOUBLE), library: OTHER },
      [added("library", OTHER), removed("main")],
      [0, 0, 0],
    ],
    [
      "the function turned into a store and back",
      { main: main(DOUBLE) },
      [
        { file: "main", find: DOUBLE, replace: "store double = 3\n" },
        { file: "main", find: "store double = 3\n", replace: DOUBLE },
      ],
      [0, 0, 0],
    ],
    [
      "an assignment of the function's name added to a scene above it, then removed",
      { main: `${DOUBLE}\n${lines("scene start", PLAIN, "end")}\nstore f = double\n` },
      [
        { file: "main", find: PLAIN, replace: `  & double = 5\n${PLAIN}` },
        { file: "main", find: "  & double = 5\n", replace: "" },
      ],
      [0, 0, 0],
    ],
    [
      "a store of the same name added above it, then removed",
      { main: main(`${DOUBLE}${OTHER}`) },
      [
        { file: "main", find: OTHER, replace: "store f = 1\n" },
        { file: "main", find: "store f = 1\n", replace: OTHER },
      ],
      [0, 0, 0],
    ],
    [
      "a refused second store whose function is deleted, then added",
      { main: main(`store f = 1\n${DOUBLE}${OTHER}`) },
      [removed("main"), added("main", OTHER)],
      [0, 1, 0],
    ],
  ])("%s", (_name, project, edits, expected) => {
    const steps = afterEdits(project, edits);
    expect(steps.map(({ fresh }) => refusals(fresh))).toEqual(expected);
    for (const { incremental, fresh } of steps) {
      expect(incremental).toEqual(fresh);
    }
  });
});

describe("a store's line that names a store reads as a cold compile after edits elsewhere", () => {
  const SHOWS = lines("scene start", "  Value {b}.", "end");
  const A = "store a = 4\n";
  const B = "store b = a\n";
  const NOTE = lines("define note {", "  page = 1", "}");
  const LINE = lines("override note {", "  declare line = 4", "}");

  test.each<[string, Project, Edit[], number[]]>([
    [
      "the store it names moved below it, then back above",
      { main: `${A}${OTHER}${B}\n${SHOWS}` },
      [
        { file: "main", find: `${A}${OTHER}${B}`, replace: `${OTHER}${B}${A}` },
        { file: "main", find: `${B}${A}`, replace: `${A}${B}` },
      ],
      [0, 1, 0],
    ],
    [
      "the store it names deleted above it and written below, one edit each",
      { main: `${A}${B}${OTHER}\n${SHOWS}` },
      [
        { file: "main", find: A, replace: "" },
        { file: "main", find: OTHER, replace: `${OTHER}${A}` },
        { file: "main", find: `${OTHER}${A}`, replace: OTHER },
        { file: "main", find: B, replace: `${A}${B}` },
      ],
      [0, 1, 1, 1, 0],
    ],
    [
      "the store it names moved to a script read later, then back",
      { main: `${A}${B}\n${SHOWS}`, other: OTHER },
      [
        { file: "main", find: A, replace: "" },
        { file: "other", find: OTHER, replace: `${A}${OTHER}` },
        { file: "other", find: A, replace: "" },
        { file: "main", find: B, replace: `${A}${B}` },
      ],
      [0, 1, 1, 1, 0],
    ],
    [
      "the store it reads in an `or` moved below it, then back above",
      { main: `${A}${OTHER}store b = a or 0\n\n${SHOWS}` },
      [
        { file: "main", find: `${A}${OTHER}store b = a or 0\n`, replace: `${OTHER}store b = a or 0\n${A}` },
        { file: "main", find: `store b = a or 0\n${A}`, replace: `${A}store b = a or 0\n` },
      ],
      [0, 1, 0],
    ],
    [
      "a field it reads made to read a store below, in another script, then not",
      { main: `store b = note.page\n${A}\n${SHOWS}`, other: NOTE },
      [
        { file: "other", find: "page = 1", replace: "page = a" },
        { file: "main", find: A, replace: "" },
        { file: "other", find: NOTE.replace("1", "a"), replace: `${NOTE.replace("1", "a")}${A}` },
        { file: "other", find: "page = a", replace: "page = 1" },
      ],
      [0, 0, 0, 1, 0],
    ],
    [
      "a line written above both, then deleted",
      { main: `${B}${A}\n${SHOWS}` },
      [
        { file: "main", find: B, replace: `${OTHER}${B}` },
        { file: "main", find: OTHER, replace: "" },
      ],
      [1, 1, 1],
    ],
    [
      "a define it names made to read it, then not",
      { main: `store b = note\n${NOTE}\n${lines("scene start", "  Value {b == nil}.", "end")}` },
      [
        { file: "main", find: "page = 1", replace: "page = b" },
        { file: "main", find: "page = b", replace: "page = 1" },
      ],
      [0, 1, 0],
    ],
    [
      "an override that gives the field it names, removed and written again",
      { main: `store b = note.line\n${NOTE}${LINE}\n${SHOWS}` },
      [
        { file: "main", find: LINE, replace: "" },
        { file: "main", find: NOTE, replace: `${NOTE}${LINE}` },
      ],
      [0, 1, 0],
    ],
    [
      "an override of the field it names made to read it, then not",
      { main: `store b = note.line\n${NOTE}${LINE}\n${SHOWS}` },
      [
        { file: "main", find: "line = 4", replace: "line = b" },
        { file: "main", find: "line = b", replace: "line = 4" },
      ],
      [0, 1, 0],
    ],
    [
      "the name it misses written as a scene, then as a store",
      { main: `store b = place\n${OTHER}\n${SHOWS}` },
      [
        { file: "main", find: SHOWS, replace: `${SHOWS}scene place\n  Hi.\nend\n` },
        { file: "main", find: "store b", replace: "store place = 1\nstore b" },
      ],
      [1, 1, 0],
    ],
    [
      "a function written into the field it names, then deleted",
      { main: `store t = { run = 1 }\nstore b = t.run\n${OTHER}\n${SHOWS}` },
      [
        { file: "main", find: OTHER, replace: `${OTHER}function t.run()\n  return 1\nend\n` },
        { file: "main", find: "function t.run()\n  return 1\nend\n", replace: "" },
      ],
      [0, 1, 0],
    ],
  ])("%s", (_name, project, edits, expected) => {
    const steps = afterEdits(project, edits);
    expect(steps.map(({ fresh }) => refusals(fresh))).toEqual(expected);
    for (const { incremental, fresh } of steps) {
      expect(incremental).toEqual(fresh);
    }
  });

  test.each([
    ["a store", "store b = a()"],
    ["a table in a store", "store b = { v = a() }"],
    ["a define the store names", "define note { page = a() }\nstore b = note.page"],
  ])("lines written above and below a call in %s, then deleted", (_name, call) => {
    const intro = lines("scene intro", "  First.", "end");
    const above: Edit = { file: "main", find: "First.", replace: "First.\n  Second." };
    const below: Edit = { file: "main", find: "{b}.", replace: "{b}.\n  Last." };
    const undone = ({ file, find, replace }: Edit): Edit => ({ file, find: replace, replace: find });
    const project = { main: `${intro}\n${call}\nstore a = function() return 3 end\n\n${SHOWS}` };
    const steps = afterEdits(project, [above, below, undone(above), undone(below)]);
    expect(steps.map(({ fresh }) => refusals(fresh))).toEqual([1, 1, 1, 1, 1]);
    for (const { incremental, fresh } of steps) {
      expect(incremental).toEqual(fresh);
    }
  });
});
