import type { AST as ESTreeAST, Rule } from "eslint";
import { buildGrammarTopics, includedIn, type GrammarFormatResult } from "../../../../definitions/src/grammarFormat.ts";
import { withCalledGroups } from "../../../../definitions/src/grammarVariables.ts";
import { writeOutCalls } from "../../../textmate-grammar-tree/src/grammar/utils/selfCallingGroups.ts";
import {
  includesUnder,
  PATTERN_KEYS,
  type GrammarDocument,
  type GrammarIndex,
  type Owner,
  type PatternKey,
  type PatternSite,
} from "./grammar-index.ts";
import {
  findPair,
  getStringValue,
  isMapping,
  isScalar,
  isSequence,
  rangeInScalar,
  scalarKey,
  valueOf,
  type YAMLMapping,
  type YAMLScalar,
} from "./yaml-ast.ts";

export interface RuleReading {
  owner: Owner;
  mapping: YAMLMapping;
  name: string;
  sites: Partial<Record<PatternKey, PatternSite>>;
  includes: string[];
  isEndLast: boolean;
}

type Rules = GrammarIndex["grammar"]["rules"];

const builtTopics = new WeakMap<GrammarIndex, GrammarFormatResult>();

function topicsOf(index: GrammarIndex): GrammarFormatResult {
  let built = builtTopics.get(index);
  if (!built) {
    const { documents } = index.grammar;
    const old = documents.filter((document) => !document.isTopic);
    const fileOf = new Map<string, string>();
    const merged = (section: "variables" | "repository") =>
      Object.fromEntries(
        old.flatMap((document) => {
          const entries = [...(section === "variables" ? document.variables : document.rules)];
          return entries.map(([name, pair]) => {
            fileOf.set(`${section}/${name}`, document.file);
            return [name, valueOf(pair.value)];
          });
        }),
      ) as Record<string, any>;
    built = buildGrammarTopics(
      documents.filter((document) => document.isTopic).map(({ file, root }) => ({ file, source: valueOf(root) ?? {} })),
      {
        variables: merged("variables"),
        repository: merged("repository"),
        luauLists: new Set(),
        fileOf: (section, name) => fileOf.get(`${section}/${name}`)!,
      },
    );
    builtTopics.set(index, built);
  }
  return built;
}

const wordList = (words: unknown[]): string => `\\b(?:${words.map((word) => word ?? "").join("|")})\\b`;

const isInTopic = (index: GrammarIndex, section: "variables" | "rules", name: string): boolean =>
  index.grammar.documents.some((document) => document.isTopic && document[section].has(name));

export function variableText(index: GrammarIndex, name: string): string | null {
  const pair = index.grammar.variables.get(name);
  if (!pair) return null;
  const value = isInTopic(index, "variables", name) ? topicsOf(index).variables[name] : valueOf(pair.value);
  if (Array.isArray(value)) return wordList(value);
  return typeof value === "string" ? value : null;
}

const TOKEN = /\{\{([A-Za-z0-9_]+)\}\}/g;

export function resolveVariables(
  index: GrammarIndex,
  source: string,
  keepBeat: boolean,
  seen: ReadonlySet<string> = new Set(),
): string {
  return source.replace(TOKEN, (whole, name: string) => {
    if ((keepBeat && name === "BEAT") || seen.has(name)) return whole;
    const text = variableText(index, name);
    return text === null ? whole : resolveVariables(index, text, keepBeat, new Set([...seen, name]));
  });
}

export function writtenOut(index: GrammarIndex, pattern: string, levels: number): string {
  if (!pattern.includes("\\g<")) return pattern;
  return writeOutCalls(withCalledGroups(pattern, topicsOf(index).calledGroups), levels);
}

function variantIncludes(mapping: YAMLMapping, rules: Rules, read: (original: YAMLMapping) => string[]): string[] {
  const original = rules.get(getStringValue(mapping, "variantOf")?.value ?? "")?.value ?? null;
  if (!isMapping(original)) return [];
  const replaced = new Map<string, string>();
  const replace = findPair(mapping, "replace");
  if (replace && isMapping(replace.value)) {
    for (const pair of replace.value.pairs) {
      const from = scalarKey(pair);
      if (from && isScalar(pair.value) && typeof pair.value.value === "string") replaced.set(from, pair.value.value);
    }
  }
  return read(original).map((name) => replaced.get(name) ?? name);
}

function listedIncludes(mapping: YAMLMapping, rules: Rules): string[] {
  const pair = findPair(mapping, "patterns");
  if (!pair) return variantIncludes(mapping, rules, (original) => listedIncludes(original, rules));
  if (!isSequence(pair.value)) return [];
  return pair.value.entries.map((entry) => {
    const target = isMapping(entry) ? getStringValue(entry, "include")?.value : undefined;
    return target?.startsWith("#") ? target.slice(1) : "";
  });
}

