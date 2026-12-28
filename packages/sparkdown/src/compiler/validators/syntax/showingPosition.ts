import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { GAME_WIDE_STATES, type GameWideStateName, type SelectorPlace } from "../../syntax/styleConstants";
import { selectorKeyRefusals } from "../../syntax/styleSyntax";
import type { LocalSyntaxRule } from "../contracts";
import { statementReader } from "../viewReader";
import diagnostics from "./showingPosition.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const isGameWide = (state: string): state is GameWideStateName => GAME_WIDE_STATES.has(state);

function placeReport(state: GameWideStateName, place: SelectorPlace): Reported {
  switch (place.kind) {
    case "in-function":
      return report(diagnostics[`${state}-state-in-function`], { function: place.name });
    case "in-prelude":
      return report(diagnostics[`${state}-state-in-prelude`], { at_rule: place.name });
    default:
      return report(diagnostics[`${state}-state-${place.kind}`]);
  }
}

export const SHOWING_POSITION: LocalSyntaxRule = {
  name: "showingPosition",
  nodes: ["LuauDefineParenKeyText"],
  check(node) {
    return selectorKeyRefusals(node, statementReader(node)).flatMap((refusal) =>
      refusal.kind === "game-wide" && isGameWide(refusal.state)
        ? [validationDiagnostic(placeReport(refusal.state, refusal.place), refusal.from, refusal.to)]
        : [],
    );
  },
};
