import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/program/ProgramStory";
import type { CorpusStory } from "../corpus/CorpusStory";
import { loweredOutsideRebuilt } from "./memoLowering";
import { blockCount, chunkId } from "../../src/program/ProgramChunk";
import {
  describeRoot,
  programCompiler,
  recordedScript,
  rootChunks,
  scriptFiles,
  storyBeats,
  storyRun,
  type RecordingContext,
} from "./programHarness";

const MAIN = "file://proj/main.sd";
const FIRST = "file://proj/includes/first.sd";
const SECOND = "file://proj/includes/second.sd";
const INNER = "file://proj/includes/inner.sd";

const OUTSIDE_SCENE =
  "statement must be inside a scene or branch; the top level holds declarations only";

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

const lines = (...text: string[]) => [...text, ""].join("\n");

const includedFlowName = (uri: string) => `$include:${uri.replace(/\./g, "%2E")}`;

const projectFiles = (texts: Record<string, string>, luau: Record<string, string>) => [
  ...scriptFiles(texts),
  ...Object.entries(luau).map(([uri, text]) => ({
    uri,
    type: "script",
    name: uri.split("/").at(-1)!.split(".")[0]!,
    ext: "luau",
    text,
    version: 1,
    languageId: "luau",
  })),
];

const compileProgram = (texts: Record<string, string>, luau: Record<string, string> = {}) =>
  quiet(() =>
    programCompiler(texts, {
      files: projectFiles(texts, luau) as never,
    }).compile(MAIN),
  ).program;

const rootOf = (texts: Record<string, string>, luau: Record<string, string> = {}): ProgramRoot => {
  const program = compileProgram(texts, luau);
  expect(program.chunks).toBeDefined();
  return program.chunks!;
};

const inMemory = (files: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([uri, text]) => [uri.replace("file://proj/", "inmemory:///"), text]));

const shows = (
  context: RecordingContext,
  texts: Record<string, string>,
  picks: number[] = [],
  luau: Record<string, string> = {},
) => {
  rootOf(texts, luau);
  const actual = quiet(() => storyRun(recordedScript(inMemory({ ...texts, ...luau }), context), picks));
  return {
    beats: actual.beats.map((beat) => beat.text),
    menus: actual.menus.map((menu) => menu.choices.map((choice) => choice.text)),
    errors: actual.errors,
  };
};

const reported = (program: SparkProgram): [string, number, string][] =>
  Object.entries(program.diagnostics ?? {})
    .flatMap(([uri, diagnostics]) =>
      diagnostics
        .filter((d) => d.severity === 1)
        .map((d): [string, number, string] => [
          uri,
          d.range.start.line,
          typeof d.message === "string" ? d.message : d.message.value,
        ]),
    )
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x - y));

