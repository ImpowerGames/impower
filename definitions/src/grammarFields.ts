import type { PatternReader } from "./grammarExpansion.ts";
import { fieldPattern, optionsOf, PatternError, type PatternNode } from "./grammarPattern.ts";

export type GrammarSection = "variables" | "repository";

export type TopicSection = GrammarSection | "variants";

export interface OldGrammar {
  variables: Record<string, string | string[]>;
  repository: Record<string, Record<string, any>>;
  luauLists: ReadonlySet<string>;
  fileOf: (section: GrammarSection, name: string) => string;
}

export interface WordList {
  words: string[];
}

export type VariableValue = string | string[] | WordList;

export interface CopyOrigin {
  set: string;
  original: string;
}

export interface SourceRule extends PatternReader {
  name: string;
  file: string;
  fields: Record<string, unknown>;
  copyOf?: CopyOrigin;
}

export const PATTERN_FIELDS = ["match", "begin", "end", "stopBefore"];

export const PLAIN_FIELDS = [
  "tag",
  "name",
  "contentName",
  "contentTag",
  "brackets",
  "openedBy",
  "closedBy",
  "color",
  "emit",
  "applyEndPatternLast",
  "node",
];

const OLD_FIELDS: Record<string, string> = {
  captures: "write `{{#Rule}}` or `(?<#Rule>…)` in the pattern",
  beginCaptures: "write `{{#Rule}}` or `(?<#Rule>…)` in `begin`",
  endCaptures: "write `{{#Rule}}` or `(?<#Rule>…)` in `end`",
  include: "write the rule's bare name in a `patterns` list",
  variantOf: "make the copy with a set under `variants:`",
};

const hasPattern = ({ fields }: SourceRule): boolean => fields["match"] !== undefined || fields["begin"] !== undefined;

export const isBare = (rule: SourceRule): boolean =>
  !hasPattern(rule) && (rule.fields["patterns"] === undefined || rule.fields["tag"] !== undefined || rule.fields["name"] !== undefined);

export const isGroup = (rule: SourceRule): boolean => !hasPattern(rule) && !isBare(rule);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export const isWordList = (value: VariableValue): value is WordList => isRecord(value);

export const quoted = (names: Iterable<string>) => [...names].map((name) => `\`${name}\``).join(", ");

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string");

export interface GrammarPlace {
  file: string;
  section?: TopicSection;
  name?: string;
  copiedBy?: string;
}

export interface GrammarProblem extends GrammarPlace {
  text: string;
}

const KIND = { variables: "variable", repository: "rule", variants: "set" };

const placeText = ({ file, section, name }: GrammarPlace): string => (section ? `${file}: ${KIND[section]} \`${name}\`` : file);

export class GrammarTopicsError extends Error {
  readonly problems: readonly GrammarProblem[];

  constructor(problems: readonly GrammarProblem[]) {
    const list = problems.map(({ text }) => `  - ${text}`).join("\n");
    super(`Grammar build: ${problems.length} problem(s) in the topic files:\n${list}`);
    this.problems = problems;
  }
}

export class GrammarProblems {
  private readonly found: GrammarProblem[] = [];

  add(where: GrammarPlace, message: string) {
    this.found.push({ ...where, text: `${placeText(where)} ${message}` });
  }

  collect(where: GrammarPlace, run: () => void) {
    try {
      run();
    } catch (error) {
      if (!(error instanceof PatternError)) throw error;
      this.add(where, error.message);
    }
  }

  throwIfAny() {
    if (this.found.length > 0) throw new GrammarTopicsError(this.found);
  }
}

export const inField = <T>(key: string, run: () => T): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof PatternError) throw new PatternError(`(\`${key}\`) ${error.message}`);
    throw error;
  }
};

export const readVariable = (name: string, value: unknown): VariableValue => {
  if (typeof value === "string" || isStringList(value)) return value;
  if (!isRecord(value) || Object.keys(value).join() !== "words" || !isStringList(value["words"])) {
    throw new PatternError("must be a pattern, a list of alternatives or `words: [a, b]`");
  }
  const odd = value["words"].filter((word) => !/^[\p{L}\p{N}_-]+$/u.test(word));
  if (odd.length > 0) {
    throw new PatternError(`lists ${quoted(odd)} under \`words:\`, which holds whole words only; write \`${name}\` as a list of alternatives`);
  }
  return { words: value["words"] };
};

const readPatternField = (value: unknown): PatternNode => {
  if (typeof value === "string" || isStringList(value)) return fieldPattern(value);
  throw new PatternError("must be a pattern or a list of alternatives; put quotes around a pattern that starts with `{`");
};

const readPatternsList = (value: unknown): string[] => {
  if (!Array.isArray(value)) throw new PatternError("must be a list of rule names");
  return value.map((item) => {
    if (isRecord(item) && typeof item["include"] === "string") {
      const name = item["include"].replace(/^#/, "");
      throw new PatternError(`has \`include: "${item["include"]}"\`; write the bare name, \`${name}\``);
    }
    if (typeof item !== "string") {
      throw new PatternError("holds a rule written on the spot; give it a name in `repository` and list the name");
    }
    if (item.startsWith("#")) {
      throw new PatternError(`lists \`${item}\`; a name in a list has no \`#\`, so write \`${item.slice(1)}\``);
    }
    return item;
  });
};

const STOPS_ELSEWHERE =
  "holds a place where the rule stops without its closer; keep the closer in `end` and write that place in `stopBefore`, without the look-ahead";

const ESCAPE_OR_CLASS = /\\[^]|\[(?:\\[^]|[^\]\\])*\]/g;

const INNERMOST_GROUP = /\((\?=)?[^()]*\)/g;

const hasStopAmongAlternatives = (end: string): boolean => {
  let text = end.replace(ESCAPE_OR_CLASS, "x");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(INNERMOST_GROUP, (_, ahead) => (ahead ? "$" : "x"));
  }
  const alternatives = text.split("|");
  return alternatives.length > 1 && alternatives.includes("$");
};

const checkEnd = (node: PatternNode) => {
  for (const option of optionsOf(node)) {
    const isAhead = option.type === "look" && option.kind === "?=";
    if (isAhead || (option.type === "text" && option.text === "$")) throw new PatternError(STOPS_ELSEWHERE);
  }
};

export const readFields = (raw: Record<string, unknown>): Record<string, unknown> => {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Object.hasOwn(OLD_FIELDS, key)) {
      throw new PatternError(`has \`${key}\`, which the new format does not use; ${OLD_FIELDS[key]}`);
    }
    if (!PATTERN_FIELDS.includes(key) && !PLAIN_FIELDS.includes(key) && key !== "patterns") {
      throw new PatternError(`has an unknown field \`${key}\``);
    }
    fields[key] = inField(key, () => {
      if (value === null) return null;
      if (key === "patterns") return readPatternsList(value);
      if (!PATTERN_FIELDS.includes(key)) return value;
      if (key === "end" && typeof value === "string" && hasStopAmongAlternatives(value)) throw new PatternError(STOPS_ELSEWHERE);
      const pattern = readPatternField(value);
      if (key === "end") checkEnd(pattern);
      return pattern;
    });
  }
  return fields;
};
