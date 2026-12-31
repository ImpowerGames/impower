import { defineFindingRule, type Finding } from "../utils/finding.ts";
import { getGrammarIndex, markedComment } from "../utils/grammar-index.ts";
import { REFERENCED_FROM } from "./no-unreferenced-rule.ts";

export default defineFindingRule(
  {
    type: "suggestion",
    docs: {
      description:
        "Disallow variables that no `{{NAME}}` reference expands.",
    },
    messages: {
      unused: `Variable \`{{name}}\` is never expanded by a \`{{{{name}}}}\` reference. Remove it, or, if TypeScript reads it from \`GRAMMAR_DEFINITION.variables\`, say where with a \`# referenced-from:\` comment above it. See GRAMMAR.md §7.`,
    },
  },
  (context) => {
    const index = getGrammarIndex(context);
    const used = new Set<string>();
    for (const site of index.grammar.patternSites) {
      for (const match of site.source.matchAll(/\{\{(\w+)\}\}/g)) {
        if (site.owner.kind === "variable" && site.owner.name === match[1]) continue;
        used.add(match[1]!);
      }
    }
    const findings: Finding[] = [];
    for (const [name, pair] of index.variables) {
      if (used.has(name)) continue;
      if (markedComment(index, [pair.loc.start.line], REFERENCED_FROM)) continue;
      findings.push({
        loc: pair.key?.loc ?? pair.loc,
        messageId: "unused",
        data: { name },
      });
    }
    return findings;
  },
);
