import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect } from "vitest";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import type { PatternNode } from "../../../../definitions/src/grammarPattern";
import { grammarFilesIn, mergeGrammarFiles, readGrammarTopics } from "../../../../definitions/src/grammarSource";
import { resolveVariables } from "../../../../definitions/src/grammarVariables";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";

export function findUp(rel: string): string {
  let dir = resolve(process.cwd());
  for (;;) {
    const candidate = join(dir, rel);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`could not find ${rel}`);
    dir = parent;
  }
}

const YAML_DIR = findUp(join("definitions", "yaml"));

export const GRAMMAR_SOURCE_PATHS = grammarFilesIn(YAML_DIR).map((file) => join(YAML_DIR, file));

export const readGrammarSource = (): any => mergeGrammarFiles(YAML_DIR).grammar;

export const readTopicSources = () =>
  readGrammarTopics(YAML_DIR).map(({ source }) => source as Record<string, Record<string, unknown> | undefined>);

const endsIn = (node: PatternNode): string[] => {
  if (node.type === "options") return node.options.flatMap(endsIn);
  if (node.type === "look" && node.kind === "?=" && node.content.type === "options") {
    return node.content.options.flatMap((content) => endsIn({ ...node, content }));
  }
  return [JSON.stringify(node)];
};

export const patternEndsInOrder = (pattern: string): string[] => endsIn(JSON.parse(patternForm(pattern)));

export const patternEnds = (pattern: string): string[] => patternEndsInOrder(pattern).sort();

const variables = resolveVariables(
  GRAMMAR_DEFINITION.variables,
  new Set(Object.keys(GRAMMAR_DEFINITION.variables).filter((name) => name.startsWith("LUAU_"))),
);

export const expanded = (pattern: string): string =>
  pattern.replace(/\{\{(\w+)\}\}/g, (_, name: string) => variables[name]!);

export const endsWritten = (...written: string[]): string[] => written.flatMap((pattern) => patternEnds(expanded(pattern)));

export const endsBut = (rule: { end?: string }, own: string[]): string[] => {
  const ends = patternEnds(rule.end!);
  expect(ends).toEqual(expect.arrayContaining(own));
  return ends.filter((end) => !own.includes(end));
};
