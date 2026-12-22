import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { readVmTies } from "./corpus/caseFiles";
import { CORPUS_ROOT, REPO_ROOT } from "./corpus/corpusRoot";
import { scanOf } from "./repositoryScan";
import { GAME_FACTORY, VM_FACTORY, gamesMadeIn, storyReadsIn, testSourcesOf, tiesTo } from "./vmTies";

const SPARKDOWN_TESTS = "packages/sparkdown/test/";

const tiedIn = (files: Record<string, string>): Record<string, string[]> =>
  scanOf("vm-ties-", files, (repo) => {
    const ties = tiesTo(repo);
    return Object.fromEntries(
      testSourcesOf(repo)
        .map((path) => [path, ties(path)] as const)
        .filter(([, tied]) => tied.length > 0),
    );
  });

describe("the tests tied to the TypeScript VM", () => {
  const sources = testSourcesOf(REPO_ROOT);
  const listed = readVmTies(CORPUS_ROOT).map((tie) => tie.file);

  test("vm-ties.jsonl lists each test file that reaches the VM's modules, and no other", { timeout: 120_000 }, () => {
    const ties = tiesTo(REPO_ROOT);
    const tied = new Map(sources.map((path) => [path, ties(path)] as const).filter(([, names]) => names.length > 0));
    const unlisted = [...tied].filter(([path]) => !listed.includes(path)).map(([path, names]) => `${path} uses ${names.join(", ")}`);
    expect({ unlisted, untied: listed.filter((path) => !tied.has(path)) }).toEqual({ unlisted: [], untied: [] });
  });

  test("no test outside packages/sparkdown reads the story inside a game", { timeout: 120_000 }, () => {
    const reads = sources
      .filter((path) => !path.startsWith(SPARKDOWN_TESTS))
      .flatMap((path) => storyReadsIn(path, readFileSync(join(REPO_ROOT, path), "utf8")).map((read) => `${path} ${read}`));
    expect(reads).toEqual([]);
  });

  test("only the game factory makes a game", { timeout: 120_000 }, () => {
    const makers = sources.filter((path) => gamesMadeIn(path, readFileSync(join(REPO_ROOT, path), "utf8")).length > 0);
    expect(makers).toEqual([GAME_FACTORY]);
  });
});

