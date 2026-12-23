import { readFileSync } from "node:fs";
import ts from "typescript";
import type { FixtureProject } from "../runtime/fixtureProjects";
import type { Files } from "./caseFormat";

const PLAYS: readonly string[] = ["makeRuntimeStoryFromFile", "makeRuntimeStoryFromDirectory"];
const COMPILES: readonly string[] = ["collectDiagnosticsFromFile"];
const SUITES_AND_TESTS: readonly string[] = ["describe", "test", "it"];

export interface FixtureUse {
  readonly fixture: string;
  readonly file: string;
  readonly test: string;
  readonly plays: boolean;
}

export interface CorpusCoverage {
  readonly projects: readonly Files[];
  readonly recorded: (file: string, test: string) => boolean;
  readonly listed: (file: string, test: string) => boolean;
}

const namesOf = (callee: ts.Expression): string[] => {
  if (ts.isPropertyAccessExpression(callee)) {
    return [...namesOf(callee.expression), callee.name.text];
  }
  return ts.isIdentifier(callee) ? [callee.text] : [];
};

const literalText = (node: ts.Node | undefined): string | null =>
  node && ts.isStringLiteralLike(node) ? node.text : null;

export const fixtureUsesOf = (source: string, file: string): FixtureUse[] => {
  if (![...PLAYS, ...COMPILES].some((name) => source.includes(name))) {
    return [];
  }
  const uses: FixtureUse[] = [];
  const visit = (node: ts.Node, titles: readonly string[]): void => {
    let within = titles;
    if (ts.isCallExpression(node)) {
      const names = namesOf(node.expression);
      const called = names.at(-1) ?? "";
      const first = literalText(node.arguments[0]);
      const second = literalText(node.arguments[1]);
      if (PLAYS.includes(called) || COMPILES.includes(called)) {
        if (first !== null && second !== null) {
          uses.push({ fixture: `${first}/${second}`, file, test: titles.join(" > "), plays: PLAYS.includes(called) });
        }
      } else if (SUITES_AND_TESTS.includes(names[0] ?? "") && first !== null) {
        within = [...titles, first];
      }
    }
    ts.forEachChild(node, (child) => visit(child, within));
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true), []);
  return uses;
};

const textOf = (files: Files): string =>
  JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export const unplayedFixtures = (
  fixtures: readonly FixtureProject[],
  uses: readonly FixtureUse[],
  { projects, recorded, listed }: CorpusCoverage,
): string[] => {
  const played = new Set(projects.map(textOf));
  const named = new Set(
    uses
      .filter(({ file, test, plays }) => (plays && recorded(file, test)) || listed(file, test))
      .map((use) => use.fixture),
  );
  return fixtures
    .filter(({ files }) => !played.has(textOf(new Map(files.map(([path, file]) => [path, readFileSync(file, "utf8")])))))
    .map((fixture) => fixture.name)
    .filter((name) => !named.has(name));
};
