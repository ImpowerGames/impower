import { isAtRuleState } from "../../constants/selectorStates";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { selectorRefusalAt } from "../../utils/selectorRefusal";
import type { DerivedTable, NodeView, StatementValidator } from "../contracts";
import { sameJson } from "../inputTables";
import { statementReader } from "../viewReader";

export const AT_RULE_CODES = {
  "query-list": "at-rule-query-list",
  escape: "at-rule-escape",
  list: "at-rule-list",
} as const;

export const BREAKPOINTS: DerivedTable<"", Record<string, number>> = {
  name: "breakpoints",
  compute: (_, read) => read.entry("config", "ui")?.breakpoints ?? {},
  equal: sameJson,
};

export const AT_RULE_LISTS: StatementValidator<NodeView> = {
  name: "at-rule-lists",
  items: { nodes: ["SelectorStateName"] },
  check(node, read) {
    const state = node.text();
    if (!isAtRuleState(state)) return [];
    const text = statementReader(node);
    const breakpoints = read.get(BREAKPOINTS, "");
    const player = selectorRefusalAt(node, text, "attribute", breakpoints);
    const refusal = player ?? selectorRefusalAt(node, text, "media", breakpoints);
    if (!refusal || refusal.kind === "game-wide") return [];
    const consequence = player ? "this block never applies" : "the screen preview drops this block";
    const value =
      refusal.kind === "query-list"
        ? `\`@${state}\` lists queries with a comma beside a selector or state, so ${consequence}.\n> Nest the blocks, as in \`(@${state} (…), (…)) { (@hovered) { … } }\`, or write each query as its own key`
        : refusal.kind === "escape"
          ? `\`@${state}\` sits beside a selector or state in a key with a backslash ${refusal.where}, which a block header does not read as an escape, so ${consequence}.\n> Nest the blocks, as in \`(@${state} …) { (@hovered) { … } }\`, or write the key without that backslash`
          : `\`@${state}\` is not on every selector of this comma list, so ${consequence}.\n> Write each selector of the list as its own key`;
    return [
      {
        kind: "diagnostic",
        from: refusal.from,
        to: refusal.to,
        code: refusal.kind === "query-list" || refusal.kind === "escape" ? AT_RULE_CODES[refusal.kind] : AT_RULE_CODES.list,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value },
      },
    ];
  },
};
