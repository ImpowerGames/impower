import { relative, sep } from "node:path";
import type { RunnerTestFile } from "vitest";
import { REPO_ROOT } from "./corpusRoot";

export type Coverage = "every-test" | "story-tests";

const TEST_ROOT = "packages/sparkdown/test/";

export const EVERY_TEST_FOLDERS: readonly string[] = [`${TEST_ROOT}runtime/`, `${TEST_ROOT}inkjs-utils/`];

export const STORY_TEST_FOLDERS: readonly string[] = [
  `${TEST_ROOT}program/`,
  `${TEST_ROOT}compiler/`,
  `${TEST_ROOT}luau-conformance/`,
  `${TEST_ROOT}display-transport/`,
];

export const UNCOVERED_FOLDERS: readonly string[] = [`${TEST_ROOT}luau-conformance/typecheck/`];

export const repoPathOf = (file: RunnerTestFile): string => relative(REPO_ROOT, file.filepath).split(sep).join("/");

const isTopLevelTest = (path: string): boolean =>
  path.startsWith(TEST_ROOT) && !path.slice(TEST_ROOT.length).includes("/");

export const coverageOf = (path: string): Coverage | null => {
  if (UNCOVERED_FOLDERS.some((folder) => path.startsWith(folder))) {
    return null;
  }
  if (EVERY_TEST_FOLDERS.some((folder) => path.startsWith(folder))) {
    return "every-test";
  }
  if (STORY_TEST_FOLDERS.some((folder) => path.startsWith(folder)) || isTopLevelTest(path)) {
    return "story-tests";
  }
  return null;
};

export const isCovered = (path: string): boolean => coverageOf(path) !== null;
