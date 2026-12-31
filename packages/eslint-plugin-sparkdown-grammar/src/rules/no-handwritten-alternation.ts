import type { Rule } from "eslint";
import { getGrammarIndex, type PatternSite } from "../utils/grammar-index.ts";
import { scanRegex } from "../utils/regex-scan.ts";
import { isScalar, isSequence, rangeInScalar, type YAMLSequence } from "../utils/yaml-ast.ts";

const WORD = /^[a-zA-Z_]\w*$/;

const MIN_WORDS = 3;

const wordsOf = (list: YAMLSequence): string[] =>
  list.entries.flatMap((entry) => (isScalar(entry) && WORD.test(String(entry.value)) ? [String(entry.value)] : []));

const alternationBars = (source: string): number[] => {
  const bars: number[] = [];
  let isInReaders = false;
  for (const { text, index, inCharClass } of scanRegex(source)) {
    if (inCharClass) continue;
    if (text === "(?<") isInReaders = true;
    else if (text === ">") isInReaders = false;
    else if (text === "|" && !isInReaders) bars.push(index);
  }
  return bars;
};

const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Flag alternatives written with `|` and lists that hold only words.",
    },
    schema: [],
    messages: {
      bar: "`{{source}}` separates alternatives with `|`. Write them as a list with `-`, one per line, in the field or in a variable. See GRAMMAR.md §1.4.",
      wordsOnly:
        "This list holds only words ({{words}}). Write it as a variable with `words:`, which adds the edges of a name around them. See GRAMMAR.md §1.4.",
    },
  },
  create(context) {
    const reportBars = ({ scalar, source }: PatternSite) => {
      const [bar] = alternationBars(source);
      if (bar === undefined) return;
      context.report({ loc: rangeInScalar(context, scalar, bar, 1), messageId: "bar", data: { source } });
    };
    return {
      "Program:exit"() {
        const { patternSites } = getGrammarIndex(context);
        patternSites.forEach(reportBars);
        for (const list of new Set(patternSites.map(({ scalar }) => scalar.parent))) {
          if (!list || !isSequence(list)) continue;
          const words = wordsOf(list);
          if (words.length < MIN_WORDS || words.length < list.entries.length) continue;
          context.report({ loc: list.loc, messageId: "wordsOnly", data: { words: words.join(", ") } });
        }
      },
    };
  },
};

export default rule;