describe("a script other than main", () => {
  it("is part of the program with no include line: its store and its scene are main's to use, and its top-level content is reported and dropped", (context) => {
    const texts = {
      [MAIN]: lines("scene start", "  This is the main file", "  -> knot", "end"),
      [FIRST]: lines("This is include 1."),
      [INNER]: lines(
        "store t2 = 5",
        "",
        "The value in the inner file is { t2 }.",
        "",
        "scene knot",
        "  From the knot, { t2 }.",
        "  fin",
        "end",
      ),
    };
    const program = compileProgram(texts);
    expect(reported(program)).toEqual([
      [FIRST, 0, OUTSIDE_SCENE],
      [INNER, 2, OUTSIDE_SCENE],
    ]);
    const root = program.chunks!;
    expect(root.flowNamed(includedFlowName(FIRST))).toBeUndefined();
    expect(root.flowNamed(includedFlowName(INNER))).toBeUndefined();
    const shown = shows(context, texts);
    expect(shown.errors).toEqual([]);
    expect(shown.beats).toEqual(["This is the main file\n", "From the knot, 5.\n"]);
  });

  it("runs a top-level `run` statement's Luau file with the declarations, before the story's first line", (context) => {
    expect(
      shows(
        context,
        { [MAIN]: lines("store counter = 0", "run start", "", "scene start", "  Main {counter}.", "end") },
        [],
        { "file://proj/start.luau": "counter = 7\n" },
      ).beats,
    ).toEqual(["Main 7.\n"]);
  });

  it("has no `$include:` flow of its own, and a top-level `run` statement is a declaration chunk of main, on the run line", (context) => {
    const texts = {
      [MAIN]: lines("store counter = 0", "run start", "", "scene start", "  Main {counter}.", "  -> S", "end"),
      [FIRST]: lines(
        "store step = 1",
        "const big = 10",
        "type Point = { x: number, y: number }",
        "",
        "define hero as character with",
        '  name = "Hero"',
        "end",
        "",
        "function bump()",
        "  counter += step",
        "  return counter",
        "end",
      ),
      [SECOND]: lines("scene S", "  In S {bump()}.", "  -> .more", "  branch more", "    More.", "  end", "end"),
    };
    const luau = { "file://proj/start.luau": "counter = 7\n" };
    const program = compileProgram(texts, luau);
    expect(reported(program)).toEqual([]);
    const root = program.chunks!;
    const included = root
      .flowSequences()
      .map((row) => [root.table.symbols[row.flow]!, row.uri] as const)
      .filter(([name]) => name.startsWith("$include:"));
    for (const uri of [MAIN, FIRST, SECOND]) {
      expect(root.flowNamed(includedFlowName(uri))).toBeUndefined();
    }
    expect(included).toEqual([]);
    expect(
      root.initialization
        .map((chunk) => root.locationOf(chunkId(chunk) * 2 ** 21))
        .filter((at) => at?.uri === MAIN)
        .map((at) => at!.startLine),
    ).toContain(1);
    const top = root.flowNamed("start")!;
    expect(
      top.arrays.chunks.map((chunk) => root.locationOf(chunkId(chunk) * 2 ** 21)),
    ).toMatchObject([
      { uri: MAIN, startLine: 4 },
      { uri: MAIN, startLine: 5 },
      { uri: MAIN, startLine: 6 },
    ]);
    expect(shows(context, texts, [], luau).beats).toEqual(["Main 7.\n", "In S 8.\n", "More.\n"]);
  });

  it("has no `$include:` flow for its member functions' writes, which run before the story's first line", (context) => {
    const texts = {
      [MAIN]: lines("scene start", "  Main {api.twice(3)}.", "end"),
      [FIRST]: lines("store api = {}", "", "function api.twice(n)", "  return n * 2", "end"),
    };
    const root = rootOf(texts);
    const included = root
      .flowSequences()
      .map((row) => [root.table.symbols[row.flow]!, row.uri] as const)
      .filter(([name]) => name.startsWith("$include:"));
    expect(included).toEqual([]);
    expect(shows(context, texts).beats).toEqual(["Main 6.\n"]);
  });

  it("emits no `$include:` flow for any script of a project, and declares main's globals, then each script's in path order, then the scripts' writes", (context) => {
    const texts = {
      [MAIN]: lines(
        "store total = 2",
        "run start",
        "",
        "scene start",
        "  Main {api.twice(total)} {api.add(1)}.",
        "  -> S",
        "end",
      ),
      [FIRST]: lines("store api = {}", "", "function api.twice(n)", "  return n * 2", "end"),
      [SECOND]: lines(
        "store base = 10",
        "",
        "function api.add(n)",
        "  return n + base",
        "end",
        "",
        "scene S",
        "  In S {api.twice(base)}.",
        "end",
      ),
    };
    const luau = { "file://proj/start.luau": "total = total + 1\n" };
    const program = compileProgram(texts, luau);
    expect(reported(program)).toEqual([]);
    const root = program.chunks!;
    expect(
      root
        .flowSequences()
        .map((row) => root.table.symbols[row.flow]!)
        .filter((name) => name.startsWith("$include:")),
    ).toEqual([]);
    for (const uri of [MAIN, FIRST, SECOND]) {
      expect(root.flowNamed(includedFlowName(uri))).toBeUndefined();
    }
    const scripts = new Set([MAIN, FIRST, SECOND]);
    expect(
      root.initialization
        .map((chunk) => root.locationOf(chunkId(chunk) * 2 ** 21))
        .filter((at) => at && scripts.has(at.uri))
        .map((at) => [at!.uri, at!.startLine]),
    ).toEqual([
      [MAIN, 0],
      [FIRST, 0],
      [SECOND, 0],
      [MAIN, 1],
      [FIRST, 2],
      [SECOND, 2],
    ]);
    const top = root.flowNamed("start")!;
    expect(
      top.arrays.chunks.map((chunk) => root.locationOf(chunkId(chunk) * 2 ** 21)),
    ).toMatchObject([
      { uri: MAIN, startLine: 4 },
      { uri: MAIN, startLine: 5 },
      { uri: MAIN, startLine: 6 },
    ]);
    expect(shows(context, texts, [], luau)).toEqual({
      beats: ["Main 6 11.\n", "In S 20.\n"],
      menus: [],
      errors: [],
    });
  });

  it("holds its scenes as flows of their own in its script, at their lines, and adds nothing to `start`", () => {
    const texts = {
      [MAIN]: lines("scene start", "  Main.", "  -> S", "end"),
      [FIRST]: lines("", "scene S", "  First one.", "  First two.", "  -> T", "end"),
      [SECOND]: lines("scene T", "  Second one.", "end"),
    };
    const root = rootOf(texts);
    const flows = (uri: string) =>
      root.flows(uri).map((row) => [root.table.symbols[row.flow], row.uri, root.firstLineOf(row)]);
    expect(flows(FIRST)).toEqual([["S", FIRST, 2]]);
    expect(flows(SECOND)).toEqual([["T", SECOND, 1]]);
    expect(root.flowNamed(includedFlowName(FIRST))).toBeUndefined();
    expect(root.flowNamed(includedFlowName(SECOND))).toBeUndefined();
    const two = root.addressAt(FIRST, 3)!;
    expect(root.locationOf(two)).toMatchObject({ uri: FIRST, startLine: 3 });
    expect(root.sceneAt(two)).toBe("S");
    const top = root.flowNamed("start")!;
    expect(
      top.arrays.chunks.map((chunk) => root.locationOf(chunkId(chunk) * 2 ** 21)),
    ).toMatchObject([
      { uri: MAIN, startLine: 1 },
      { uri: MAIN, startLine: 2 },
      { uri: MAIN, startLine: 3 },
    ]);
    const story = new ProgramStory(root);
    story.ChooseAddress(two);
    expect(storyBeats(story).beats.map((beat) => beat.text)).toEqual([
      "First two.\n",
      "Second one.\n",
    ]);
  });
});

