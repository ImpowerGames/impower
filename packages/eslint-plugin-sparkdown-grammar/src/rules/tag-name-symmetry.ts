import { BASELINE_NOTE, defineBaselinedRule, type Finding } from "../utils/baseline.ts";
import { findPair } from "../utils/yaml-ast.ts";
import { getGrammarIndex } from "../utils/grammar-index.ts";
import { copyReadingsOf, isAsOriginal, topicProblems } from "../utils/rule-readings.ts";

const { rule, find } = defineBaselinedRule(
  {
    type: "problem",
    docs: {
      description:
        "Require `tag` and `name` to appear together on grammar rules.",
    },
    messages: {
      missingName: `Rule has \`tag\` but no \`name\`. VS Code highlighting needs the TextMate scope name too. See GRAMMAR.md §8.${BASELINE_NOTE}`,
      missingTag: `Rule has \`name\` but no \`tag\`. CodeMirror highlighting needs the Lezer tag too. See GRAMMAR.md §8.${BASELINE_NOTE}`,
    },
  },
  (context) => {
    const findings: Finding[] = [];
    const index = getGrammarIndex(context);
    for (const { owner, mapping } of index.ruleMappings) {
      const tagPair = findPair(mapping, "tag");
      const namePair = findPair(mapping, "name");
      if (tagPair && !namePair) {
        findings.push({ owner: owner.id, loc: tagPair.loc, messageId: "missingName" });
      } else if (namePair && !tagPair) {
        findings.push({ owner: owner.id, loc: namePair.loc, messageId: "missingTag" });
      }
    }
    const copies = index.copySets.length > 0 && topicProblems(index).length === 0 ? copyReadingsOf(index) : [];
    for (const reading of copies) {
      const [hasTag, hasName] = ["tag", "name"].map((key) => reading.built[key] !== undefined);
      if (hasTag === hasName || ["tag", "name"].every((key) => isAsOriginal(index, reading, key))) continue;
      const { id, pair } = reading.owner;
      findings.push({ owner: id, loc: pair!.key?.loc ?? pair!.loc, messageId: hasTag ? "missingName" : "missingTag" });
    }
    return findings;
  },
);

export { find };
export default rule;
