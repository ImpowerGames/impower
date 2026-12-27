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

const TOPIC_PATTERN_KEYS = [...PATTERN_KEYS, "stopBefore"] as const;

export interface Owner {
  id: string;
  name: string;
  kind: "rule" | "variable" | "patterns";
  pair?: YAMLPair;
}

export interface PatternSite {
  owner: Owner;
  key: (typeof TOPIC_PATTERN_KEYS)[number] | "value" | "entry";
  scalar: YAMLScalar;
  source: string;
  mapping?: YAMLMapping;
  anchorLines: number[];
  isTopic: boolean;
}

export interface GrammarDocument {
  file: string;
  isTopic: boolean;
  root: YAMLMapping | null;
  rules: Map<string, YAMLPair>;
  variables: Map<string, YAMLPair>;
  ruleMappings: { owner: Owner; mapping: YAMLMapping }[];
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

export interface GrammarSources {
  story?: string;
  luau?: string;
  topics?: string;
}

export const SETTINGS_KEY = "sparkdown-grammar";

export function grammarSources(context: Rule.RuleContext): GrammarSources {
  const settings = (context.settings?.[SETTINGS_KEY] ?? {}) as GrammarSources;
  const absolute = (file: string | undefined) =>
    file === undefined ? undefined : resolve(context.cwd, file);
  return {
    story: absolute(settings.story),
    luau: absolute(settings.luau),
    topics: absolute(settings.topics),
  };
}

export function topicFiles(folder: string | undefined): string[] {
  if (folder === undefined || !existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => join(folder, name));
}

export function currentFile(context: Rule.RuleContext): string {
  return resolve(context.cwd, context.physicalFilename);
}

const cache = new WeakMap<object, GrammarIndex>();
const companions = new Map<string, { text: string; document: GrammarDocument }>();

function companionDocument(file: string, isTopic: boolean): GrammarDocument {
  const text = readFileSync(file, "utf8");
  const cached = companions.get(file);
  if (cached?.text === text) return cached.document;
  let document: GrammarDocument | null = null;
  const capture: Rule.RuleModule = {
    create(context) {
      return {
        "Program:exit"() {
          document = buildIndex(context.sourceCode, file, isTopic);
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
    throw new Error(`could not parse the grammar source ${file}: ${fatal?.message}`);
  }
  companions.set(file, { text, document });
  return document;
}

export function getGrammarIndex(context: Rule.RuleContext): GrammarIndex {
  const sourceCode = context.sourceCode;
  const cached = cache.get(sourceCode);
  if (cached) return cached;
  const self = currentFile(context);
  const { story, luau, topics } = grammarSources(context);
  const isTopic = dirname(self) === topics;
  const local = buildIndex(sourceCode, self, isTopic);
  const files = new Set([story, luau, ...topicFiles(topics)].filter((file) => file !== undefined));
  if (isTopic) files.add(self);
  const documents = files.has(self)
    ? [...files].map((file) => (file === self ? local : companionDocument(file, dirname(file) === topics)))
    : [local];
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

function buildIndex(sourceCode: Rule.RuleContext["sourceCode"], file: string, isTopic: boolean): GrammarDocument {
  const root = documentRoot(sourceCode.ast);
  const lines = sourceCode.lines;
  const rules = new Map<string, YAMLPair>();
  const variables = new Map<string, YAMLPair>();
  const ruleMappings: { owner: Owner; mapping: YAMLMapping }[] = [];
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

  const dashLine = (node: { range: [number, number]; loc: YAMLScalar["loc"] }) => {
    const text = sourceCode.text;
    let i = node.range[0] - 1;
    while (i >= 0 && /\s/.test(text[i]!)) i--;
    if (text[i] !== "-") return node.loc.start.line;
    return sourceCode.getLocFromIndex(i).line;
  };

  const walkRule = (owner: Owner, mapping: YAMLMapping): void => {
    ruleMappings.push({ owner, mapping });
    const ownerLine = owner.pair?.loc.start.line;
    const inSequence = mapping.parent?.type === "YAMLSequence";
    for (const key of isTopic ? TOPIC_PATTERN_KEYS : PATTERN_KEYS) {
      const pair = findPair(mapping, key);
      if (!pair) continue;
      const entries = isTopic && isSequence(pair.value) ? pair.value.entries : [pair.value];
      for (const scalar of entries) {
        if (!isScalar(scalar) || typeof scalar.value !== "string") continue;
        const anchors = [scalar.loc.start.line, pair.loc.start.line, mapping.loc.start.line];
        if (inSequence) anchors.push(dashLine(mapping));
        if (ownerLine !== undefined) anchors.push(ownerLine);
        patternSites.push({
          owner,
          key,
          scalar,
          source: scalar.value,
          mapping,
          anchorLines: [...new Set(anchors)],
          isTopic,
        });
      }
    }
    walkNestedRules(owner, mapping);
  };

  const walkNestedRules = (owner: Owner, mapping: YAMLMapping): void => {
    for (const pair of mapping.pairs) {
      const key = scalarKey(pair);
      if (key === "patterns" && isSequence(pair.value)) {
        for (const entry of pair.value.entries) {
          if (isMapping(entry)) walkRule(owner, entry);
        }
      } else if (
        (key === "captures" ||
          key === "beginCaptures" ||
          key === "endCaptures") &&
        isMapping(pair.value)
      ) {
        for (const capture of pair.value.pairs) {
          if (isMapping(capture.value)) walkNestedRules(owner, capture.value);
        }
      }
    }
  };

  if (root) {
    const variablesPair = findPair(root, "variables");
    if (variablesPair && isMapping(variablesPair.value)) {
      for (const pair of variablesPair.value.pairs) {
        const name = scalarKey(pair);
        if (!name) continue;
        variables.set(name, pair);
        const owner: Owner = { id: `variables.${name}`, name, kind: "variable", pair };
        if (isScalar(pair.value) && typeof pair.value.value === "string") {
          patternSites.push({
            owner,
            key: "value",
            scalar: pair.value,
            source: pair.value.value,
            anchorLines: [pair.loc.start.line],
            isTopic,
          });
        } else if (isSequence(pair.value)) {
          for (const entry of pair.value.entries) {
            if (!isScalar(entry) || typeof entry.value !== "string") continue;
            patternSites.push({
              owner,
              key: "entry",
              scalar: entry,
              source: entry.value,
              anchorLines: [...new Set([entry.loc.start.line, pair.loc.start.line])],
              isTopic,
            });
          }
        }
      }
    }
    const repositoryPair = findPair(root, "repository");
    if (repositoryPair && isMapping(repositoryPair.value)) {
      for (const pair of repositoryPair.value.pairs) {
        const name = scalarKey(pair);
        if (!name || !isMapping(pair.value)) continue;
        rules.set(name, pair);
        walkRule(
          { id: `repository.${name}`, name, kind: "rule", pair },
          pair.value,
        );
      }
    }
    const patternsPair = findPair(root, "patterns");
    if (patternsPair && isSequence(patternsPair.value)) {
      const owner: Owner = { id: "patterns", name: "patterns", kind: "patterns" };
      for (const entry of patternsPair.value.entries) {
        if (isMapping(entry)) walkRule(owner, entry);
      }
    }
  }

  return {
    file: basename(file),
    isTopic,
    root,
    rules,
    variables,
    ruleMappings,
    patternSites,
    commentBlockAbove,
  };
}

export function groupsAsWritten(site: PatternSite): RegexGroup[] {
  const groups = regexGroups(site.source);
  if (!site.isTopic) return groups;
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

export function includesUnder(node: YAMLNode | null): string[] {
  const found: string[] = [];
  const walk = (n: YAMLNode | null): void => {
    if (!n) return;
    if (isMapping(n)) {
      for (const pair of n.pairs) {
        if (
          scalarKey(pair) === "include" &&
          isScalar(pair.value) &&
          typeof pair.value.value === "string"
        ) {
          if (pair.value.value.startsWith("#")) {
            found.push(pair.value.value.slice(1));
          }
        } else {
          walk(pair.value);
        }
      }
    } else if (isSequence(n)) {
      for (const entry of n.entries) walk(entry);
    }
  };
  walk(node);
  return found;
}
