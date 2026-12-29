import type { AST as ESTreeAST, Rule } from "eslint";
import YAML from "yaml";
import { buildGrammarTopics, includedIn, type GrammarFormatResult } from "../../../../definitions/src/grammarFormat.ts";
import { GrammarTopicsError, type GrammarProblem } from "../../../../definitions/src/grammarFields.ts";
import { withCalledGroups } from "../../../../definitions/src/grammarVariables.ts";
import { writeOutEveryGroup } from "../../../textmate-grammar-tree/src/grammar/utils/selfCallingGroups.ts";
import {
  includesUnder,
  PATTERN_KEYS,
  UnreadGrammarError,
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
  copyOf?: string;
  built?: Record<string, any>;
  includes: string[];
  isEndLast: boolean;
}

class UnbuiltTopicsError extends UnreadGrammarError {
  readonly problems: readonly GrammarProblem[];

  constructor({ message, problems }: GrammarTopicsError) {
    super(message);
    this.problems = problems;
  }
}

const builtTopics = new WeakMap<GrammarIndex, GrammarFormatResult | UnbuiltTopicsError>();

function tryTopicsOf(index: GrammarIndex): GrammarFormatResult | UnbuiltTopicsError {
  let topics = builtTopics.get(index);
  if (!topics) {
    try {
      topics = buildTopics(index);
    } catch (error) {
      if (!(error instanceof GrammarTopicsError)) throw error;
      topics = new UnbuiltTopicsError(error);
    }
    builtTopics.set(index, topics);
  }
  return topics;
}

export function topicProblems(index: GrammarIndex): readonly GrammarProblem[] {
  const topics = tryTopicsOf(index);
  return topics instanceof UnbuiltTopicsError ? topics.problems : [];
}

function topicsOf(index: GrammarIndex): GrammarFormatResult {
  const topics = tryTopicsOf(index);
  if (topics instanceof UnbuiltTopicsError) throw topics;
  return topics;
}

function readYaml(file: string, text: string): unknown {
  try {
    return YAML.parse(text);
  } catch (error) {
    throw new UnreadGrammarError(`could not parse the grammar source ${file}: ${(error as Error).message}`);
  }
}

function buildTopics(index: GrammarIndex): GrammarFormatResult {
  const { documents, luauFile } = index.grammar;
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
  const luauLists = old
    .filter(({ file }) => file === luauFile)
    .flatMap(({ variables }) => [...variables].flatMap(([name, pair]) => (isSequence(pair.value) ? [name] : [])));
  return buildGrammarTopics(
    documents.filter((document) => document.isTopic).map(({ file, text }) => ({ file, source: readYaml(file, text) })),
    {
      variables: merged("variables"),
      repository: merged("repository"),
      luauLists: new Set(luauLists),
      fileOf: (section, name) => fileOf.get(`${section}/${name}`)!,
    },
  );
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
  return writeOutEveryGroup(withCalledGroups(pattern, topicsOf(index).calledGroups), levels);
}

interface OriginalReader {
  old: (original: YAMLMapping) => string[];
  topic: (built: Record<string, any> | undefined) => string[];
}

function variantIncludes(mapping: YAMLMapping, index: GrammarIndex, read: OriginalReader): string[] {
  const variantOf = getStringValue(mapping, "variantOf")?.value ?? "";
  const original = index.grammar.rules.get(variantOf)?.value ?? null;
  if (!isMapping(original)) return [];
  const includes = isInTopic(index, "rules", variantOf) ? read.topic(topicsOf(index).repository[variantOf]) : read.old(original);
  const replaced = new Map<string, string>();
  const replace = findPair(mapping, "replace");
  if (replace && isMapping(replace.value)) {
    for (const pair of replace.value.pairs) {
      const from = scalarKey(pair);
      if (from && isScalar(pair.value) && typeof pair.value.value === "string") replaced.set(from, pair.value.value);
    }
  }
  return includes.map((name) => replaced.get(name) ?? name);
}