describe("the consumers of a script other than main", () => {
  const texts = {
    [MAIN]: lines("scene start", "  [[show backdrop room]] Main.", "  -> F", "end"),
    [FIRST]: lines(
      "scene F",
      "  local x = 1",
      "  [[show portrait bunny]] Included {x}.",
      "  Still included.",
      "end",
    ),
  };
  const image = (name: string, ext: string) => ({
    uri: `file://proj/${name}.${ext}`,
    type: "image",
    name,
    ext,
    src: `/file:/proj/${name}.${ext}?v=1`,
  });

  it("records a scene's beats and assets under that scene, and main's under `start`", () => {
    const program = quiet(() =>
      programCompiler(texts, {
        files: [...scriptFiles(texts), image("room", "png"), image("bunny", "svg")] as never,
      }).compile(MAIN),
    ).program;
    expect(program.chunks).toBeDefined();
    const root = program.chunks!;
    const assets = program.sceneAssets!;
    expect(assets["start"]!.image).toEqual(["room"]);
    expect(assets["F"]!.image).toEqual(["bunny"]);
    const listed = (flow: string) => assets[flow]!.beats.filter((beat) => beat.image);
    const beatsOf = (flow: string) =>
      listed(flow).map((beat) => ({
        at: root.locationOf(beat.address as number),
        image: beat.image,
      }));
    expect(beatsOf("start")).toMatchObject([{ at: { uri: MAIN, startLine: 1 }, image: ["room"] }]);
    expect(beatsOf("F")).toMatchObject([{ at: { uri: FIRST, startLine: 2 }, image: ["bunny"] }]);
    const address = root.addressAt(FIRST, 2)!;
    expect(root.sceneAt(address)).toBe("F");
    expect(listed("F").findIndex((beat) => beat.address === address)).toBe(0);
  });
});

function posAt(text: string, offset: number) {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
}

function session(initial: Record<string, string>, luau: Record<string, string> = {}) {
  const texts = { ...initial };
  const c = programCompiler(texts, {
    seedBuiltinsIntoStory: true,
    files: projectFiles(texts, luau) as never,
  });
  let version = 1;
  let program = quiet(() => c.compile(MAIN).program);
  let root = program.chunks!;
  return {
    get root() {
      return root;
    },
    get program() {
      return program;
    },
    get texts() {
      return { ...texts };
    },
    get store() {
      return c.compiler.chunkStore!;
    },
    compiler: c.compiler,
    edit(uri: string, find: string, replace: string): ProgramRoot {
      const text = texts[uri]!;
      const offset = text.indexOf(find);
      expect(offset, `"${find}" is in ${uri}`).toBeGreaterThanOrEqual(0);
      version += 1;
      c.compiler.updateDocument({
        textDocument: { uri, version },
        contentChanges: [
          {
            range: { start: posAt(text, offset), end: posAt(text, offset + find.length) },
            text: replace,
          },
        ],
      });
      texts[uri] = text.slice(0, offset) + replace + text.slice(offset + find.length);
      return this.recompile();
    },
    recompile(): ProgramRoot {
      const { warn, error, log } = console;
      const said: string[] = [];
      console.warn = console.error = console.log = (...args: unknown[]) => {
        said.push(args.map(String).join(" "));
      };
      try {
        program = c.compile(MAIN).program;
      } finally {
        console.warn = warn;
        console.error = error;
        console.log = log;
      }
      expect(program.chunks, said.join("\n").slice(0, 3000)).toBeDefined();
      root = program.chunks!;
      return root;
    },
  };
}

const chunkChanges = (before: ProgramRoot, after: ProgramRoot) => {
  const was = new Set(rootChunks(before));
  const is = new Set(rootChunks(after));
  return {
    added: rootChunks(after).filter((chunk) => !was.has(chunk)),
    dropped: rootChunks(before).filter((chunk) => !is.has(chunk)),
  };
};

const matchesCold = (root: ProgramRoot, texts: Record<string, string>) => {
  const program = quiet(() =>
    programCompiler(texts, { seedBuiltinsIntoStory: true }).compile(MAIN),
  ).program;
  expect(program.chunks).toBeDefined();
  const cold = program.chunks!;
  expect(describeRoot(root)).toEqual(describeRoot(cold));
  expect(storyRun(new ProgramStory(root), [0]).beats).toEqual(
    storyRun(new ProgramStory(cold), [0]).beats,
  );
};

const PROJECT = {
  [MAIN]: lines(
    "scene start",
    "  -> F ->",
    "  Main one.",
    "  Main two.",
    "end",
    "",
    "scene S",
    "  In S.",
    "end",
  ),
  [FIRST]: lines(
    "scene F",
    "  First one.",
    "  First two.",
    "  First three.",
    "  choose",
    "    * Pick",
    "      Picked.",
    "  then",
    "    After pick.",
    "  end",
    "  First four.",
    "  ->->",
    "end",
  ),
  [SECOND]: lines("scene T", "  In T.", "end"),
};

