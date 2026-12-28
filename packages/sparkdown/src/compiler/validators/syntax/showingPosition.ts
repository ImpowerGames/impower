import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { selectorKeyRefusals } from "../../syntax/styleSyntax";
import type { LocalSyntaxRule } from "../contracts";
import { statementReader } from "../viewReader";

export const SHOWING_POSITION_CODE = "showing-position";

const GAME_WIDE_EXAMPLES: Readonly<Record<string, { name: string; otherwise: string }>> = {
  showing: { name: "action", otherwise: "the name is not showing" },
  variant: { name: "shout", otherwise: "the newest line has another variant" },
  speaker: { name: "bunny", otherwise: "someone else speaks the newest line" },
};

export const SHOWING_POSITION: LocalSyntaxRule = {
  name: "showingPosition",
  nodes: ["LuauDefineParenKeyText"],
  check(node) {
    return selectorKeyRefusals(node, statementReader(node))
      .filter(({ kind }) => kind === "game-wide")
      .map(({ state, where, from, to }) => {
        const example = GAME_WIDE_EXAMPLES[state]!;
        return {
          kind: "diagnostic",
          from,
          to,
          code: SHOWING_POSITION_CODE,
          severity: DiagnosticSeverity.Warning,
          message: {
            kind: "markdown",
            value: `\`@${state}\` cannot be written ${where}, so this block never applies.\n> Write it as a state of the style's own selector, as in \`(@${state}(${example.name}) @hovered)\`; the style's own properties are its look while ${example.otherwise}`,
          },
        };
      });
  },
};