describe("what ties a test file to the TypeScript VM", () => {
  const story = { "packages/sparkdown/src/ts-vm/Story.ts": "export class Story {}\n" };

  test("an import of one of its modules, as a value, a type, a dynamic import or an export", () => {
    const tied = tiedIn({
      ...story,
      "packages/a/test/value.test.ts": 'import { Story } from "@impower/sparkdown/src/ts-vm/Story";\nnew Story();\n',
      "packages/a/test/type.test.ts": 'import type { Story } from "../../sparkdown/src/ts-vm/Story";\nexport let story: Story;\n',
      "packages/a/test/dynamic.test.ts": 'const { Story } = await import("@impower/sparkdown/src/ts-vm/Story");\n',
      "packages/a/test/passedOn.ts": 'export * from "@impower/sparkdown/src/ts-vm/Story";\n',
      "packages/a/test/surface.test.ts": 'import type { Vm } from "@impower/sparkdown/src/vm";\nexport let vm: Vm;\n',
    });
    expect(Object.keys(tied).sort()).toEqual([
      "packages/a/test/dynamic.test.ts",
      "packages/a/test/passedOn.ts",
      "packages/a/test/type.test.ts",
      "packages/a/test/value.test.ts",
    ]);
  });

  test("an import of a helper that uses one, through as many helpers as there are", () => {
    const tied = tiedIn({
      ...story,
      "packages/a/test/story.ts": 'import { Story } from "@impower/sparkdown/src/ts-vm/Story";\nconst make = () => new Story();\nexport const made = () => make();\nexport const plain = () => 1;\n',
      "packages/a/test/helper.ts": 'import { made, plain } from "./story";\nexport const played = () => made();\nexport const counted = () => plain();\n',
      "packages/a/test/plays.test.ts": 'import { played } from "./helper";\nplayed();\n',
      "packages/a/test/counts.test.ts": 'import { counted } from "./helper";\ncounted();\n',
    });
    expect(tied["packages/a/test/plays.test.ts"]).toEqual(["played from packages/a/test/helper.ts"]);
    expect(tied["packages/a/test/counts.test.ts"]).toBeUndefined();
  });

  test("a default export, a load inside a helper, a mock, an import type and a helper run for its effects", () => {
    const tied = tiedIn({
      ...story,
      "packages/a/test/default.ts": 'import { Story } from "@impower/sparkdown/src/ts-vm/Story";\nexport default function makeStory() { return new Story(); }\n',
      "packages/a/test/lazy.ts": 'export const lazy = async () => new (await import("@impower/sparkdown/src/ts-vm/Story")).Story();\nexport const plain = () => 1;\n',
      "packages/a/test/patches.ts": 'import "./runs";\nexport const patched = 1;\n',
      "packages/a/test/runs.ts": 'import "@impower/sparkdown/src/ts-vm/Story";\n',
      "packages/a/test/default.test.ts": 'import make from "./default";\nmake();\n',
      "packages/a/test/lazy.test.ts": 'import { lazy } from "./lazy";\nlazy();\n',
      "packages/a/test/plain.test.ts": 'import { plain } from "./lazy";\nplain();\n',
      "packages/a/test/patched.test.ts": 'import { patched } from "./patches";\npatched;\n',
      "packages/a/test/mock.test.ts": 'vi.mock("@impower/sparkdown/src/ts-vm/Story");\n',
      "packages/a/test/importType.test.ts": 'let story: import("@impower/sparkdown/src/ts-vm/Story").Story;\n',
    });
    expect(Object.keys(tied).filter((path) => path.endsWith(".test.ts")).sort()).toEqual([
      "packages/a/test/default.test.ts",
      "packages/a/test/importType.test.ts",
      "packages/a/test/lazy.test.ts",
      "packages/a/test/mock.test.ts",
      "packages/a/test/patched.test.ts",
    ]);
  });

  test("a helper whose module changes the VM as it loads, for what shares the names that statement uses", () => {
    const tied = tiedIn({
      ...story,
      "packages/a/test/registers.ts": 'import { Story } from "@impower/sparkdown/src/ts-vm/Story";\nconst NAME = "added";\nif (NAME) {\n  Object.assign(Story, { NAME });\n}\nexport const calling = () => NAME;\nexport const plain = () => 1;\n',
      "packages/a/test/changes.ts": 'import { Story } from "@impower/sparkdown/src/ts-vm/Story";\nObject.assign(Story, { added: 1 });\nexport const changed = () => 1;\n',
      "packages/a/test/calls.test.ts": 'import { calling } from "./registers";\ncalling();\n',
      "packages/a/test/plain.test.ts": 'import { plain } from "./registers";\nplain();\n',
      "packages/a/test/changed.test.ts": 'import { changed } from "./changes";\nchanged();\n',
      "packages/a/test/loads.test.ts": 'import "./changes";\n',
    });
    expect(Object.keys(tied).filter((path) => path.endsWith(".test.ts")).sort()).toEqual([
      "packages/a/test/calls.test.ts",
      "packages/a/test/changed.test.ts",
      "packages/a/test/loads.test.ts",
    ]);
  });

  test("a JavaScript function bound to a script, in the test or in a helper", () => {
    const tied = tiedIn({
      "packages/a/test/helper.ts": 'export const bound = (story: any) => story.BindExternalFunction("f", () => 1);\n',
      "packages/a/test/binds.test.ts": 'story.BindExternalFunction("f", () => 1);\n',
      "packages/a/test/helped.test.ts": 'import { bound } from "./helper";\nbound(story);\n',
    });
    expect(tied).toEqual({
      "packages/a/test/helper.ts": ["BindExternalFunction"],
      "packages/a/test/binds.test.ts": ["BindExternalFunction"],
      "packages/a/test/helped.test.ts": ["bound from packages/a/test/helper.ts"],
    });
  });

  test("a script that declares a function bound from JavaScript, compiled by what gives it a body", () => {
    const tied = tiedIn({
      ...story,
      "packages/sparkdown/test/engineUnderTest.ts": 'import { Story } from "../src/ts-vm/Story";\nexport const testCompiler = () => new Story();\n',
      "packages/a/test/compiles.ts": 'import { testCompiler } from "@impower/sparkdown/test/engineUnderTest";\nexport const compiled = (text: string) => testCompiler();\n',
      "packages/a/test/declares.test.ts": 'import { compiled } from "./compiles";\nconst body = "";\ncompiled(`external f(v)\n${body}`);\n',
      "packages/a/test/plain.test.ts": 'import { compiled } from "./compiles";\ncompiled("scene external_one\\nend");\n',
      "packages/a/test/unread.test.ts": 'export const text = "external f(v)";\n',
    });
    expect(Object.keys(tied).filter((path) => path.startsWith("packages/a/"))).toEqual(["packages/a/test/declares.test.ts"]);
  });

  test("a test it runs only over the TypeScript VM", () => {
    const tied = tiedIn({
      [VM_FACTORY]: 'export const OVER_TYPESCRIPT_VM = true;\nexport const VM_UNDER_TEST = "typescript";\n',
      "packages/a/test/only.test.ts": 'import { OVER_TYPESCRIPT_VM } from "@impower/sparkdown/test/vmUnderTest";\ntest.runIf(OVER_TYPESCRIPT_VM)("a", () => {});\n',
      "packages/a/test/any.test.ts": 'import { VM_UNDER_TEST } from "@impower/sparkdown/test/vmUnderTest";\nVM_UNDER_TEST;\n',
    });
    expect(Object.keys(tied)).toEqual(["packages/a/test/only.test.ts"]);
  });

  test("an import of the VM's backend, which src passes on, and not of its type", () => {
    const tied = tiedIn({
      ...story,
      "packages/sparkdown/src/program/ProgramVmBackend.ts": 'import { Story } from "../ts-vm/Story";\nexport type Backend = Story;\nexport const STORY_VM_BACKEND = new Story();\n',
      "packages/a/test/backend.test.ts": 'import { STORY_VM_BACKEND } from "@impower/sparkdown/src/program/ProgramVmBackend";\nSTORY_VM_BACKEND;\n',
      "packages/a/test/type.test.ts": 'import type { Backend } from "@impower/sparkdown/src/program/ProgramVmBackend";\nlet backend: Backend;\n',
    });
    expect(Object.keys(tied)).toEqual(["packages/a/test/backend.test.ts"]);
  });

  test("not an import of the factory, which is tied itself", () => {
    const tied = tiedIn({
      ...story,
      [VM_FACTORY]: 'import { Story } from "../src/ts-vm/Story";\nexport const made = () => new Story();\n',
      "packages/a/test/plays.test.ts": 'import { made } from "@impower/sparkdown/test/vmUnderTest";\nmade();\n',
    });
    expect(Object.keys(tied)).toEqual([VM_FACTORY]);
  });
});

test("a read of a game's story is found however it is written, and the story of a save is not one", () => {
  const text = [
    "game.story.currentText;",
    "(game as any).programStory;",
    'game["story"];',
    "game.hookDirectStoryRuns();",
    "const save = JSON.parse(text);",
    "save.story;",
    "JSON.parse(text).story;",
    "const { story } = game;",
    "const { programStory: held } = game;",
    "const { story: written } = JSON.parse(text);",
    "() => { const save = game; save.story; };",
    "(save) => save.story;",
  ].join("\n");
  expect(storyReadsIn("a.test.ts", text)).toEqual([
    "line 1: game.story",
    "line 2: (game as any).programStory",
    'line 3: game["story"]',
    "line 4: game.hookDirectStoryRuns",
    "line 8: story",
    "line 9: programStory: held",
    "line 11: save.story",
    "line 12: save.story",
  ]);
});

test("a game made under another name or through its module is found", () => {
  const text = [
    'import { Game as Played } from "./Game";',
    'import * as games from "./Game";',
    "new Played({});",
    "new games.Game({});",
    "new Other({});",
  ].join("\n");
  expect(gamesMadeIn("a.test.ts", text)).toEqual(["line 3", "line 4"]);
});
