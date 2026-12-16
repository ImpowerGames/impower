import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { ProgramStory } from "../../src/program/ProgramStory";
import { scriptFiles } from "../program/programHarness";

const MAIN = "inmemory:///main.sd";
const DEFS = "inmemory:///defs.sd";
const CHAPTER = "inmemory:///chapter.sd";

const record = await import("../../src/compiler/utils/DefineScopeRecord").catch(
  () => undefined,
);
const checked: number[] = [];
if (record) {
  const R = record.DefineScopeRecord;
  R.verify = true;
  const check = R.check;
  R.check = (story, held, skip, typeNames) => {
    checked.push(held.length);
    check.call(R, story, held, skip, typeNames);
  };
}
const attempts: ScopeStats[] = [];
if (record) {
  const proto = record.DefineScopeRecord.prototype;
  const scope = proto.scope;
  proto.scope = function (this: typeof proto, ...args: Parameters<typeof scope>) {
    try {
      return scope.apply(this, args);
    } finally {
      attempts.push({ ...this.stats });
    }
  };
}
const verifyFailures = (): string[] => {
  if (!record) {
    return [];
  }
  const failures = record.DefineScopeRecord.verifyFailures.slice();
  record.DefineScopeRecord.verifyFailures.length = 0;
  return failures;
};

const preludeCompiler = new SparkdownCompiler();
preludeCompiler.configure({
  files: scriptFiles({ [MAIN]: "Hello.\n" }) as never,
});
preludeCompiler.compile({ textDocument: { uri: MAIN } });
const preludeCompile = { checked: checked.slice(), failures: verifyFailures() };

interface ScopeStats {
  blocks: number;
  blocksWalked: number;
  objectsVisited: number;
  declarations: number;
  classified: number;
  renamed: number;
}

const defs = (): string =>
  [
    "define Actor as character with",
    "  store hp = 7",
    "end",
    "",
    "define hero as Actor with",
    '  name = "Hero"',
    "end",
    "",
    "define spawner as object with",
    "  rate = 1",
    "end",
    "",
    "define lamp as object with",
    "  lit = true",
    "end",
    "",
  ].join("\n");

const chapter = (): string => {
  const L: string[] = [];
  for (let s = 0; s < 8; s++) {
    L.push(`scene chapter_${s}`);
    L.push(`  Prose of chapter scene ${s}.`);
    L.push(`  Hero walks into room ${s}.`);
    L.push("end");
    L.push("");
  }
  return L.join("\n");
};

const main = (): string => {
  const L: string[] = [];
  L.push("define villain as character with");
  L.push('  name = "Villain"');
  L.push("end");
  L.push("");
  L.push("function make()");
  L.push("  local s = new spawner()");
  L.push("  return s");
  L.push("end");
  L.push("");
  for (let s = 0; s < 8; s++) {
    L.push(`scene main_${s}`);
    L.push(`  Prose of main scene ${s}.`);
    L.push("  -> chapter_0");
    L.push("end");
    L.push("");
  }
  return L.join("\n");
};

function posAt(text: string, offset: number) {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

function quiet<T>(fn: () => T): T {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

function globalKeys(program: SparkProgram): string[] {
  expect(program.chunks, "the compile made a program").toBeDefined();
  const story = new ProgramStory(program.chunks!);
  const globals = (story.variablesState as unknown as {
    _globalVariables: Map<string, unknown>;
  })._globalVariables;
  return [...globals.keys()].sort();
}

type Config = { seedBuiltinsIntoStory?: boolean };

function compilerOver(texts: Record<string, string>, config: Config) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: scriptFiles(texts) as never, ...config });
  return compiler;
}

function cold(texts: Record<string, string>, config: Config): string[] {
  const compiler = compilerOver(texts, config);
  const keys = globalKeys(
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program,
  );
  verifyFailures();
  return keys;
}