describe("an edit inside a script other than main", () => {
  it("re-emits exactly one chunk and keeps every other, for a beat and for a statement inside a `then` clause", () => {
    const s = session(PROJECT);
    for (const [find, replace] of [
      ["First two.", "First two, edited."],
      ["After pick.", "After pick, edited."],
      ["First four.", "First four, edited."],
    ] as const) {
      const before = s.root;
      const after = s.edit(FIRST, find, replace);
      expect(s.store.emittedLastBuild).toBe(1);
      const { added, dropped } = chunkChanges(before, after);
      expect(added).toHaveLength(1);
      expect(dropped).toHaveLength(1);
      expect(rootChunks(after)).toHaveLength(rootChunks(before).length);
      matchesCold(after, s.texts);
    }
  });

  it("serves the unedited statements of a long `then` clause from their memos, and re-emits only the edited one", () => {
    const scene = [
      "scene F",
      "  Pick.",
      "  choose",
      "    * Go",
      "      Went.",
      "  then",
      ...Array.from({ length: 300 }, (_, i) => `    Clause line ${i}.`),
      "  end",
      "end",
    ];
    const s = session({
      [MAIN]: lines("scene start", "  -> F", "end"),
      [FIRST]: lines(...scene),
    });
    const alone = session({ [MAIN]: lines(...scene, "", "scene start", "  -> F", "end") });
    s.edit(FIRST, "Clause line 50.", "Clause line 50, warm.");
    alone.edit(MAIN, "Clause line 50.", "Clause line 50, warm.");
    const before = s.root;
    const after = s.edit(FIRST, "Clause line 150.", "Clause line 150, edited.");
    alone.edit(MAIN, "Clause line 150.", "Clause line 150, edited.");
    const included = s.compiler.memoStats(FIRST)!;
    const single = alone.compiler.memoStats(MAIN)!;
    const editedAt = (text: string) => text.indexOf("Clause line 150, edited.");
    for (const [stats, text] of [
      [included, s.texts[FIRST]!],
      [single, alone.texts[MAIN]!],
    ] as const) {
      expect(stats.served).toBeGreaterThan(100);
      expect(stats.rebuilt).toBeDefined();
      const { from, to } = stats.rebuilt!;
      expect(from).toBeLessThanOrEqual(editedAt(text));
      expect(to).toBeGreaterThan(editedAt(text));
      expect(stats.loweredAt).toHaveLength(stats.lowered);
      expect(loweredOutsideRebuilt(stats, text)).toEqual([]);
    }
    expect(included.served + included.lowered).toBe(single.served + single.lowered);
    expect(s.store.emittedLastBuild).toBe(1);
    expect(chunkChanges(before, after).added).toHaveLength(1);
    matchesCold(after, s.texts);
  });

  it("emits only the inserted statement when a line is inserted, and moves the lines below it", () => {
    const s = session(PROJECT);
    const before = s.root;
    const after = s.edit(FIRST, "  First three.", "  First two and a half.\n  First three.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(chunkChanges(before, after)).toMatchObject({ added: [expect.anything()], dropped: [] });
    expect(after.locationOf(after.addressAt(FIRST, 4)!)).toMatchObject({
      uri: FIRST,
      startLine: 4,
    });
    matchesCold(after, s.texts);
  });

  it("re-emits one chunk for an edit inside a member function's body, and runs the edited function from main's first line", () => {
    const s = session({
      [MAIN]: lines("scene start", "  Main {api.twice(3)} {api.half(8)}.", "end"),
      [FIRST]: lines(
        "store api = {}",
        "",
        "function api.twice(n)",
        "  return n * 2",
        "end",
        "",
        "function api.half(n)",
        "  return n / 2",
        "end",
      ),
    });
    const run = () =>
      quiet(() => storyRun(new ProgramStory(s.root))).beats.map((beat) => beat.text);
    expect(run()).toEqual(["Main 6 4.\n"]);
    const declared = (root: ProgramRoot): Int32Array[] => {
      const of = (chunks: readonly Int32Array[]): Int32Array[] =>
        chunks.flatMap((chunk) => [
          chunk,
          ...Array.from({ length: blockCount(chunk) }, (_, k) =>
            of(root.body(chunk, k)?.arrays.chunks ?? []),
          ).flat(),
        ]);
      return of(root.declarations(FIRST)!.arrays.chunks);
    };
    const before = s.root;
    const was = declared(before);
    const after = s.edit(FIRST, "n * 2", "n * 3");
    expect(s.store.emittedLastBuild).toBe(1);
    const is = declared(after);
    expect(is.filter((chunk) => !was.includes(chunk))).toHaveLength(1);
    expect(was.filter((chunk) => !is.includes(chunk))).toHaveLength(1);
    expect(is).toHaveLength(was.length);
    matchesCold(after, s.texts);
    expect(run()).toEqual(["Main 9 4.\n"]);
  });

  it("keeps both chunks of a line that declares a table and writes its member function when another line is edited", () => {
    const s = session({
      [MAIN]: lines("scene start", "  Main {api.f()}.", "end"),
      [FIRST]: lines("& store api = {}; function api.f() return 7 end"),
    });
    const before = s.root;
    const after = s.edit(MAIN, "Main", "Main, edited,");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(after.declarations(FIRST)!.arrays.chunks).toEqual(
      before.declarations(FIRST)!.arrays.chunks,
    );
    matchesCold(after, s.texts);
    expect(quiet(() => storyRun(new ProgramStory(after))).beats.map((beat) => beat.text)).toEqual([
      "Main, edited, 7.\n",
    ]);
  });

  it("matches a cold compile when a script other than main gains top-level content, which it reports and drops, and loses it again", () => {
    const s = session(PROJECT);
    s.edit(SECOND, "scene T", "Second top.\n\nscene T");
    matchesCold(s.root, s.texts);
    expect(reported(s.program)).toEqual([[SECOND, 0, OUTSIDE_SCENE]]);
    expect(s.root.flowNamed(includedFlowName(SECOND))).toBeUndefined();
    expect(storyRun(new ProgramStory(s.root), [0]).beats.map((beat) => beat.text)).toEqual([
      "First one.\n",
      "First two.\n",
      "First three.\n",
      "Pick\n",
      "Picked.\n",
      "After pick.\n",
      "First four.\n",
      "Main one.\n",
      "Main two.\n",
    ]);
    s.edit(SECOND, "Second top.\n\n", "");
    matchesCold(s.root, s.texts);
    expect(reported(s.program)).toEqual([]);
    expect(s.root.flowNamed(includedFlowName(SECOND))).toBeUndefined();
  });
});

describe("an edit to main's `run` lines", () => {
  const runsAsCold = (
    root: ProgramRoot,
    texts: Record<string, string>,
    luau: Record<string, string>,
    picks: number[] = [],
  ) => {
    const cold = quiet(() =>
      programCompiler(texts, {
        seedBuiltinsIntoStory: true,
        files: projectFiles(texts, luau) as never,
      }).compile(MAIN),
    ).program.chunks!;
    expect(describeRoot(root)).toEqual(describeRoot(cold));
    const shown = storyRun(new ProgramStory(root), picks).beats.map((beat) => beat.text);
    expect(shown).toEqual(storyRun(new ProgramStory(cold), picks).beats.map((beat) => beat.text));
    return shown;
  };

  const letters = Object.fromEntries(
    ["a", "b", "c", "d"].map((name) => [
      `file://proj/lib/${name}.luau`,
      `log = log .. "${name.toUpperCase()}"\n`,
    ]),
  );

  it("runs the files in their new order after main swaps two run lines in the middle", () => {
    const s = session(
      {
        [MAIN]: lines('store log = ""', "run a", "run b", "run c", "run d", "", "scene start", "  Main {log}.", "end"),
      },
      letters,
    );
    expect(storyRun(new ProgramStory(s.root)).beats.map((beat) => beat.text)).toEqual([
      "Main ABCD.\n",
    ]);
    s.edit(MAIN, "run b\nrun c", "run c\nrun b");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["Main ACBD.\n"]);
  });

  it("runs as a cold compile does when main gains a run line and loses it again", () => {
    const s = session(
      {
        [MAIN]: lines('store log = ""', "run a", "run b", "", "scene start", "  Main {log}.", "  -> T", "end"),
        [SECOND]: lines("scene T", "  In T.", "end"),
      },
      letters,
    );
    s.edit(MAIN, "run b", "run b\nrun c");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["Main ABC.\n", "In T.\n"]);
    s.edit(MAIN, "\nrun c", "");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["Main AB.\n", "In T.\n"]);
  });

  it("runs as a cold compile does after an edit to a scene that holds a run line, and after the run line moves", () => {
    const s = session(
      {
        [MAIN]: lines(
          'store log = ""',
          "",
          "scene start",
          "  -> T",
          "end",
          "",
          "scene T",
          "  In T {log}.",
          "  run a",
          "  Then {log}.",
          "  run b",
          "  Last {log}.",
          "end",
        ),
      },
      letters,
    );
    expect(storyRun(new ProgramStory(s.root)).beats.map((beat) => beat.text)).toEqual([
      "In T .\n",
      "Then A.\n",
      "Last AB.\n",
    ]);
    s.edit(MAIN, "  Then {log}.", "  Then, now, {log}.");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["In T .\n", "Then, now, A.\n", "Last AB.\n"]);
    s.edit(MAIN, "  run a\n", "");
    s.edit(MAIN, "  Last {log}.", "  run a\n  Last {log}.");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["In T .\n", "Then, now, .\n", "Last BA.\n"]);
  });

  it("runs as a cold compile does after edits around run lines in an if body and a choice body", () => {
    const s = session(
      {
        [MAIN]: lines(
          'store log = ""',
          "",
          "scene start",
          "  if true then",
          "    run a",
          "  end",
          "  After if {log}.",
          "  choose",
          "    + Pick",
          "      run b",
          "      In choice {log}.",
          "  end",
          "end",
        ),
      },
      letters,
    );
    expect(
      storyRun(new ProgramStory(s.root), [0]).beats.map((beat) => beat.text),
    ).toEqual(["After if A.\n", "Pick\n", "In choice AB.\n"]);
    s.edit(MAIN, "  After if {log}.", "  After the if, {log}.");
    expect(runsAsCold(s.root, s.texts, letters, [0])).toEqual(["After the if, A.\n", "Pick\n", "In choice AB.\n"]);
    s.edit(MAIN, "    run a\n", "    run c\n    run a\n");
    expect(runsAsCold(s.root, s.texts, letters, [0])).toEqual(["After the if, CA.\n", "Pick\n", "In choice CAB.\n"]);
    s.edit(MAIN, "      run b\n", "");
    expect(runsAsCold(s.root, s.texts, letters, [0])).toEqual(["After the if, CA.\n", "Pick\n", "In choice CA.\n"]);
  });

  it("runs as a cold compile does once the file a block-body run line names is added, and again once it is removed", () => {
    const A = "file://proj/lib/a.luau";
    const added = { [A]: letters[A]! };
    const s = session(
      {
        [MAIN]: lines('store log = ""', "", "scene start", "  if true then", "    run a", "  end", "  After {log}.", "end"),
      },
      {},
    );
    s.compiler.addFile({ file: projectFiles({}, added)[0] } as never);
    s.recompile();
    expect(runsAsCold(s.root, s.texts, added)).toEqual(["After A.\n"]);
    s.compiler.removeFile({ file: { uri: A } } as never);
    s.recompile();
    expect(runsAsCold(s.root, s.texts, {})).toEqual(["After .\n"]);
  });

  it("runs as a cold compile does after an edit beside an inner block that holds a run line", () => {
    const s = session(
      {
        [MAIN]: lines(
          'store log = ""',
          "",
          "scene start",
          "  if true then",
          "    Before {log}.",
          "    if true then",
          "      run a",
          "    end",
          "  end",
          "  After {log}.",
          "end",
        ),
      },
      letters,
    );
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["Before .\n", "After A.\n"]);
    s.edit(MAIN, "    Before {log}.", "    Before, edited, {log}.");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["Before, edited, .\n", "After A.\n"]);
    s.edit(MAIN, "    Before, edited, {log}.", "    Before {log}.");
    expect(runsAsCold(s.root, s.texts, letters)).toEqual(["Before .\n", "After A.\n"]);
  });
});

