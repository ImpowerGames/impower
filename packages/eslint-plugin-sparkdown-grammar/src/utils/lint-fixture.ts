import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Linter } from "eslint";
import yml from "eslint-plugin-yml";
import plugin, { GRAMMAR_FILES, GRAMMAR_FOLDER } from "../index.ts";

export const RECOMMENDED = (plugin.configs["recommended"] as { rules: Linter.RulesRecord }).rules;

const FIXTURE = join(dirname(GRAMMAR_FOLDER), "fixture", "topic.yaml");

export const grammarFile = (name: string): string => join(GRAMMAR_FOLDER, `${name}.yaml`);

export const readGrammarFile = (name: string): string => readFileSync(grammarFile(name), "utf8").replaceAll("\r", "");

export function lintRules(source: string, rules: Linter.RulesRecord, file = FIXTURE): Linter.LintMessage[] {
  const linter = new Linter({ configType: "flat", cwd: dirname(file) });
  const messages = linter.verify(
    source,
    [
      ...(yml.configs["flat/base"] as Linter.Config[]),
      {
        files: [basename(file)],
        plugins: { "sparkdown-grammar": plugin as never },
        linterOptions: {
          reportUnusedDisableDirectives: Object.keys(RECOMMENDED).every((rule) => rule in rules),
        },
        rules,
      },
    ],
    file,
  );
  const fatal = messages.find((m) => m.fatal);
  if (fatal) throw new Error(`fixture did not parse: ${fatal.message}`);
  return messages;
}

export const lintRule = (source: string, rule: string, file?: string): Linter.LintMessage[] => {
  const ruleId = `sparkdown-grammar/${rule}`;
  return lintRules(source, { [ruleId]: "error" }, file).filter((message) => message.ruleId === ruleId);
};

export const lintGrammar = (rule: string): string[] =>
  GRAMMAR_FILES.flatMap((file) => lintRule(readFileSync(file, "utf8"), rule, file).map((m) => m.message));

export function grammar(parts: { variables?: string; repository?: string }): string {
  const section = (name: string, text: string | undefined) =>
    text === undefined ? "" : `${name}:\n${text.replace(/^(?=.)/gm, "  ")}\n`;
  return section("variables", parts.variables) + section("repository", parts.repository);
}