function sessionOver(config: Config) {
  const texts: Record<string, string> = {
    [MAIN]: main(),
    [DEFS]: defs(),
    [CHAPTER]: chapter(),
  };
  const compiler = compilerOver(texts, config);
  let version = 1;
  let compileAttempts: ScopeStats[] = [];
  const compile = () => {
    verifyFailures();
    attempts.length = 0;
    const { program } = quiet(() =>
      compiler.compile({ textDocument: { uri: MAIN } }),
    );
    compileAttempts = attempts.splice(0);
    const keys = globalKeys(program);
    expect(verifyFailures(), "the record against a walk of the story").toEqual([]);
    expect(keys, "the global keys a cold compile gives").toEqual(cold(texts, config));
    return keys;
  };
  const changeAt = (uri: string, find: string, replace: string) => {
    const text = texts[uri]!;
    const offset = text.indexOf(find);
    expect(offset, `${uri} holds ${JSON.stringify(find)}`).toBeGreaterThanOrEqual(0);
    return {
      next: text.slice(0, offset) + replace + text.slice(offset + find.length),
      change: {
        range: {
          start: posAt(text, offset),
          end: posAt(text, offset + find.length),
        },
        text: replace,
      },
    };
  };
  return {
    compiler,
    texts,
    compile,
    edit(uri: string, find: string, replace: string) {
      const { next, change } = changeAt(uri, find, replace);
      version += 1;
      compiler.updateDocument({
        textDocument: { uri, version },
        contentChanges: [change],
      });
      texts[uri] = next;
      return compile();
    },
    preview(uri: string, find: string, replace: string) {
      const { next, change } = changeAt(uri, find, replace);
      verifyFailures();
      const result = quiet(() =>
        compiler.previewCompile({
          root: { uri: MAIN },
          textDocument: { uri, version },
          contentChanges: [change],
        } as never),
      ) as { program: SparkProgram };
      expect(verifyFailures(), "the preview's record against a walk").toEqual([]);
      const keys = globalKeys(result.program);
      expect(keys, "the preview's global keys").toEqual(cold({ ...texts, [uri]: next }, config));
      return keys;
    },
    get attempts() {
      return compileAttempts;
    },
    total(key: keyof ScopeStats) {
      return compileAttempts.reduce((sum, stats) => sum + stats[key], 0);
    },
  };
}

describe("define scoping of the prelude compiled as its own root (#709)", () => {
  it.runIf(record)("scopes the prelude's defines as that compile's own chunks", () => {
    expect(Math.max(0, ...preludeCompile.checked)).toBeGreaterThan(100);
    expect(preludeCompile.failures).toEqual([]);
  });
});