const recordedProject = (context: RecordingContext, texts: Record<string, string>): CorpusStory =>
  quiet(() => recordedScript(inMemory(texts), context));

const loadStored = (story: CorpusStory, save: string) => {
  const record = quiet(() => story.perform({ op: "loadSave", save: story.store("stored-1", save) }));
  if (!record.ok) {
    throw new Error(`The save could not be loaded: ${record.failure.message}`);
  }
  return record;
};

const playToMenu = (story: CorpusStory) => {
  quiet(() => {
    while (story.canContinue) story.Continue();
  });
  return story.currentChoices.map((choice) => choice.text);
};

describe("a save taken inside a scene of a script other than main", () => {
  it("loads after an edit above it at a menu the scene raised, and takes a choice there", (context) => {
    const s = session(PROJECT);
    const story = recordedProject(context, s.texts);
    expect(playToMenu(story)).toEqual(["Pick"]);
    const save = story.state.toJson();
    s.edit(FIRST, "  First three.", "  First two and a half.\n  First three.");
    const loaded = recordedProject(context, s.texts);
    expect(loadStored(loaded, save).report.exact).toBe(true);
    expect(storyRun(loaded, [0]).beats.map((beat) => beat.text)).toEqual([
      "Pick\n",
      "Picked.\n",
      "After pick.\n",
      "First four.\n",
      "Main one.\n",
      "Main two.\n",
    ]);
  });

  it("loads after an edit above it inside a tunnel the scene called, and returns into the scene", (context) => {
    const texts = {
      [MAIN]: lines("scene start", "  -> F ->", "  Main.", "end"),
      [FIRST]: lines(
        "scene F",
        "  Before.",
        "  -> side ->",
        "  Back in the scene.",
        "  ->->",
        "end",
        "",
        "scene side",
        "  Side one.",
        "  Side two.",
        "  ->->",
        "end",
      ),
    };
    const s = session(texts);
    const story = recordedProject(context, s.texts);
    const shown: string[] = [];
    while (story.canContinue && shown.length < 2) {
      shown.push(story.Continue()!.trim());
    }
    expect(shown).toEqual(["Before.", "Side one."]);
    const save = story.state.toJson();
    s.edit(FIRST, "  Before.", "  Before.\n  Also before.");
    const loaded = recordedProject(context, s.texts);
    expect(loadStored(loaded, save).report.exact).toBe(true);
    expect(storyRun(loaded).beats.map((beat) => beat.text)).toEqual([
      "Side two.\n",
      "Back in the scene.\n",
      "Main.\n",
    ]);
  });

  it("loads after a line was inserted above its statement, at the same statement", (context) => {
    const s = session(PROJECT);
    const story = recordedProject(context, s.texts);
    const shown: string[] = [];
    while (story.canContinue && shown.length < 2) {
      shown.push(story.Continue()!.trim());
    }
    expect(shown).toEqual(["First one.", "First two."]);
    expect(story.perform({ op: "standing" })).toMatchObject({ at: "includes/first.sd:4:1", previous: "includes/first.sd:3:1" });
    const save = story.state.toJson();

    s.edit(FIRST, "  First two.", "  First one and a half.\n  First two.");
    const loaded = recordedProject(context, s.texts);
    const { report } = loadStored(loaded, save);
    expect(report.exact).toBe(true);
    expect(report.beat).toBe(report.beats - 1);
    expect(loaded.perform({ op: "standing" })).toMatchObject({ at: "includes/first.sd:5:1" });
    expect(storyRun(loaded, [0]).beats.map((beat) => beat.text)).toEqual([
      "First three.\n",
      "Pick\n",
      "Picked.\n",
      "After pick.\n",
      "First four.\n",
      "Main one.\n",
      "Main two.\n",
    ]);
  });
});

