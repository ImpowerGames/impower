import type { Rule } from "eslint";
import type { GrammarPlace } from "../../../../definitions/src/grammarFields.ts";
import { getGrammarIndex, type GrammarIndex } from "../utils/grammar-index.ts";
import { topicProblems } from "../utils/rule-readings.ts";
import { unreadReason } from "../utils/unread-grammar.ts";
import { findPair, isMapping } from "../utils/yaml-ast.ts";

const FILE_START = { line: 1, column: 0 };

const locOf = ({ root }: GrammarIndex, { section, name, copiedBy }: GrammarPlace) => {
  const entries = root && section ? findPair(root, copiedBy ? "variants" : section)?.value : undefined;
  const written = copiedBy ?? name;
  const pair = entries && isMapping(entries) && written !== undefined ? findPair(entries, written) : undefined;
  return pair?.key?.loc ?? { start: FILE_START, end: FILE_START };
};

const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Report what the grammar build refuses in this file, and a grammar source that could not be read. The rules that read built patterns stay silent until it is fixed.",
    },
    schema: [],
    messages: {
      refused: "The grammar build refuses this file: {{text}}. See GRAMMAR.md §1.4.",
      unread: "The grammar could not be read, so most of its rules did not run: {{reason}}",
    },
  },
  create(context) {
    return {
      "Program:exit"() {
        const reason = unreadReason(() => {
          const index = getGrammarIndex(context);
          for (const { text, ...place } of topicProblems(index)) {
            if (place.file !== index.file) continue;
            context.report({ loc: locOf(index, place), messageId: "refused", data: { text } });
          }
        });
        if (reason !== undefined) context.report({ loc: FILE_START, messageId: "unread", data: { reason } });
      },
    };
  },
};

export default rule;
