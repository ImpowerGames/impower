import { defineFindingRule, type Finding } from "../utils/finding.ts";
import { findPair } from "../utils/yaml-ast.ts";
import { getGrammarIndex } from "../utils/grammar-index.ts";
import { copyReadingsOf, isAsOriginal, topicProblems } from "../utils/rule-readings.ts";

export default defineFindingRule(
  {
    type: "problem",
    docs: {
      description:
        "Require `tag` and `name` to appear together on grammar rules.",
    },
    messages: {
      missingName: `Rule has \`tag\` but no \`name\`. VS Code highlighting needs the TextMate scope name too. See GRAMMAR.md §8.`,
      missingTag: `Rule has \`name\` but no \`tag\`. CodeMirror highlighting needs the Lezer tag too. See GRAMMAR.md §8.`,
    },
  },
  (context) => {
    const findings: Finding[] = [];
    const index = getGrammarIndex(context);
    for (const { mapping } of index.ruleMappings) {
      const tagPair = findPair(mapping, "tag");
      const namePair = findPair(mapping, "name");
      if (tagPair && !namePair) {
        findings.push({ loc: tagPair.loc, messageId: "missingName" });
      } else if (namePair && !tagPair) {
        findings.push({ loc: namePair.loc, messageId: "missingTag" });
      }
    }
    const copies = index.copySets.length > 0 && topicProblems(index).length === 0 ? copyReadingsOf(index) : [];
    for (const reading of copies) {
      const [hasTag, hasName] = ["tag", "name"].map((key) => reading.built[key] !== undefined);
      if (hasTag === hasName || ["tag", "name"].every((key) => isAsOriginal(index, reading, key))) continue;
      const { pair } = reading.owner;
      findings.push({ loc: pair.key?.loc ?? pair.loc, messageId: hasTag ? "missingName" : "missingTag" });
    }
    return findings;
  },
);
