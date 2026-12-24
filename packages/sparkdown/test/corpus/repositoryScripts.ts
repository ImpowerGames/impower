import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { corpusScripts } from "./caseFiles";

export interface RepositoryScript {
  readonly path: string;
  readonly text: string;
}

export const repositoryScripts = (repo: string): RepositoryScript[] => [
  ...execFileSync("git", ["ls-files", "-z", "--", "*.sd"], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean)
    .map((path) => ({ path, text: readFileSync(join(repo, path), "utf8") })),
  ...corpusScripts(join(repo, "corpus")).map(({ path, text }) => ({ path: `corpus/${path}`, text })),
];

export const distinctScripts = (scripts: readonly RepositoryScript[]): RepositoryScript[] => {
  const first = new Map<string, RepositoryScript>();
  for (const script of scripts) {
    if (!first.has(script.text)) {
      first.set(script.text, script);
    }
  }
  return [...first.values()];
};