const isEndLast = (mapping: YAMLMapping): boolean => {
  const pair = findPair(mapping, "applyEndPatternLast");
  return !!pair && isScalar(pair.value) && pair.value.value === true;
};

const oldReadings = (index: GrammarIndex, document: GrammarDocument): RuleReading[] => {
  const byMapping = new Map<YAMLMapping, RuleReading["sites"]>();
  for (const site of document.patternSites) {
    if (!site.mapping) continue;
    const sites = byMapping.get(site.mapping) ?? {};
    sites[site.key as PatternKey] = site;
    byMapping.set(site.mapping, sites);
  }
  return document.ruleMappings.map(({ owner, mapping }) => ({
    owner,
    mapping,
    name: `${owner.name}${owner.pair?.value !== mapping ? " (inline rule)" : ""}`,
    sites: byMapping.get(mapping) ?? {},
    includes: listedIncludes(mapping, index.grammar.rules),
    isEndLast: isEndLast(mapping),
  }));
};

const scalarOf = (mapping: YAMLMapping, key: PatternKey): YAMLScalar => {
  const pair = findPair(mapping, key) ?? findPair(mapping, "stopBefore")!;
  return (isScalar(pair.value) ? pair.value : pair.key) as YAMLScalar;
};

const topicReadings = (index: GrammarIndex, document: GrammarDocument): RuleReading[] =>
  document.ruleMappings.flatMap(({ owner, mapping }) => {
    const built = topicsOf(index).repository[owner.name];
    if (!built) return [];
    const sites: RuleReading["sites"] = {};
    for (const key of PATTERN_KEYS) {
      const source = built[key];
      if (typeof source !== "string") continue;
      const scalar = scalarOf(mapping, key);
      sites[key] = { owner, key, scalar, source, mapping, anchorLines: [scalar.loc.start.line], isTopic: true };
    }
    return [{ owner, mapping, name: owner.name, sites, includes: includedIn(built["patterns"]), isEndLast: isEndLast(mapping) }];
  });

const readingsOf = new WeakMap<GrammarDocument, WeakMap<GrammarIndex, RuleReading[]>>();

export function ruleReadings(index: GrammarIndex, document: GrammarDocument = index): RuleReading[] {
  let byIndex = readingsOf.get(document);
  if (!byIndex) readingsOf.set(document, (byIndex = new WeakMap()));
  let readings = byIndex.get(index);
  if (!readings) {
    readings = document.isTopic ? topicReadings(index, document) : oldReadings(index, document);
    byIndex.set(index, readings);
  }
  return readings;
}

const namedReadings = new WeakMap<GrammarIndex, Map<string, RuleReading>>();

export function namedReading(index: GrammarIndex, name: string): RuleReading | undefined {
  let named = namedReadings.get(index);
  if (!named) {
    const readings = index.grammar.documents.flatMap((document) => ruleReadings(index, document));
    named = new Map(readings.filter((reading) => reading.name === reading.owner.name).map((reading) => [reading.name, reading]));
    namedReadings.set(index, named);
  }
  return named.get(name);
}

export const isSwitch = ({ sites, mapping }: RuleReading): boolean =>
  Object.keys(sites).length === 0 && !findPair(mapping, "variantOf");

export const readSites = (index: GrammarIndex): PatternSite[] =>
  ruleReadings(index).flatMap(({ sites }) => PATTERN_KEYS.flatMap((key) => sites[key] ?? []));

const reachedByOld = (mapping: YAMLMapping, rules: Rules): string[] => [
  ...includesUnder(mapping),
  ...variantIncludes(mapping, rules, includesUnder),
];

export function rulesReachedFrom(index: GrammarIndex, name: string): string[] {
  const pair = index.grammar.rules.get(name);
  if (pair && !isInTopic(index, "rules", name)) {
    return isMapping(pair.value) ? reachedByOld(pair.value, index.grammar.rules) : [];
  }
  if (!index.grammar.documents.some((document) => document.isTopic)) return [];
  return includedIn(topicsOf(index).repository[name]);
}

export const hasBuiltRule = (index: GrammarIndex, name: string): boolean =>
  !isInTopic(index, "rules", name) || topicsOf(index).repository[name] !== undefined;

export function rangeInSite(
  context: Rule.RuleContext,
  site: PatternSite,
  offset: number,
  length: number,
): ESTreeAST.SourceLocation {
  return site.source === site.scalar.value ? rangeInScalar(context, site.scalar, offset, length) : site.scalar.loc;
}
