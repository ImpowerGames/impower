import type { AST as ESTreeAST, Rule } from "eslint";
import YAML from "yaml";
import { buildGrammarTopics, includedIn, type GrammarFormatResult } from "../../../../definitions/src/grammarFormat.ts";
import { GrammarTopicsError, type GrammarProblem } from "../../../../definitions/src/grammarFields.ts";
import { writeOutEveryGroup } from "../../../textmate-grammar-tree/src/grammar/utils/selfCallingGroups.ts";
import {
  PATTERN_KEYS,
  UnreadGrammarError,
  type GrammarDocument,
  type GrammarIndex,
  type Owner,
  type PatternKey,
} from "./grammar-index.ts";
import { findPair, isMapping, isScalar, rangeInScalar, type YAMLMapping, type YAMLScalar } from "./yaml-ast.ts";

export interface BuiltPattern {
  key: PatternKey;
  scalar: YAMLScalar;
  source: string;
}

export interface RuleReading {
  owner: Owner;
  name: string;
  mapping: YAMLMapping;
  sites: Partial<Record<PatternKey, BuiltPattern>>;
  copyOf?: string;
  built: Record<string, any>;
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

function readYaml(file: string, text: string): unknown {
  try {
    return YAML.parse(text);
  } catch (error) {
    throw new UnreadGrammarError(`could not parse the grammar source ${file}: ${(error as Error).message}`);
  }
}

const builtTopics = new WeakMap<GrammarIndex, GrammarFormatResult | UnbuiltTopicsError>();

function tryTopicsOf(index: GrammarIndex): GrammarFormatResult | UnbuiltTopicsError {
  let topics = builtTopics.get(index);
  if (!topics) {
    const files = index.grammar.documents.map(({ file, text }) => ({ file, source: readYaml(file, text) }));
    try {
      topics = buildGrammarTopics(files);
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

export function topicsOf(index: GrammarIndex): GrammarFormatResult {
  const topics = tryTopicsOf(index);
  if (topics instanceof UnbuiltTopicsError) throw topics;
  return topics;
}

export const writtenOut = (pattern: string, levels: number): string =>
  pattern.includes("\\g<") ? writeOutEveryGroup(pattern, levels) : pattern;

const scalarOf = (owner: Owner, mappings: YAMLMapping[], key: PatternKey): YAMLScalar => {
  const written = mappings.map((mapping) => findPair(mapping, key) ?? (key === "end" ? findPair(mapping, "stopBefore") : undefined));
  const pair = written.find((each) => each !== undefined) ?? owner.pair;
  return (isScalar(pair.value) ? pair.value : pair.key) as YAMLScalar;
};

const readBuilt = (
  built: Record<string, any>,
  owner: Owner,
  name: string,
  mapping: YAMLMapping,
  written: YAMLMapping[],
): RuleReading => {
  const sites: RuleReading["sites"] = {};
  for (const key of PATTERN_KEYS) {
    const source = built[key];
    if (typeof source === "string") sites[key] = { key, scalar: scalarOf(owner, written, key), source };
  }
  const isEndLast = built["applyEndPatternLast"] === true;
  return { owner, name, mapping, sites, built, includes: includedIn(built["patterns"]), isEndLast };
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
    return [{ ...readBuilt(copy, owner, name, mapping, [...changesTo(mapping, original), mapping]), copyOf: original }];
  });
};

const readingsOf = new WeakMap<GrammarDocument, WeakMap<GrammarIndex, RuleReading[]>>();

export function ruleReadings(index: GrammarIndex, document: GrammarDocument = index): RuleReading[] {
  let byIndex = readingsOf.get(document);
  if (!byIndex) readingsOf.set(document, (byIndex = new WeakMap()));
  let readings = byIndex.get(index);
  if (!readings) {
    const { repository } = topicsOf(index);
    const written = document.ruleMappings.flatMap(({ owner, mapping }) => {
      const built = repository[owner.name];
      return built ? [readBuilt(built, owner, owner.name, mapping, [mapping])] : [];
    });
    readings = [...written, ...copyReadings(index, document)];
    byIndex.set(index, readings);
  }
  return readings;
}

const namedReadings = new WeakMap<GrammarIndex, Map<string, RuleReading>>();

export function readingsByName(index: GrammarIndex): ReadonlyMap<string, RuleReading> {
  let named = namedReadings.get(index);
  if (!named) {
    const readings = index.grammar.documents.flatMap((document) => ruleReadings(index, document));
    named = new Map(readings.map((reading) => [reading.name, reading]));
    namedReadings.set(index, named);
  }
  return named;
}

export const isSwitch = ({ sites }: RuleReading): boolean => Object.keys(sites).length === 0;

export const copyReadingsOf = (index: GrammarIndex): (RuleReading & { copyOf: string })[] =>
  ruleReadings(index).filter((reading): reading is RuleReading & { copyOf: string } => reading.copyOf !== undefined);

export const isAsOriginal = (index: GrammarIndex, { copyOf, built }: RuleReading, key: string): boolean =>
  copyOf !== undefined && built[key] === readingsByName(index).get(copyOf)?.built[key];

export const readSites = (index: GrammarIndex): (BuiltPattern & { name: string })[] =>
  ruleReadings(index).flatMap((reading) =>
    PATTERN_KEYS.flatMap((key) => {
      const site = reading.sites[key];
      return site && !isAsOriginal(index, reading, key) ? [{ ...site, name: reading.name }] : [];
    }),
  );

export function rangeInSite(
  context: Rule.RuleContext,
  { scalar }: BuiltPattern,
  read: string,
  offset: number,
  length: number,
): ESTreeAST.SourceLocation {
  return read === scalar.value ? rangeInScalar(context, scalar, offset, length) : scalar.loc;
}