describe.each<[string, Config]>([
  ["the language server's compiler", {}],
  ["the player's compiler, which seeds the prelude into the story", { seedBuiltinsIntoStory: true }],
])("define scoping across edits on %s (#709)", (_, config) => {
  const session = () => sessionOver(config);
  it("gives every define the key a cold compile gives through a sequence of edits across scripts", () => {
    const s = session();
    const first = s.compile();
    expect(first).toContain("$character_villain");
    expect(first).toContain("$Actor_hero");
    expect(first).toContain("Actor");
    expect(first).toContain("spawner");
    expect(first).toContain("$object_lamp");

    s.edit(CHAPTER, "Prose of chapter scene 3.", "Prose of chapter scene three.");
    let keys = s.edit(
      MAIN,
      "function make()",
      'define layer.glow as lamp {\n  hue = "red"\n}\n\nfunction make()',
    );
    expect(keys).toContain("lamp");
    expect(keys).not.toContain("$object_lamp");
    expect(keys).toContain("$lamp_glow");
    keys = s.edit(MAIN, 'define layer.glow as lamp {\n  hue = "red"\n}\n\n', "");
    expect(keys).toContain("$object_lamp");
    expect(keys).not.toContain("lamp");

    keys = s.edit(MAIN, "new spawner()", "0");
    expect(keys).toContain("$object_spawner");
    keys = s.edit(MAIN, "local s = 0", "local s = new spawner()");
    expect(keys).toContain("spawner");

    keys = s.edit(DEFS, "define layer.lamp as object {\n  lit = true\n}\n", "");
    expect(keys).not.toContain("$object_lamp");
    keys = s.edit(
      CHAPTER,
      "scene chapter_5",
      "define layer.lamp as object {\n  lit = false\n}\n\nscene chapter_5",
    );
    expect(keys).toContain("$object_lamp");
    s.edit(DEFS, '  name = "Hero"', '  name = "Heroine"');
    keys = s.edit(
      CHAPTER,
      "scene chapter_0",
      'define character.henchman as villain {\n  name = "H"\n}\n\nscene chapter_0',
    );
    expect(keys).toContain("villain");
    keys = s.edit(CHAPTER, 'define character.henchman as villain {\n  name = "H"\n}\n\n', "");
    expect(keys).toContain("$character_villain");
  });

  it("classifies a script's defines again when the script is removed from the project and restored across a type change", () => {
    const s = session();
    s.compile();
    const [defsFile] = scriptFiles({ [DEFS]: s.texts[DEFS]! });
    s.compiler.removeFile({ file: defsFile } as never);
    delete s.texts[DEFS];
    s.compile();
    s.edit(
      MAIN,
      "function make()",
      'define layer.glow as lamp {\n  hue = "red"\n}\n\nfunction make()',
    );
    s.compiler.addFile({ file: defsFile } as never);
    s.texts[DEFS] = defsFile!.text;
    const keys = s.compile();
    expect(keys).toContain("lamp");
    expect(keys).not.toContain("$object_lamp");
  });

  it("scopes as if a preview that renamed a define had not happened, once it is rolled back", () => {
    const s = session();
    s.compile();
    const previewed = s.preview(
      MAIN,
      "function make()",
      'define layer.glow as lamp {\n  hue = "red"\n}\n\nfunction make()',
    );
    expect(previewed).toContain("lamp");
    let keys = s.compile();
    expect(keys).toContain("$object_lamp");
    expect(keys).not.toContain("lamp");
    expect(s.total("classified")).toBe(0);
    keys = s.edit(
      MAIN,
      "function make()",
      'define layer.glow as lamp {\n  hue = "red"\n}\n\nfunction make()',
    );
    expect(keys).toContain("lamp");
    s.preview(MAIN, 'define layer.glow as lamp {\n  hue = "red"\n}\n\n', "");
    keys = s.edit(MAIN, "Prose of main scene 2.", "Prose of main scene two.");
    expect(keys).toContain("lamp");
  });

  it("scopes a shared define for each root a preview compiles", () => {
    const ROOT = "inmemory:///inner/story.sd";
    const SHARED = "inmemory:///inner/defs.sd";
    const SIDE = "inmemory:///side.sd";
    const texts: Record<string, string> = {
      [ROOT]: "scene inner\n  Inner.\nend\n",
      [SHARED]: "define layer.lamp as object {\n  lit = true\n}\n",
      [SIDE]: 'define layer.glow as lamp {\n  hue = "red"\n}\n\nscene side\n  Side.\nend\n',
    };
    const c = compilerOver(texts, config);
    quiet(() => c.compile({ textDocument: { uri: ROOT } }));
    quiet(() => c.compile({ textDocument: { uri: SIDE } }));
    const at = texts[SIDE]!.indexOf("Side.");
    verifyFailures();
    const preview = quiet(() =>
      c.previewCompile({
        root: { uri: ROOT },
        textDocument: { uri: SIDE, version: 1 },
        contentChanges: [
          {
            range: {
              start: posAt(texts[SIDE]!, at),
              end: posAt(texts[SIDE]!, at + "Side.".length),
            },
            text: "Side changed.",
          },
        ],
      } as never),
    ) as { program: SparkProgram };
    expect(verifyFailures(), "both preview compiles against a walk").toEqual([]);
    const edited = { ...texts, [SIDE]: texts[SIDE]!.replace("Side.", "Side changed.") };
    const coldSide = compilerOver(edited, config);
    const coldKeys = globalKeys(
      quiet(() => coldSide.compile({ textDocument: { uri: SIDE } })).program,
    );
    verifyFailures();
    expect(globalKeys(preview.program)).toEqual(coldKeys);
    expect(globalKeys(preview.program)).toContain("lamp");
    expect(
      globalKeys(quiet(() => c.compile({ textDocument: { uri: ROOT } })).program),
    ).toContain("$object_lamp");
    expect(verifyFailures()).toEqual([]);
    expect(
      globalKeys(quiet(() => c.compile({ textDocument: { uri: SIDE } })).program),
    ).toEqual(globalKeys(quiet(() => compilerOver(texts, config).compile({ textDocument: { uri: SIDE } })).program));
    expect(verifyFailures()).toEqual([]);
  });

  it("walks only the chunks an edit lowered anew, and classifies nothing again unless the type names moved", () => {
    const s = session();
    s.compile();
    expect(s.attempts).toHaveLength(1);
    const coldStats = s.attempts[0]!;
    expect(coldStats.blocksWalked).toBe(coldStats.blocks);
    expect(coldStats.declarations).toBeGreaterThanOrEqual(5);
    const total = s.total;

    s.edit(CHAPTER, "Prose of chapter scene 3.", "Prose of chapter scene three.");
    expect(s.attempts.map((stats) => stats.blocks)).toEqual(
      s.attempts.map(() => coldStats.blocks),
    );
    expect(total("blocksWalked")).toBeGreaterThan(0);
    expect(total("blocksWalked")).toBeLessThan(coldStats.blocks / 8);
    expect(total("objectsVisited")).toBeLessThan(coldStats.objectsVisited / 4);
    expect(total("classified")).toBe(0);
    expect(s.attempts.at(-1)!.declarations).toBe(coldStats.declarations);

    s.edit(
      MAIN,
      "function make()",
      'define layer.glow as lamp {\n  hue = "red"\n}\n\nfunction make()',
    );
    expect(total("blocksWalked")).toBeLessThan(coldStats.blocks / 8);
    expect(total("classified")).toBe(s.attempts.at(-1)!.declarations);
    expect(total("renamed")).toBe(3);
  });
});
