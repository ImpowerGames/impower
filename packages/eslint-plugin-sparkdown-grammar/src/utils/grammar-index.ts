import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Linter, type Rule } from "eslint";
import yml from "eslint-plugin-yml";
import {
  findPair,
  isMapping,
  isScalar,
  isSequence,
  scalarKey,
  type YAMLMapping,
  type YAMLNode,
  type YAMLPair,
  type YAMLScalar,
} from "./yaml-ast.ts";
import { plainGroupsWrittenOut, regexGroups, type RegexGroup } from "./regex-scan.ts";

export const PATTERN_KEYS = ["match", "begin", "end"] as const;
export type PatternKey = (typeof PATTERN_KEYS)[number];

const WRITTEN_PATTERN_KEYS = [...PATTERN_KEYS, "stopBefore"] as const;

export interface Owner {
  name: string;
  kind: "rule" | "variable" | "set";
  pair: YAMLPair;
}

export interface PatternSite {
  owner: Owner;
  key: (typeof WRITTEN_PATTERN_KEYS)[number] | "value" | "entry";
  scalar: YAMLScalar;
  source: string;
  anchorLines: number[];
}

export interface GrammarDocument {
  file: string;
  text: string;
  root: YAMLMapping | null;
  rules: Map<string, YAMLPair>;
  variables: Map<string, YAMLPair>;
  ruleMappings: { owner: Owner; mapping: YAMLMapping }[];
  copySets: { owner: Owner; mapping: YAMLMapping }[];
  patternSites: PatternSite[];
  commentBlockAbove(line: number): string[];
}

export interface GrammarIndex extends GrammarDocument {
  grammar: {
    documents: GrammarDocument[];
    rules: Map<string, YAMLPair>;
    variables: Map<string, YAMLPair>;
    patternSites: PatternSite[];
  };
}

export function grammarFiles(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => join(folder, name));
}

export class UnreadGrammarError extends Error {}

const cache = new WeakMap<object, GrammarIndex>();
const companions = new Map<string, { text: string; document: GrammarDocument }>();

function companionDocument(file: string): GrammarDocument {
  const text = readFileSync(file, "utf8");
  const cached = companions.get(file);
  if (cached?.text === text) return cached.document;
  let document: GrammarDocument | null = null;
  const capture: Rule.RuleModule = {
    create(context) {
      return {
        "Program:exit"() {
          document = buildIndex(context.sourceCode, file);
        },
      };
    },
  };
  const filename = "companion.yaml";
  const messages = new Linter({ configType: "flat" }).verify(
    text,
    [
      ...(yml.configs["flat/base"] as Linter.Config[]),
      {
        files: [filename],
        plugins: { companion: { rules: { capture } } },
        rules: { "companion/capture": "error" },
      },
    ],
    filename,
  );
  const fatal = messages.find((m) => m.fatal);
  if (fatal || document === null) {
    throw new UnreadGrammarError(`could not parse the grammar source ${file}: ${fatal?.message}`);
  }
  companions.set(file, { text, document });
  return document;
}

export function getGrammarIndex(context: Rule.RuleContext): GrammarIndex {
  const sourceCode = context.sourceCode;
  const cached = cache.get(sourceCode);
  if (cached) return cached;
  const self = resolve(context.cwd, context.physicalFilename);
  const local = buildIndex(sourceCode, self);
  const files = new Set([...grammarFiles(dirname(self)), self]);
  const documents = [...files].map((file) => (file === self ? local : companionDocument(file)));
  const index: GrammarIndex = {
    ...local,
    grammar: {
      documents,
      rules: new Map(documents.flatMap((d) => [...d.rules])),
      variables: new Map(documents.flatMap((d) => [...d.variables])),
      patternSites: documents.flatMap((d) => d.patternSites),
    },
  };
  cache.set(sourceCode, index);
  return index;
}

function documentRoot(ast: unknown): YAMLMapping | null {
  const program = ast as { body?: { content: YAMLNode | null }[] };
  const content = program.body?.[0]?.content ?? null;
  return isMapping(content) ? content : null;
}

