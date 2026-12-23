import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";
import { scanOf, sourcesUnder } from "../repositoryScan";
import { fixtureProjects } from "../runtime/fixtureProjects";
import { listAreas, readAreaMarks, readAreaProjects, readUnrecorded } from "./caseFiles";
import { caseIdOf } from "./caseFormat";
import { areaOfTestFile } from "./caseNames";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { isCovered } from "./coveredFolders";
import { fixtureUsesOf, unplayedFixtures, type CorpusCoverage, type FixtureUse } from "./fixturePlays";

describe("the test files the corpus names", () => {
  test("every line of unrecorded.jsonl names a test file of a covered folder that exists", () => {
    const missing = readUnrecorded(CORPUS_ROOT)
      .map((entry) => entry.file)
      .filter((file, index, files) => files.indexOf(file) === index)
      .filter((file) => !isCovered(file) || !existsSync(join(REPO_ROOT, file)));
    expect(missing).toEqual([]);
  });

  test("every recorded case names a test file that exists, and sits in that file's area", () => {
    const marks = listAreas(CORPUS_ROOT).flatMap((area) =>
      [...readAreaMarks(CORPUS_ROOT, area)].map(([name, marks]) => ({ ref: { area, name }, marks })),
    );
    const wrong = marks.flatMap(({ ref, marks }) => {
      const recordedFrom = marks.recordedFrom;
      if (!recordedFrom) {
        return [];
      }
      if (!existsSync(join(REPO_ROOT, recordedFrom.file))) {
        return [`${caseIdOf(ref)} names ${recordedFrom.file}, which does not exist`];
      }
      return areaOfTestFile(recordedFrom.file) === ref.area ? [] : [`${caseIdOf(ref)} is outside the area of ${recordedFrom.file}`];
    });
    expect(wrong).toEqual([]);
  });
});

const keyOf = (file: string, test?: string): string => JSON.stringify([file, test]);

const corpusCoverage = (): CorpusCoverage => {
  const areas = listAreas(CORPUS_ROOT);
  const recorded = new Set(
    areas.flatMap((area) =>
      [...readAreaMarks(CORPUS_ROOT, area).values()].flatMap(({ recordedFrom }) =>
        recordedFrom ? [keyOf(recordedFrom.file, recordedFrom.test)] : [],
      ),
    ),
  );
  const listed = new Set(readUnrecorded(CORPUS_ROOT).map(({ file, test }) => keyOf(file, test)));
  return {
    projects: areas.flatMap((area) => readAreaProjects(CORPUS_ROOT, area)),
    recorded: (file, test) => recorded.has(keyOf(file, test)),
    listed: (file, test) => listed.has(keyOf(file)) || listed.has(keyOf(file, test)),
  };
};

const usesInCoveredTests = (): FixtureUse[] =>
  sourcesUnder(join(REPO_ROOT, "packages", "sparkdown", "test"))
    .map((path) => ({ path, file: relative(REPO_ROOT, path).split(sep).join("/") }))
    .filter(({ file }) => file.endsWith(".test.ts") && isCovered(file))
    .flatMap(({ path, file }) => fixtureUsesOf(readFileSync(path, "utf8"), file));

describe("the runtime fixtures and the corpus", () => {
  test("a case plays every fixture, or a test unrecorded.jsonl lists names it", () => {
    const fixtures = fixtureProjects();
    expect(fixtures.length).toBeGreaterThan(100);
    expect(unplayedFixtures(fixtures, usesInCoveredTests(), corpusCoverage())).toEqual([]);
  });

  test("a fixture is unplayed when no case holds its text and no test names it, only a skipped test does, or a recorded test only compiles it", () => {
    const file = "Weaves.test.ts";
    const source = `
      describe("Weaves", () => {
        test("plays", (context) => {
          makeRuntimeStoryFromFile("weaves", "played", context);
          harness.makeRuntimeStoryFromDirectory("weaves", "folder", context);
          collectDiagnosticsFromFile("weaves", "compiled");
        });
        test("is listed", () => {
          collectDiagnosticsFromFile("weaves", "refused");
        });
        test.skip("is skipped", (context) => {
          makeRuntimeStoryFromFile("weaves", "skipped", context);
        });
      });
    `;
    const paths = ["played.sd", "folder/main.sd", "folder/part.sd", "held.sd", "compiled.sd", "refused.sd", "skipped.sd", "unnamed.sd"];
    const files = Object.fromEntries(paths.map((path) => [`weaves/${path}`, `scene ${path.replace(/[/.]/g, "_")}`]));
    const unplayed = scanOf("fixture-plays-", files, (root) =>
      unplayedFixtures(fixtureProjects(root), fixtureUsesOf(source, file), {
        projects: [new Map([["main.sd", "scene held_sd"]]), new Map([["main.sd", "scene folder_main_sd"]])],
        recorded: (from, name) => from === file && name === "Weaves > plays",
        listed: (from, name) => from === file && name === "Weaves > is listed",
      }),
    );
    expect(unplayed).toEqual(["weaves/compiled", "weaves/skipped", "weaves/unnamed"]);
  });
});
