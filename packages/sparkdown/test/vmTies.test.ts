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
  ].join("\n");
  expect(storyReadsIn("a.test.ts", text)).toEqual([
    "line 1: game.story",
    "line 2: (game as any).programStory",
    'line 3: game["story"]',
    "line 4: game.hookDirectStoryRuns",
  ]);
});
