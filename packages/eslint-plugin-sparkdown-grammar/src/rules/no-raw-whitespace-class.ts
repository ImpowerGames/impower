import type { Rule } from "eslint";
import { getGrammarIndex } from "../utils/grammar-index.ts";
import { rangeInScalar } from "../utils/yaml-ast.ts";
import { scanRegex } from "../utils/regex-scan.ts";

const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow top-level `\\s` in grammar regexes; use `{{WS}}` (or the appropriate variable) instead.",
    },
    schema: [],
    messages: {
      rawWhitespace:
        "`\\s` crosses newlines. Use `{{WS}}` (or the appropriate whitespace variable). See GRAMMAR.md §12.",
    },
  },
  create(context) {
    return {
      "Program:exit"() {
        for (const { source, scalar } of getGrammarIndex(context).patternSites) {
          for (const { text, inCharClass, index } of scanRegex(source)) {
            if (text !== "\\s" || inCharClass) continue;
            context.report({ loc: rangeInScalar(context, scalar, index, 2), messageId: "rawWhitespace" });
          }
        }
      },
    };
  },
};

export default rule;
