import type { NodeRule, NodeView } from "../contracts";
import { DIRECTIVE_SYNTAX } from "./directiveSyntax";
import { MORPH_CLAUSE_FORM } from "./morphClauseForm";
import { STRAY_CLAUSES } from "./strayClauses";
import { UNNAMED_CLEAR } from "./unnamedClear";
import { USING_LINE_FORM } from "./usingLineForm";

export const DIRECTIVE_FORM_RULES: readonly NodeRule[] = [
  DIRECTIVE_SYNTAX,
  MORPH_CLAUSE_FORM,
  STRAY_CLAUSES,
  UNNAMED_CLEAR,
  USING_LINE_FORM,
];

export const directiveIsWellFormed = (node: NodeView): boolean =>
  DIRECTIVE_FORM_RULES.every((rule) => rule.check(node).length === 0);