describe("a save of a member function written on a line that declares its table", () => {
  const A = "file://proj/scripts/a.sd";
  const menu = lines("scene start", "  Before.", "  choose", "    * Go", "      Result {api.f()}.", "  end", "end");
  const shared = lines("& store api = {}; function api.f() return 7 end");
  const edits = {
    "a global function added above the line, and a closure added to its table": lines(
      "store added = function() return 101 end",
      "& store api = { decoy = function() return 2 end }; function api.f() return 7 end",
    ),
    "a global added above the line, and a closure added to its table": lines(
      "store added = 10",
      "& store api = { decoy = function() return 2 end }; function api.f() return 7 end",
    ),
  };
  const programOf = (script: string, uri = A) =>
    quiet(() =>
      programCompiler({ [MAIN]: menu, [uri]: script }, { seedBuiltinsIntoStory: true }).compile(MAIN),
    ).program;
  const saveAtMenu = (story: ProgramStory) => {
    story.keepBeatSnapshots = true;
    quiet(() => {
      while (story.canContinue) story.Continue();
    });
    expect(story.currentChoices.map((choice) => choice.text)).toEqual(["Go"]);
    return story.toSave();
  };
  const loadsTheWrite = (save: string, script: string, uri = A) => {
    const program = programOf(script, uri);
    expect(reported(program)).toEqual([]);
    const loaded = new ProgramStory(program.chunks!);
    loaded.keepBeatSnapshots = true;
    const errors: string[] = [];
    loaded.onError = (message: string) => {
      errors.push(message);
    };
    loaded.loadSave(save);
    const report = loaded.loadedSaveReport!;
    const run = storyRun(loaded, [0]);
    expect({ exact: report.exact, warnings: report.warnings, beats: run.beats.map((beat) => beat.text) }).toEqual({
      exact: true,
      warnings: [],
      beats: ["Go\n", "Result 7.\n"],
    });
    expect(run.errors).toEqual([]);
    expect(errors).toEqual([]);
  };
  const recordedSaveAtMenu = (context: RecordingContext, script: string) => {
    const story = recordedProject(context, { [MAIN]: menu, [A]: script });
    expect(playToMenu(story)).toEqual(["Go"]);
    return story.state.toJson();
  };
  const recordedLoadsTheWrite = (context: RecordingContext, save: string, script: string, uri = A) => {
    expect(reported(programOf(script, uri))).toEqual([]);
    const loaded = recordedProject(context, { [MAIN]: menu, [uri]: script });
    const { report, diagnostics } = loadStored(loaded, save);
    const run = storyRun(loaded, [0]);
    expect({ exact: report.exact, warnings: report.warnings, beats: run.beats.map((beat) => beat.text) }).toEqual({
      exact: true,
      warnings: [],
      beats: ["Go\n", "Result 7.\n"],
    });
    expect(run.errors).toEqual([]);
    expect(diagnostics).toEqual([]);
  };

  it.for(Object.entries(edits))(
    "keeps the write's function when a save taken on this program loads after %s",
    ([, edited], context) => {
      recordedLoadsTheWrite(context, recordedSaveAtMenu(context, shared), edited);
    },
  );

  it.each(Object.entries(edits))(
    "keeps the write's function when a save taken before I-1438, loaded and saved again, loads after %s",
    (_, edited) => {
      const old = OLD_SAVES.find(
        (c) => c.name === "a member function written on the line that declares its table",
      )!;
      const story = new ProgramStory(programOf(shared).chunks!);
      story.onError = () => {};
      story.loadSave(atStart(old.save));
      loadsTheWrite(saveAtMenu(story), edited);
    },
  );

  it("keeps the write's function when its script is renamed, below other writes", (context) => {
    const script = lines(
      "function api.a() return 11 end",
      "function api.b() return 12 end",
      "& store api = { decoy = function() return 2 end }; function api.f() return 7 end",
    );
    const save = recordedSaveAtMenu(context, script);
    recordedLoadsTheWrite(context, save, script, "file://proj/scripts/renamed.sd");
  });
});

