import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { GAME_WIDE_STATES, type GameWideStateName, type SelectorPlace } from "../../syntax/styleConstants";
import { selectorRefusalAt } from "../../syntax/styleSyntax";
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
  nodes: ["SelectorStateName"],
  check(node) {
    const state = node.text();
    const refusal = isGameWide(state) ? selectorRefusalAt(node, statementReader(node)) : undefined;
    if (!isGameWide(state) || refusal?.kind !== "game-wide") return [];
    return [validationDiagnostic(placeReport(state, refusal.place), refusal.from, refusal.to)];
  },
};
