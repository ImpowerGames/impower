// The original code is licensed under the MIT License
// Copyright (c) Microsoft Corporation
// All rights reserved.

export type VariableReplacer = [RegExp, string];

declare interface MapLike<T> {
  [s: string]: T;
}

declare interface TmGrammarRuleName {
  name: string;
}

declare interface TmGrammarRule {
  name?: string;
}
declare interface TmGrammarMatchRule extends TmGrammarRule {
  match: string;
  captures: MapLike<TmGrammarRuleName>;
}
declare interface TmGrammarBeginEndRule extends TmGrammarRule {
  contentName?: string;
  begin: string;
  end: string;
  beginCaptures?: MapLike<TmGrammarRuleName>;
  endCaptures?: MapLike<TmGrammarRuleName>;
  patterns: AnyTmGrammarRule[];
}
declare interface TmGrammarIncludeRule extends TmGrammarRule {
  include: string;
}
declare type AnyTmGrammarRule =
  | TmGrammarMatchRule
  | TmGrammarBeginEndRule
  | TmGrammarIncludeRule;
declare interface TmGrammarRepositoryPatterns {
  patterns: AnyTmGrammarRule[];
}
declare type TmGrammarRepositaryRule =
  | AnyTmGrammarRule
  | TmGrammarRepositoryPatterns;
export declare interface TmGrammar {
  name: string;
  scopeName: string;
  fileTypes: string[];
  uuid: string;
  variables: MapLike<string | string[]>;
  patterns?: AnyTmGrammarRule[];
  repository: MapLike<TmGrammarRepositaryRule>;
}

declare interface TmThemeSetting {
  scope: string;
  settings: { vsclassificationtype: string };
}
declare interface TmTheme {
  name: string;
  uuid: string;
  settings: TmThemeSetting[];
}

const wordList = (words: string[], boundary: "STORY_NAME" | "LUAU_NAME") =>
  `{{${boundary}_START}}(?:${words.join("|")}){{${boundary}_END}}`;

const CALL = /\\(?:g<([A-Za-z_][A-Za-z0-9_]*)>|[^])|\[(?:\\[^]|[^\]\\])*\]/g;

export const withCalledGroups = (pattern: string, calledGroups: ReadonlyMap<string, string>): string => {
  let text = pattern;
  for (const [, name] of pattern.matchAll(CALL)) {
    const definition = name === undefined ? undefined : calledGroups.get(name);
    if (definition && !text.includes(`(?<${name}>`)) text = withCalledGroups(text + definition, calledGroups);
  }
  return text;
};

export interface GrammarNames {
  luauLists?: ReadonlySet<string>;
  calledGroups?: ReadonlyMap<string, string>;
}

export const updateGrammarVariables = (
  grammar: TmGrammar,
  { luauLists, calledGroups = new Map() }: GrammarNames = {},
  scopeReplacementRules?: VariableReplacer[],
) => {
  const rawPatterns = resolveVariables(grammar.variables, luauLists);

  const variableReplacers: VariableReplacer[] = Object.entries(rawPatterns).map(
    ([name, value]) => [new RegExp(`{{${name}}}`, "gim"), value],
  );

  transformGrammarRepository(grammar, ["begin", "end", "match"], (pattern) =>
    withCalledGroups(replacePatternVariables(pattern, variableReplacers), calledGroups),
  );

  if (scopeReplacementRules) {
    transformGrammarRepository(grammar, ["name"], (pattern) =>
      replaceScopes(pattern, scopeReplacementRules),
    );
  }

  checkNoZeroWidthInPatterns(grammar);

  return grammar;
};

