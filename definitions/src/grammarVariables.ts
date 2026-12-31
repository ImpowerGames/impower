// The original code is licensed under the MIT License
// Copyright (c) Microsoft Corporation
// All rights reserved.

export interface TmGrammar {
  patterns?: unknown[];
  repository?: Record<string, unknown>;
}

export const resolveVariables = (variables: Record<string, string>): Record<string, string> => {
  const rawPatterns = { ...variables };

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
        `Variable substitution failed to converge after ${MAX_PASSES} passes. ` +
          `Likely circular reference among: ${unresolved.join(", ")}.`,
      );
    }
  }

  for (const [name, value] of Object.entries(rawPatterns)) {
    const stray = value.match(TOKEN_REGEX);
    if (stray) {
      throw new Error(
        `Variable "${name}" references undefined variable(s): ${stray.join(", ")}`,
      );
    }
  }

  return rawPatterns;
};

export function checkNoZeroWidthInPatterns(grammar: TmGrammar): void {
  const repo = grammar.repository ?? {};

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
