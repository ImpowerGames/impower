import type { AST as ESTreeAST, Rule } from "eslint";

export interface Finding {
  loc: ESTreeAST.SourceLocation;
  messageId: string;
  data?: Record<string, string>;
}

export const defineFindingRule = (
  meta: Rule.RuleMetaData,
  find: (context: Rule.RuleContext) => Finding[],
): Rule.RuleModule => ({
  meta: { ...meta, schema: [] },
  create: (context) => ({
    "Program:exit"() {
      find(context).forEach((finding) => context.report(finding));
    },
  }),
});
