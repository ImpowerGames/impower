import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { isAtRuleState } from "../../syntax/styleConstants";
import { selectorRefusalAt } from "../../syntax/styleSyntax";
import type { DerivedTable, NodeView, StatementValidator } from "../contracts";
import { sameJson } from "../inputTables";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { statementReader } from "../viewReader";
import diagnostics from "./atRuleLists.diagnostics.ts";

type Refusal = NonNullable<ReturnType<typeof selectorRefusalAt>>;

const ESCAPES = {
  " ": { player: diagnostics["at-rule-escape-before-space"], preview: diagnostics["at-rule-escape-before-space-in-preview"] },
  "\t": { player: diagnostics["at-rule-escape-before-tab"], preview: diagnostics["at-rule-escape-before-tab-in-preview"] },
  "\r": { player: diagnostics["at-rule-escape-before-line-break"], preview: diagnostics["at-rule-escape-before-line-break-in-preview"] },
  "\n": { player: diagnostics["at-rule-escape-before-line-break"], preview: diagnostics["at-rule-escape-before-line-break-in-preview"] },
  "\f": { player: diagnostics["at-rule-escape-before-form-feed"], preview: diagnostics["at-rule-escape-before-form-feed-in-preview"] },
} as const;

const isNamedEscape = (character: string): character is keyof typeof ESCAPES => Object.hasOwn(ESCAPES, character);

function refusalReport(refusal: Exclude<Refusal, { kind: "game-wide" }>, drops: "player" | "preview"): Reported {
  const { state } = refusal;
  const inPreview = drops === "preview";
  if (refusal.kind === "query-list") return report(diagnostics[inPreview ? "at-rule-query-list-in-preview" : "at-rule-query-list"], { state });
  if (refusal.kind !== "escape") return report(diagnostics[inPreview ? "at-rule-list-in-preview" : "at-rule-list"], { state });
  if (refusal.character === undefined) return report(diagnostics[inPreview ? "at-rule-escape-at-key-end-in-preview" : "at-rule-escape-at-key-end"], { state });
  const { character } = refusal;
  if (isNamedEscape(character)) return report(ESCAPES[character][drops], { state });
  return report(diagnostics[inPreview ? "at-rule-escape-in-preview" : "at-rule-escape"], { state, character });
}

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
    const player = selectorRefusalAt(node, text, { colorScheme: "attribute", breakpoints });
    const refusal = player ?? selectorRefusalAt(node, text, { colorScheme: "media", breakpoints });
    if (!refusal || refusal.kind === "game-wide") return [];
    return [validationDiagnostic(refusalReport({ ...refusal, state }, player ? "player" : "preview"), refusal.from, refusal.to)];
  },
};
