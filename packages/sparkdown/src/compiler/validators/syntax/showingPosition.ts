import { GAME_WIDE_STATES } from "../../constants/selectorStates";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { selectorRefusalAt } from "../../utils/selectorRefusal";
import type { LocalSyntaxRule, NodeView } from "../contracts";
import { statementReader } from "../viewReader";

export const SHOWING_POSITION_CODE = "showing-position";

const GAME_WIDE_EXAMPLES: Readonly<Record<string, { name: string; otherwise: string }>> = {
  showing: { name: "action", otherwise: "the name is not showing" },
  variant: { name: "shout", otherwise: "the newest line has another variant" },
  speaker: { name: "bunny", otherwise: "someone else speaks the newest line" },
};

export const gameWideRefusal = (node: NodeView) =>
  GAME_WIDE_STATES.has(node.text()) ? selectorRefusalAt(node, statementReader(node)) : undefined;

export const SHOWING_POSITION: LocalSyntaxRule = {
  name: "showingPosition",
  nodes: ["SelectorStateName"],
  check(node) {
    const refusal = gameWideRefusal(node);
    if (!refusal) return [];
    const state = node.text();
    const example = GAME_WIDE_EXAMPLES[state]!;
    return [
      {
        kind: "diagnostic",
        from: refusal.from,
        to: refusal.to,
        code: SHOWING_POSITION_CODE,
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown",
          value: `\`@${state}\` cannot be written ${refusal.where}, so this block never applies.\n> Write it as a state of the style's own selector, as in \`@${state}(${example.name}) @hovered\`; the style's own properties are its look while ${example.otherwise}`,
        },
      },
    ];
  },
};
