import type { Rule } from "eslint";
import { getGrammarIndex } from "../utils/grammar-index.ts";
import { copyReadingsOf, isSwitch, namedReading, resolveVariables, ruleReadings, writtenOut, type RuleReading } from "../utils/rule-readings.ts";
import {
  getStringValue,
  isMapping,
  isScalar,
  isSequence,
  scalarKey,
  type YAMLNode,
  type YAMLPair,
  type YAMLScalar,
  type YAMLSequence,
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
  rules: Map<string, RuleReading>,
  textOf: (pattern: string) => string,
): Set<string> {
  const zw = new Set<string>();
  for (const [name, { sites }] of rules) {
    if (sites.match && isUnconditionallyZeroWidth(textOf(sites.match.source))) zw.add(name);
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

const includedNames = (list: YAMLSequence, isTopic: boolean): { name: string; node: YAMLScalar }[] =>
  list.entries.flatMap((entry) => {
    if (isTopic) return isScalar(entry) && typeof entry.value === "string" ? [{ name: entry.value, node: entry }] : [];
    const include = isMapping(entry) ? getStringValue(entry, "include") : undefined;
    return include?.value.startsWith("#") ? [{ name: include.value.slice(1), node: include.node }] : [];
  });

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
        "Rule `{{target}}` is zero-width-matchable and cannot be included in a `patterns:` list — it would wedge the parser's dispatch loop with no progress. Use `ExtraWhitespace` / `RequiredWhitespace` / `Whitespace` (all `{{WS}}+`) inside `patterns:`; reserve zero-width rules for capture targets. See GRAMMAR.md §12.",
    },
  },
  create(context) {
    let effectivelyZW: Set<string> | null = null;

    const reported = new Set<string>();

    const report = (node: YAMLNode, target: string) =>
      context.report({ loc: node.loc, messageId: "zeroWidthInPatterns", data: { target } });

    const setOf = (pair: YAMLPair): string | undefined => {
      const { copySets } = getGrammarIndex(context);
      return copySets.find(({ mapping }) => mapping.range[0] <= pair.range[0] && pair.range[1] <= mapping.range[1])?.owner.id;
    };

    function ensureComputed(): void {
      if (effectivelyZW !== null) return;
      const index = getGrammarIndex(context);
      const readings = index.grammar.documents.flatMap((document) => ruleReadings(index, document));
      effectivelyZW = computeEffectivelyZeroWidth(
        new Map(
          readings
            .filter(({ owner, name }) => owner.kind === "rule" && name === owner.name)
            .map((reading) => [reading.name, reading]),
        ),
        (pattern) => writtenOut(index, resolveVariables(index, pattern, false), 1),
      );
    }

    const isCaptureHandlerPatterns = (pair: YAMLPair): boolean => {
      let cur: YAMLNode | null = pair.parent;
      while (cur) {
        if (cur.type === "YAMLPair") {
          const key = scalarKey(cur as YAMLPair);
          if (
            key === "captures" ||
            key === "beginCaptures" ||
            key === "endCaptures"
          ) {
            return true;
          }
          if (
            key === "repository" ||
            key === "patterns" ||
            key === "rules"
          ) {
            return false;
          }
        }
        cur = cur.parent;
      }
      return false;
    };

    return {
      YAMLPair(node: unknown) {
        const pair = node as YAMLPair;
        if (scalarKey(pair) !== "patterns") return;
        const seq = pair.value;
        if (!isSequence(seq)) return;
        if (isCaptureHandlerPatterns(pair)) return;
        ensureComputed();
        if (!effectivelyZW || effectivelyZW.size === 0) return;
        for (const { name, node } of includedNames(seq, getGrammarIndex(context).isTopic)) {
          if (!effectivelyZW.has(name)) continue;
          reported.add(`${setOf(pair)}/${name}`);
          report(node, name);
        }
      },
      "Program:exit"() {
        const index = getGrammarIndex(context);
        if (index.copySets.length === 0) return;
        ensureComputed();
        for (const { owner, copyOf, includes } of copyReadingsOf(index)) {
          const before = namedReading(index, copyOf)?.includes ?? [];
          for (const name of includes) {
            const original = namedReading(index, name)?.copyOf ?? name;
            const key = `${owner.id}/${name}`;
            if (!effectivelyZW!.has(name) || reported.has(key)) continue;
            if (before.some((each) => effectivelyZW!.has(each) && (each === name || each === original))) continue;
            reported.add(key);
            report(owner.pair!.key ?? owner.pair!, name);
          }
        }
      },
    };
  },
};

export default rule;