describe("a save of a closure a global's function made, in a script that writes member functions", () => {
  const A = "file://proj/scripts/a.sd";
  const menu = lines(
    "store api = {}",
    "store g = 0",
    "",
    "scene start",
    "  & g = maker()",
    "  Before.",
    "  choose",
    "    * Go",
    "      Result {g()}.",
    "  end",
    "end",
  );
  const script = (...text: string[]) => lines(...text);
  const programOf = (text: string, uri = A) =>
    quiet(() =>
      programCompiler({ [MAIN]: menu, [uri]: text }, { seedBuiltinsIntoStory: true }).compile(MAIN),
    ).program;
  const saveAtMenu = (context: RecordingContext, text: string) => {
    const story = recordedProject(context, { [MAIN]: menu, [A]: text });
    expect(playToMenu(story)).toEqual(["Go"]);
    const save = story.state.toJson();
    expect(save).toContain(`decl\\":\\"${A.replace("file://proj/", "inmemory:///")}`);
    return save;
  };
  const load = (context: RecordingContext, save: string, text: string, uri = A) => {
    expect(reported(programOf(text, uri))).toEqual([]);
    const loaded = recordedProject(context, { [MAIN]: menu, [uri]: text });
    const { report } = loadStored(loaded, save);
    const run = quiet(() => storyRun(loaded, [0]));
    return {
      exact: report.exact,
      warnings: report.warnings,
      beats: run.beats.map((beat) => beat.text),
      errors: run.errors,
    };
  };

  it("never takes a write's closure for it after a global above is removed and both functions are edited", (context) => {
    const save = saveAtMenu(
      context,
      script(
        "store removed = 1",
        "store maker = function() return function() return 2 end end",
        "function api.f() return function() return 7 end end",
      ),
    );
    const loaded = load(
      context,
      save,
      script(
        "store maker = function() local z = 0 return function() return 2 end end",
        "function api.f() return function() return 8 end end",
      ),
    );
    expect(loaded.errors).toEqual([]);
    expect(loaded.beats[1]).not.toBe("Result 8.\n");
    if (loaded.exact && loaded.warnings.length === 0) {
      expect(loaded.beats).toEqual(["Go\n", "Result 2.\n"]);
    } else {
      expect(loaded.warnings.length).toBeGreaterThan(0);
    }
  });

  it("keeps it when its script is renamed", (context) => {
    const text = script(
      "store x = 1",
      "store maker = function() return function() return 2 end end",
      "function api.f() return function() return 7 end end",
    );
    expect(load(context, saveAtMenu(context, text), text, "file://proj/scripts/renamed.sd")).toEqual({
      exact: true,
      warnings: [],
      beats: ["Go\n", "Result 2.\n"],
      errors: [],
    });
  });
});