export const resolveVariables = (
  variables: MapLike<string | string[]> | undefined,
  luauLists: ReadonlySet<string> | undefined,
): Record<string, string> => {
  const rawPatterns: Record<string, string> = {};
  for (const variableName in variables) {
    const variable = variables[variableName];
    if (variable) {
      rawPatterns[variableName] = Array.isArray(variable)
        ? wordList(variable, luauLists?.has(variableName) ? "LUAU_NAME" : "STORY_NAME")
        : variable;
    }
  }

  const MAX_PASSES = 32;
  const TOKEN_REGEX = /{{([A-Za-z_][A-Za-z0-9_]*)}}/g;
  const isFullyResolved = (s: string) => !TOKEN_REGEX.test(s);

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false;
    for (const name of Object.keys(rawPatterns)) {
      const before = rawPatterns[name]!;
      const after = before.replace(TOKEN_REGEX, (whole, refName: string) => {
        const ref = rawPatterns[refName];
        return ref !== undefined && isFullyResolved(ref) ? ref : whole;
      });
      if (after !== before) {
        rawPatterns[name] = after;
        changed = true;
      }
    }
    if (!changed) break;
    if (pass === MAX_PASSES - 1) {
      const unresolved = Object.entries(rawPatterns)
        .filter(([, v]) => !isFullyResolved(v))
        .map(([k]) => k);
      throw new Error(
        `Grammar variable substitution failed to converge after ${MAX_PASSES} passes. ` +
          `Likely circular reference among: ${unresolved.join(", ")}.`,
      );
    }
  }

  for (const [name, value] of Object.entries(rawPatterns)) {
    const stray = value.match(TOKEN_REGEX);
    if (stray) {
      throw new Error(
        `Grammar variable "${name}" references undefined variable(s): ${stray.join(", ")}`,
      );
    }
  }

  for (const [name, value] of Object.entries(rawPatterns)) {
    const captures = countCapturingGroups(value);
    const isUnderscoreWrapped = name.startsWith("_") && name.endsWith("_");
    if (captures > 0 && !isUnderscoreWrapped) {
      throw new Error(
        `Grammar variable "${name}" contains ${captures} capturing group(s) but its name isn't wrapped in underscores. ` +
          `Either change the capture(s) to non-capturing (\`(?:...)\`) or rename to \`_${name}_\` ` +
          `to signal at every use site that the variable adds capture indices to the host rule. ` +
          `See GRAMMAR.md §7.4.`,
      );
    }
    if (captures === 0 && isUnderscoreWrapped) {
      throw new Error(
        `Grammar variable "${name}" is underscore-wrapped (which signals "contains capture groups") ` +
          `but its resolved value has no capturing groups. Rename to drop the underscores. ` +
          `See GRAMMAR.md §7.4.`,
      );
    }
  }

  return rawPatterns;
};