function buildIndex(sourceCode: Rule.RuleContext["sourceCode"], file: string): GrammarDocument {
  const root = documentRoot(sourceCode.ast);
  const lines = sourceCode.lines;
  const rules = new Map<string, YAMLPair>();
  const variables = new Map<string, YAMLPair>();
  const ruleMappings: GrammarDocument["ruleMappings"] = [];
  const copySets: GrammarDocument["copySets"] = [];
  const patternSites: PatternSite[] = [];

  const commentLines = new Map<number, string>();
  for (const comment of sourceCode.getAllComments()) {
    const line = comment.loc?.start.line;
    if (line === undefined) continue;
    const before = (lines[line - 1] ?? "").slice(0, comment.loc!.start.column);
    if (before.trim() !== "") continue;
    commentLines.set(line, comment.value.replace(/^\s/, ""));
  }

  const commentBlockAbove = (line: number): string[] => {
    const block: string[] = [];
    for (let l = line - 1; l >= 1; l--) {
      const text = commentLines.get(l);
      if (text === undefined) break;
      block.unshift(text);
    }
    return block;
  };

  const addPatterns = (owner: Owner, mapping: YAMLMapping): void => {
    const around = [mapping, ...(mapping.parent?.type === "YAMLPair" ? [mapping.parent] : []), owner.pair];
    for (const key of WRITTEN_PATTERN_KEYS) {
      const pair = findPair(mapping, key);
      if (!pair) continue;
      for (const scalar of isSequence(pair.value) ? pair.value.entries : [pair.value]) {
        if (!isScalar(scalar) || typeof scalar.value !== "string") continue;
        const anchors = [scalar, pair, ...around].map(({ loc }) => loc.start.line);
        patternSites.push({ owner, key, scalar, source: scalar.value, anchorLines: [...new Set(anchors)] });
      }
    }
  };

  const addVariable = (owner: Owner, pair: YAMLPair): void => {
    const add = (key: "value" | "entry", scalar: YAMLNode | null, lines: number[]) => {
      if (!isScalar(scalar) || typeof scalar.value !== "string") return;
      patternSites.push({ owner, key, scalar, source: scalar.value, anchorLines: [...new Set(lines)] });
    };
    const line = pair.loc.start.line;
    const ownerLine = owner.pair.loc.start.line;
    if (isSequence(pair.value)) {
      for (const entry of pair.value.entries) add("entry", entry, [entry?.loc.start.line ?? line, line, ownerLine]);
    } else add("value", pair.value, [line, ownerLine]);
  };

  const pairsUnder = (mapping: YAMLMapping | null, key: string): YAMLPair[] => {
    const { value } = (mapping && findPair(mapping, key)) ?? {};
    return value && isMapping(value) ? value.pairs : [];
  };

  for (const pair of pairsUnder(root, "variables")) {
    const name = scalarKey(pair);
    if (!name) continue;
    variables.set(name, pair);
    addVariable({ name, kind: "variable", pair }, pair);
  }
  for (const pair of pairsUnder(root, "repository")) {
    const name = scalarKey(pair);
    if (!name || !isMapping(pair.value)) continue;
    const owner: Owner = { name, kind: "rule", pair };
    rules.set(name, pair);
    ruleMappings.push({ owner, mapping: pair.value });
    addPatterns(owner, pair.value);
  }
  for (const pair of pairsUnder(root, "variants")) {
    const name = scalarKey(pair);
    if (!name || !isMapping(pair.value)) continue;
    const owner: Owner = { name, kind: "set", pair };
    copySets.push({ owner, mapping: pair.value });
    addPatterns(owner, pair.value);
    for (const changed of pairsUnder(pair.value, "with")) addVariable(owner, changed);
    for (const { value } of pairsUnder(pair.value, "replace")) if (isMapping(value)) addPatterns(owner, value);
  }

  return {
    file: basename(file),
    text: sourceCode.text,
    root,
    rules,
    variables,
    ruleMappings,
    copySets,
    patternSites,
    commentBlockAbove,
  };
}

export function groupsAsWritten({ source }: PatternSite): RegexGroup[] {
  const groups = regexGroups(source);
  for (const group of groups) {
    if (group.kind === "capture") group.kind = "non-capturing";
    group.text = plainGroupsWrittenOut(group.text);
  }
  return groups;
}

export function markedComment(
  index: GrammarDocument,
  lines: number[],
  marker: string,
): string[] | null {
  for (const line of lines) {
    const block = index.commentBlockAbove(line);
    const at = block.findIndex((text) => text.startsWith(marker));
    if (at >= 0) return block.slice(at);
  }
  return null;
}
