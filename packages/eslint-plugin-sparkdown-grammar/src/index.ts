import { fileURLToPath } from "node:url";
import { grammarFiles } from "./utils/grammar-index.ts";
import tagNameSymmetry from "./rules/tag-name-symmetry.ts";
import parseTagValid from "./rules/parse-tag-valid.ts";
import noRawWhitespaceClass from "./rules/no-raw-whitespace-class.ts";
import noHandwrittenAlternation from "./rules/no-handwritten-alternation.ts";
import noZeroWidthInPatterns from "./rules/no-zero-width-in-patterns.ts";
import noNewlineInLookaround from "./rules/no-newline-in-lookaround.ts";
import lookaroundNeedsRivalComment from "./rules/lookaround-needs-rival-comment.ts";
import noUnreferencedRule from "./rules/no-unreferenced-rule.ts";
import noUnreferencedVariable from "./rules/no-unreferenced-variable.ts";
import noRepeatedFragment from "./rules/no-repeated-fragment.ts";
import nameLongPatternParts from "./rules/name-long-pattern-parts.ts";
import scopedEndHasBailout from "./rules/scoped-end-has-bailout.ts";
import noLineCrossingClass from "./rules/no-line-crossing-class.ts";
import luauUnreadToken from "./rules/luau-unread-token.ts";
import luauForeignCloser from "./rules/luau-foreign-closer.ts";
import topicFileBuilds from "./rules/topic-file-builds.ts";
import { whereGrammarIsRead } from "./utils/unread-grammar.ts";

export const GRAMMAR_FOLDER = fileURLToPath(new URL("../../../definitions/yaml/grammar", import.meta.url));

export const GRAMMAR_FILES = grammarFiles(GRAMMAR_FOLDER);

const plugin = {
  meta: {
    name: "@impower/eslint-plugin-sparkdown-grammar",
    version: "0.0.1",
  },
  rules: whereGrammarIsRead({
    "tag-name-symmetry": tagNameSymmetry,
    "parse-tag-valid": parseTagValid,
    "no-raw-whitespace-class": noRawWhitespaceClass,
    "no-handwritten-alternation": noHandwrittenAlternation,
    "no-zero-width-in-patterns": noZeroWidthInPatterns,
    "no-newline-in-lookaround": noNewlineInLookaround,
    "lookaround-needs-rival-comment": lookaroundNeedsRivalComment,
    "no-unreferenced-rule": noUnreferencedRule,
    "no-unreferenced-variable": noUnreferencedVariable,
    "no-repeated-fragment": noRepeatedFragment,
    "name-long-pattern-parts": nameLongPatternParts,
    "scoped-end-has-bailout": scopedEndHasBailout,
    "no-line-crossing-class": noLineCrossingClass,
    "luau-unread-token": luauUnreadToken,
    "luau-foreign-closer": luauForeignCloser,
    "topic-file-builds": topicFileBuilds,
  }),
  configs: {} as Record<string, unknown>,
};

plugin.configs["recommended"] = {
  plugins: { "sparkdown-grammar": plugin },
  rules: {
    ...Object.fromEntries(Object.keys(plugin.rules).map((name) => [`sparkdown-grammar/${name}`, "error"])),
    "sparkdown-grammar/no-handwritten-alternation": "warn",
  },
};

export default plugin;