function checkNoZeroWidthInPatterns(grammar: TmGrammar): void {
  const repo = (grammar.repository ?? {}) as Record<string, unknown>;

  const zeroWidthMatches = new Set<string>();
  for (const [name, rule] of Object.entries(repo)) {
    if (!rule || typeof rule !== "object") continue;
    const match = (rule as { match?: unknown }).match;
    if (typeof match !== "string") continue;
    if (isUnconditionallyZeroWidth(match)) zeroWidthMatches.add(name);
  }

  const effectivelyZeroWidth = new Set(zeroWidthMatches);
  const isSwitchOnly = (rule: Record<string, unknown>): boolean =>
    Array.isArray(rule["patterns"]) &&
    typeof rule["match"] !== "string" &&
    typeof rule["begin"] !== "string" &&
    typeof rule["end"] !== "string";

  for (let pass = 0; pass < Object.keys(repo).length + 1; pass++) {
    let changed = false;
    for (const [name, rule] of Object.entries(repo)) {
      if (effectivelyZeroWidth.has(name)) continue;
      if (!rule || typeof rule !== "object") continue;
      const r = rule as Record<string, unknown>;
      if (!isSwitchOnly(r)) continue;
      const patterns = r["patterns"] as unknown[];
      const includesZW = patterns.some((entry) => {
        if (!entry || typeof entry !== "object") return false;
        const include = (entry as { include?: unknown }).include;
        if (typeof include !== "string" || !include.startsWith("#")) {
          return false;
        }
        return effectivelyZeroWidth.has(include.slice(1));
      });
      if (includesZW) {
        effectivelyZeroWidth.add(name);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const offenders: Array<{ host: string; offender: string }> = [];
  const visitPatterns = (host: string, patterns: unknown): void => {
    if (!Array.isArray(patterns)) return;
    for (const entry of patterns) {
      if (!entry || typeof entry !== "object") continue;
      const include = (entry as { include?: unknown }).include;
      if (typeof include === "string" && include.startsWith("#")) {
        const target = include.slice(1);
        if (effectivelyZeroWidth.has(target)) {
          offenders.push({ host, offender: target });
        }
      } else {
        visitNested(host, entry);
      }
    }
  };
  const visitNested = (host: string, rule: unknown): void => {
    if (!rule || typeof rule !== "object") return;
    const r = rule as Record<string, unknown>;
    if (Array.isArray(r["patterns"])) visitPatterns(host, r["patterns"]);
  };
  for (const [name, rule] of Object.entries(repo)) {
    if (!rule || typeof rule !== "object") continue;
    visitNested(name, rule);
  }
  if (Array.isArray(grammar.patterns)) {
    visitPatterns("<root>", grammar.patterns);
  }
  if (offenders.length > 0) {
    const summary = offenders
      .map((o) => `  - "${o.host}" includes zero-width "${o.offender}"`)
      .join("\n");
    throw new Error(
      `Grammar build: ${offenders.length} rule(s) include a zero-width-matchable rule in their \`patterns:\` list:\n${summary}\n\n` +
        `A zero-width-matchable rule (e.g. \`OptionalWhitespace\` with \`match: ({{WS}}*)\`) in a \`patterns:\` list causes the parser to loop with no progress. ` +
        `Use \`ExtraWhitespace\` / \`RequiredWhitespace\` / \`Whitespace\` (all use \`{{WS}}+\`) inside \`patterns:\`; reserve zero-width rules for capture targets. See GRAMMAR.md §12.`,
    );
  }
}

function isUnconditionallyZeroWidth(source: string): boolean {
  const PROBES = ["x", " ", "\n", "(", "1"];
  try {
    const re = new RegExp(source, "y");
    for (const probe of PROBES) {
      re.lastIndex = 0;
      const m = re.exec(probe);
      if (m !== null && m[0] === "" && re.lastIndex === 0) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

const replacePatternVariables = (
  pattern: string,
  variableReplacers: VariableReplacer[],
) => {
  let result = pattern;
  for (const [variableName, value] of variableReplacers) {
    result = result.replace(variableName, value);
  }
  return result;
};

function countCapturingGroups(pattern: string): number {
  let count = 0;
  let inCharClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "\\") {
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      const next = pattern[i + 1];
      if (next !== "?") {
        count++;
        continue;
      }
      const after = pattern[i + 2];
      if (after === ":" || after === "=" || after === "!") {
        continue;
      }
      if (after === "<") {
        const after2 = pattern[i + 3];
        if (after2 === "=" || after2 === "!") {
          continue;
        }
        count++;
        continue;
      }
      if (after === "P") {
        count++;
        continue;
      }
      count++;
    }
  }
  return count;
}

const replaceScopes = (
  pattern: string,
  scopeReplacementRules: VariableReplacer[],
) => {
  let result = pattern;
  for (const [variableName, value] of scopeReplacementRules) {
    result = result.replace(variableName, value);
  }
  return result;
};

const applyDefaultMatchToRule = (rule: any): void => {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return;
  const emitsScope =
    typeof rule["name"] === "string" ||
    typeof rule["tag"] === "string" ||
    (typeof rule["captures"] === "object" && rule["captures"] !== null);
  const hasMatchShape =
    typeof rule["match"] === "string" ||
    typeof rule["begin"] === "string" ||
    typeof rule["include"] === "string" ||
    Array.isArray(rule["patterns"]);
  if (emitsScope && !hasMatchShape) {
    rule["match"] = "(.+)";
  }
  if (Array.isArray(rule["patterns"])) {
    for (const child of rule["patterns"]) applyDefaultMatchToRule(child);
  }
};

export const applyDefaultMatch = (grammar: TmGrammar): void => {
  const repository = grammar.repository;
  if (repository) {
    for (const key of Object.keys(repository)) {
      applyDefaultMatchToRule(repository[key]);
    }
  }
  if (Array.isArray(grammar.patterns)) {
    for (const child of grammar.patterns) applyDefaultMatchToRule(child);
  }
};

const transformGrammarRepository = (
  grammar: TmGrammar,
  propertyNames: string[],
  transformProperty: (ruleProperty: string) => string,
  replaceScopes?: (ruleProperty: string) => string,
) => {
  const repository = grammar.repository;
  for (const key in repository) {
    const rule = repository[key];
    if (rule) {
      transformGrammarRule(rule, propertyNames, transformProperty);
    }
  }

  if (replaceScopes) {
    for (const key in repository) {
      const rule = repository[key];
      if (rule) {
        transformGrammarRule(rule, propertyNames, replaceScopes);
      }
    }
  }
};

const transformGrammarRule = (
  rule: Record<string, any>,
  propertyNames: string[],
  transformProperty: (ruleProperty: string) => string,
) => {
  for (const propertyName of propertyNames) {
    const value = rule?.[propertyName];
    if (typeof value === "string") {
      rule[propertyName] = transformProperty(value);
    }
  }

  for (const propertyName in rule) {
    const value = rule?.[propertyName];
    if (typeof value === "object") {
      transformGrammarRule(value, propertyNames, transformProperty);
    }
  }
};