describe("a save of a closure a shared line's initializer function made", () => {
  const A = "file://proj/scripts/a.sd";
  const menu = lines(
    "store g = 0",
    "",
    "scene start",
    "  & g = api.make()",
    "  Before.",
    "  choose",
    "    * Go",
    "      Result {g()}.",
    "  end",
    "end",
  );
  const line = (made: number, written: number) =>
    lines(
      `& store api = { make = function() return function() return ${made} end end }; function api.f() return function() return ${written} end end`,
    );
  const programOf = (text: string) =>
    quiet(() =>
      programCompiler({ [MAIN]: menu, [A]: text }, { seedBuiltinsIntoStory: true }).compile(MAIN),
    ).program;
  const programSaveAtMenu = () => {
    const story = new ProgramStory(programOf(line(2, 7)).chunks!);
    story.keepBeatSnapshots = true;
    quiet(() => {
      while (story.canContinue) story.Continue();
    });
    expect(story.currentChoices.map((choice) => choice.text)).toEqual(["Go"]);
    return story.toSave();
  };
  const saveAtMenu = (context: RecordingContext) => {
    const story = recordedProject(context, { [MAIN]: menu, [A]: line(2, 7) });
    expect(playToMenu(story)).toEqual(["Go"]);
    return story.state.toJson();
  };
  const load = (context: RecordingContext, save: string, text: string) => {
    expect(reported(programOf(text))).toEqual([]);
    const loaded = recordedProject(context, { [MAIN]: menu, [A]: text });
    const { report } = loadStored(loaded, save);
    const run = quiet(() => storyRun(loaded, [0]));
    expect(run.errors).toEqual([]);
    return { exact: report.exact, warnings: report.warnings, beats: run.beats.map((beat) => beat.text) };
  };

  it("names it by the global's declaration level", () => {
    const g = JSON.parse(JSON.parse(programSaveAtMenu()).beats.at(-1).globals.g.obj.__closure_fn["^symsave"]);
    expect(g.st.levels[0]).toMatchObject({ decl: A });
  });

  it("keeps the global's function's closure when the member function is edited", (context) => {
    expect(load(context, saveAtMenu(context), line(2, 8))).toEqual({
      exact: true,
      warnings: [],
      beats: ["Go\n", "Result 2.\n"],
    });
  });

  it("follows the global's edited function, never the member function, when the global's is edited", (context) => {
    const loaded = load(context, saveAtMenu(context), line(3, 7));
    expect(loaded.beats[1]).not.toBe("Result 7.\n");
    if (loaded.warnings.length === 0) {
      expect(loaded.beats).toEqual(["Go\n", "Result 3.\n"]);
    }
  });
});

const OLD_SAVES: {
  name: string;
  uri: string;
  main: string;
  script: string;
  result: string;
  save: string;
}[] = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "fixtures", "program-save-member-writes-include.json"),
    "utf-8",
  ),
);

const inStart = (main: string) => {
  const rows = main.trimEnd().split("\n");
  return lines(
    ...rows.filter((row) => row.startsWith("store ")),
    "",
    "scene start",
    ...rows.filter((row) => !row.startsWith("store ")).map((row) => `  ${row}`),
    "end",
  );
};

const atStart = (save: string) =>
  save
    .split('"flow":""')
    .join('"flow":"start"')
    .split('"n":""')
    .join('"n":"start"')
    .split('"previousFlow":""')
    .join('"previousFlow":"start"');

describe("a save taken before a member function's write ran with the declarations", () => {
  it.each(OLD_SAVES)("loads, and calls the function it holds: $name", ({ uri, main, script, result, save }) => {
    const program = quiet(() =>
      programCompiler({ [MAIN]: inStart(main), [uri]: script }, { seedBuiltinsIntoStory: true }).compile(MAIN),
    ).program;
    expect(reported(program)).toEqual([]);
    const loaded = new ProgramStory(program.chunks!);
    loaded.keepBeatSnapshots = true;
    const errors: string[] = [];
    loaded.onError = (message: string) => {
      errors.push(message);
    };
    loaded.loadSave(atStart(save));
    const report = loaded.loadedSaveReport!;
    expect(report.exact).toBe(true);
    expect(report.warnings).toEqual([]);
    const run = storyRun(loaded, [0]);
    expect(run.menus.map((menu) => menu.choices.map((choice) => choice.text))).toEqual([["Go"]]);
    expect(run.beats.map((beat) => beat.text)).toEqual(["Go\n", `${result}\n`]);
    expect(run.errors).toEqual([]);
    expect(errors).toEqual([]);
  });
});
