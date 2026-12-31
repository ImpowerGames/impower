import type { Rule } from "eslint";
import { getGrammarIndex } from "../utils/grammar-index.ts";
import { copyReadingsOf, isSwitch, readingsByName, writtenOut, type RuleReading } from "../utils/rule-readings.ts";
import {
  isScalar,
  isSequence,
  scalarKey,
  type YAMLNode,
  type YAMLPair,
} from "../utils/yaml-ast.ts";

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

function computeEffectivelyZeroWidth(
  rules: ReadonlyMap<string, RuleReading>,
): Set<string> {
  const zw = new Set<string>();
  for (const [name, { sites }] of rules) {
    if (sites.match && isUnconditionallyZeroWidth(writtenOut(sites.match.source, 1))) zw.add(name);
  }
  for (let pass = 0; pass < rules.size + 1; pass++) {
    let changed = false;
    for (const [name, reading] of rules) {
      if (zw.has(name) || !isSwitch(reading)) continue;
      if (reading.includes.some((inc) => zw.has(inc))) {
        zw.add(name);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return zw;
}

const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow zero-width-matchable rules from being included in any `patterns:` list (direct or transitive via a Switch).",
    },
    schema: [],
    messages: {
      zeroWidthInPatterns:
        "Rule `{{target}}` is zero-width-matchable and cannot be included in a `patterns:` list — it would wedge the parser's dispatch loop with no progress. Use `ExtraWhitespace` / `RequiredWhitespace` / `Whitespace` (all `{{WS}}+`) inside `patterns:`; reserve zero-width rules for the text a pattern hands to a rule (`{{#Rule}}`). See GRAMMAR.md §12.",
    },
  },
  create(context) {
    let effectivelyZW: Set<string> | null = null;

    const reported = new Set<string>();

    const report = (node: YAMLNode, target: string) =>
      context.report({ loc: node.loc, messageId: "zeroWidthInPatterns", data: { target } });

    const setOf = (pair: YAMLPair): string | undefined => {
      const { copySets } = getGrammarIndex(context);
      return copySets.find(({ mapping }) => mapping.range[0] <= pair.range[0] && pair.range[1] <= mapping.range[1])?.owner.name;
    };

    function ensureComputed(): void {
      if (effectivelyZW !== null) return;
      effectivelyZW = computeEffectivelyZeroWidth(readingsByName(getGrammarIndex(context)));
    }

    return {
      YAMLPair(node: unknown) {
        const pair = node as YAMLPair;
        if (scalarKey(pair) !== "patterns") return;
        const seq = pair.value;
        if (!isSequence(seq)) return;
        ensureComputed();
        if (!effectivelyZW || effectivelyZW.size === 0) return;
        for (const entry of seq.entries) {
          if (!isScalar(entry) || !effectivelyZW.has(String(entry.value))) continue;
          reported.add(`${setOf(pair)}/${entry.value}`);
          report(entry, String(entry.value));
        }
      },
      "Program:exit"() {
        const index = getGrammarIndex(context);
        if (index.copySets.length === 0) return;
        ensureComputed();
        for (const { owner, copyOf, includes } of copyReadingsOf(index)) {
          const before = readingsByName(index).get(copyOf)?.includes ?? [];
          for (const name of includes) {
            const original = readingsByName(index).get(name)?.copyOf ?? name;
            const key = `${owner.name}/${name}`;
            if (!effectivelyZW!.has(name) || reported.has(key)) continue;
            if (before.some((each) => effectivelyZW!.has(each) && (each === name || each === original))) continue;
            reported.add(key);
            report(owner.pair.key ?? owner.pair, name);
          }
        }
      },
    };
  },
};

export default rule;
