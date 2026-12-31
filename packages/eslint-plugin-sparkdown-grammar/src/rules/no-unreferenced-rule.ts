import { replacementsIn } from "../../../../definitions/src/grammarCopies.ts";
import { includedIn } from "../../../../definitions/src/grammarFormat.ts";
import { defineFindingRule, type Finding } from "../utils/finding.ts";
import { copyReadingsOf, topicsOf } from "../utils/rule-readings.ts";
import { findPair, stringsUnder, valueOf } from "../utils/yaml-ast.ts";
import { getGrammarIndex, markedComment } from "../utils/grammar-index.ts";

export const REFERENCED_FROM = "referenced-from:";

export default defineFindingRule(
  {
    type: "suggestion",
    docs: {
      description:
        "Disallow rules that nothing reaches from the top-level `patterns:`.",
    },
    messages: {
      unreachable: `Rule \`{{name}}\` is not reachable from the top-level \`patterns:\`, so it never matches. Remove it, name it where it belongs, or, if TypeScript reads it by name, say where with a \`# referenced-from:\` comment above it. See GRAMMAR.md §7.`,
    },
  },
  (context) => {
    const index = getGrammarIndex(context);
    const { root, repository } = topicsOf(index);
    const queue = [...includedIn(root["patterns"]), root["luauFile"]?.rule];
    for (const document of index.grammar.documents) {
      for (const [name, pair] of document.rules) {
        if (markedComment(document, [pair.loc.start.line], REFERENCED_FROM)) {
          queue.push(name);
        }
      }
    }
    const reached = new Set<string>();
    while (queue.length > 0) {
      const name = queue.pop()!;
      if (reached.has(name)) continue;
      reached.add(name);
      queue.push(...includedIn(repository[name]));
    }
    for (const document of index.grammar.documents) {
      const sets = document.root ? findPair(document.root, "variants") : undefined;
      const named = stringsUnder(document.root).flatMap((text) => Array.from(text.matchAll(/#(\w+)/g), ([, name]) => name!));
      for (const name of [...named, ...replacementsIn(valueOf(sets?.value ?? null))]) {
        if (!repository[name]) reached.add(name);
      }
    }
    const findings: Finding[] = [];
    for (const [name, pair] of index.rules) {
      if (reached.has(name)) continue;
      findings.push({
        loc: pair.key?.loc ?? pair.loc,
        messageId: "unreachable",
        data: { name },
      });
    }
    for (const { owner, name } of copyReadingsOf(index)) {
      if (reached.has(name)) continue;
      findings.push({ loc: owner.pair.key?.loc ?? owner.pair.loc, messageId: "unreachable", data: { name } });
    }
    return findings;
  },
);
