import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect } from "vitest";
import { splitDefinitions } from "@impower/textmate-grammar-tree/src/grammar/utils/selfCallingGroups";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import type { PatternNode } from "../../../../definitions/src/grammarPattern";
import { grammarFilesIn, readGrammarFiles, readGrammarSource as readSource } from "../../../../definitions/src/grammarSource";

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

export const YAML_DIR = findUp(join("definitions", "yaml"));

export const GRAMMAR_SOURCE_PATHS = grammarFilesIn(YAML_DIR).map((file) => join(YAML_DIR, file));

const SOURCE = readSource(YAML_DIR);

export const readGrammarSource = (): any => structuredClone(SOURCE.grammar);

export const readTopicSources = () =>
  readGrammarFiles(YAML_DIR).map(({ source }) => source as Record<string, Record<string, unknown> | undefined>);

export const callingForm = (pattern: string): string => patternForm(splitDefinitions(pattern).rest);

const endsIn = (node: PatternNode): string[] => {
  if (node.type === "options") return node.options.flatMap(endsIn);
  if (node.type === "look" && node.kind === "?=" && node.content.type === "options") {
    return node.content.options.flatMap((content) => endsIn({ ...node, content }));
  }
  return [JSON.stringify(node)];
};

export const patternEndsInOrder = (pattern: string): string[] => endsIn(JSON.parse(callingForm(pattern)));

export const patternEnds = (pattern: string): string[] => patternEndsInOrder(pattern).sort();

export const expanded = (pattern: string): string =>
  pattern.replace(/\{\{(\w+)\}\}/g, (_, name: string) => `(?:${SOURCE.patternOf(name)})`);

export const endsWritten = (...written: string[]): string[] => written.flatMap((pattern) => patternEnds(expanded(pattern)));

export const endsBut = (rule: { end?: string }, own: string[]): string[] => {
  const ends = patternEnds(rule.end!);
  expect(ends).toEqual(expect.arrayContaining(own));
  return ends.filter((end) => !own.includes(end));
};