function listedIncludes(mapping: YAMLMapping, index: GrammarIndex): string[] {
  const pair = findPair(mapping, "patterns");
  if (!pair) {
    return variantIncludes(mapping, index, {
      old: (original) => listedIncludes(original, index),
      topic: (built) => includedIn(built?.["patterns"]),
    });
  }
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
    includes: listedIncludes(mapping, index),
    isEndLast: isEndLast(mapping),
  }));
};

const scalarOf = (owner: Owner, mappings: YAMLMapping[], key: PatternKey): YAMLScalar => {
  const written = mappings.map((mapping) => findPair(mapping, key) ?? (key === "end" ? findPair(mapping, "stopBefore") : undefined));
  const pair = written.find((each) => each !== undefined) ?? owner.pair!;
  return (isScalar(pair.value) ? pair.value : pair.key) as YAMLScalar;
};

const readBuilt = (built: Record<string, any>, owner: Owner, mapping: YAMLMapping, written: YAMLMapping[]): RuleReading => {
  const sites: RuleReading["sites"] = {};
  for (const key of PATTERN_KEYS) {
    const source = built[key];
    if (typeof source !== "string") continue;
    const scalar = scalarOf(owner, written, key);
    sites[key] = { owner, key, scalar, source, mapping, anchorLines: [scalar.loc.start.line], isTopic: true };
  }
  const isEndLast = built["applyEndPatternLast"] === true;
  return { owner, mapping, name: owner.name, sites, built, includes: includedIn(built["patterns"]), isEndLast };
};

const changesTo = (set: YAMLMapping, original: string): YAMLMapping[] => {
  const replace = findPair(set, "replace")?.value ?? null;
  const changes = isMapping(replace) ? findPair(replace, original)?.value : undefined;
  return changes && isMapping(changes) ? [changes] : [];
};

const copyReadings = (index: GrammarIndex, document: GrammarDocument): RuleReading[] => {
  const { copies, repository } = topicsOf(index);
  const sets = new Map(document.copySets.map(({ owner, mapping }) => [owner.name, { owner, mapping }]));
  return [...copies].flatMap(([name, { set, original }]) => {
    const { owner, mapping } = sets.get(set) ?? {};
    const copy = repository[name];
    if (!owner || !mapping || !copy) return [];
    const reading = readBuilt(copy, { ...owner, name, kind: "rule" }, mapping, [...changesTo(mapping, original), mapping]);
    return [{ ...reading, copyOf: original }];
  });
};

const topicReadings = (index: GrammarIndex, document: GrammarDocument): RuleReading[] => [
  ...document.ruleMappings.flatMap(({ owner, mapping }) => {
    const built = topicsOf(index).repository[owner.name];
    return built ? [readBuilt(built, owner, mapping, [mapping])] : [];
  }),
  ...copyReadings(index, document),
];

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

export const copyReadingsOf = (index: GrammarIndex): (RuleReading & { copyOf: string; built: Record<string, any> })[] =>
  ruleReadings(index).filter((reading): reading is RuleReading & { copyOf: string; built: Record<string, any> } => reading.copyOf !== undefined);

export const isAsOriginal = (index: GrammarIndex, { copyOf, built }: RuleReading, key: string): boolean =>
  copyOf !== undefined && built?.[key] === namedReading(index, copyOf)?.built?.[key];

export const readSites = (index: GrammarIndex): PatternSite[] =>
  ruleReadings(index).flatMap((reading) =>
    PATTERN_KEYS.flatMap((key) => (reading.sites[key] && !isAsOriginal(index, reading, key) ? [reading.sites[key]] : [])),
  );

const reachedByOld = (mapping: YAMLMapping, index: GrammarIndex): string[] => [
  ...includesUnder(mapping),
  ...variantIncludes(mapping, index, { old: includesUnder, topic: includedIn }),
];

export function rulesReachedFrom(index: GrammarIndex, name: string): string[] {
  const pair = index.grammar.rules.get(name);
  if (pair && !isInTopic(index, "rules", name)) {
    return isMapping(pair.value) ? reachedByOld(pair.value, index) : [];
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
