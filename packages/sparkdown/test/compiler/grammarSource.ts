import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import type { PatternNode } from "../../../../definitions/src/grammarPattern";
import { grammarFilesIn, mergeGrammarFiles, readGrammarTopics } from "../../../../definitions/src/grammarSource";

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

export function withoutDivertStop(end: string): string {
  const arrow = "(?=[^\\S\\n\\r]*[-][>])";
  const at = end.indexOf(arrow);
  const start = end.lastIndexOf("|(?:(?<=", at);
  if (at < 0 || start < 0 || end.includes(arrow, at + 1)) throw new Error("the rule has no single stop before a divert");
  return end.slice(0, start) + end.slice(at + arrow.length);
}

const endsIn = (node: PatternNode): string[] => {
  if (node.type === "options") return node.options.flatMap(endsIn);
  if (node.type === "look" && node.kind === "?=" && node.content.type === "options") {
    return node.content.options.flatMap((content) => endsIn({ ...node, content }));
  }
  return [JSON.stringify(node)];
};

export const patternEnds = (pattern: string): string[] => endsIn(JSON.parse(patternForm(pattern))).sort();
