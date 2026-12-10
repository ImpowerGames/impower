import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { packProgram } from "../../src/program/packProgram";
import {
  runStoriesFromPackedPrograms,
  testCompiler,
  testStory,
} from "../engineUnderTest";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNTIME_TESTS = join(HERE, "..", "runtime");
const PART_FILE = /^packedRuntimeFixtures\.(\d+)of(\d+)\.test\.ts$/;
const PLAYS_A_FIXTURE = /\bmakeRuntimeStoryFrom(?:File|Directory)\b/;
const PROBE_URI = "inmemory:///main.sd";

export const playsRuntimeFixturesOnPackedPrograms = (path: string): boolean =>
  path.startsWith("packages/sparkdown/test/program/") && PART_FILE.test(basename(path));

export const runtimeFixtureTestFiles = (): string[] =>
  readdirSync(RUNTIME_TESTS)
    .filter(
      (name) =>
        name.endsWith(".test.ts") &&
        PLAYS_A_FIXTURE.test(readFileSync(join(RUNTIME_TESTS, name), "utf8")),
    )
    .sort();

export const runRuntimeFixtureTestsOnPackedPrograms = async (
  partFileUrl: string,
): Promise<void> => {
  const named = PART_FILE.exec(basename(fileURLToPath(partFileUrl)));
  if (!named) {
    throw new Error(`${partFileUrl} is not named packedRuntimeFixtures.<part>of<parts>.test.ts.`);
  }
  const part = Number(named[1]);
  const parts = Number(named[2]);
  const present = readdirSync(HERE)
    .map((name) => PART_FILE.exec(name))
    .filter((match) => match !== null)
    .map((match) => `${match[1]}of${match[2]}`)
    .sort();
  const expected = Array.from({ length: parts }, (_, i) => `${i + 1}of${parts}`).sort();
  if (present.join() !== expected.join()) {
    throw new Error(
      `The runtime fixture tests run on packed programs in ${parts} parts, and the part files present are ${present.join(", ")}.`,
    );
  }
  runStoriesFromPackedPrograms();
  test("the stories of this part run programs that were packed and loaded", () => {
    const compiler = testCompiler();
    compiler.configure({
      files: [
        {
          uri: PROBE_URI,
          type: "script",
          name: "main",
          ext: "sd",
          text: "scene start\n  Hello.\nend\n",
          version: 1,
          languageId: "sparkdown",
        },
      ],
    });
    const root = compiler.compile({ textDocument: { uri: PROBE_URI } }).program.chunks!;
    const story = testStory(root);
    expect(story.root === root).toBe(false);
    expect(Buffer.from(packProgram(story.root)).equals(packProgram(root))).toBe(true);
    expect(story.ContinueMaximally()).toBe("Hello.\n");
  });
  const files = runtimeFixtureTestFiles().filter((_, index) => index % parts === part - 1);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    await import(`../runtime/${file}`);
  }
};
