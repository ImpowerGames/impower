import { relative, sep } from "node:path";
import type { RunnerTestFile } from "vitest";
import { REPO_ROOT } from "./corpusRoot";

export const COVERED_FOLDERS: readonly string[] = ["packages/sparkdown/test/runtime/"];

export const repoPathOf = (file: RunnerTestFile): string => relative(REPO_ROOT, file.filepath).split(sep).join("/");

export const isCovered = (path: string): boolean => COVERED_FOLDERS.some((folder) => path.startsWith(folder));
