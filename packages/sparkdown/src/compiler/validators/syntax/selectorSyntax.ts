import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { firstDescendant } from "../../syntax/cstTraversal";
import { findExplicitChild, nodeNameSet } from "../../syntax/ruleNames";
import { isKnownSelectorState, selectorStateArguments } from "../../syntax/styleConstants";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import type { LocalSyntaxRule, NodeView, Outcome, ScriptPlace } from "../contracts";
import { statementReader, viewReader } from "../viewReader";
import diagnostics from "./selectorSyntax.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const PAREN_CLOSED_LISTS = nodeNameSet([
  "RecursiveSelectorFunctionParameters",
  "NthSelectorFunction",
  "SimpleSelectorFunctionParameters",
  "SelectorValueParameters",
  "SelectorAtRuleGroup",
  "SelectorSupportsAtRuleGroup",
]);

const PAREN_OPEN = nodeNameSet(["PunctuationParenOpen"]);
const PAREN_CLOSE = nodeNameSet(["PunctuationParenClose"]);

function readAfter(node: NodeView, place: ScriptPlace, length: number): string {
  let root = node;
  while (root.parent) root = root.parent;
  if (node.to + length <= root.to) {
    return viewReader(root)(node.to, node.to + length);
  }
  const placed = place.node();
  return place.documentText().slice(placed.to, placed.to + length);
}

function isInAlternative(node: NodeView): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "RecursiveSelectorFunction" && /^@(?:is|where)\(/.test(parent.text().slice(0, 7))) return true;
  }
  return false;
}

function stateArgumentReport(state: string, ahead: string, inAlternative: boolean): Reported | undefined {
  const takes = selectorStateArguments(state);
  const called = ahead.startsWith("(");
  if (takes === "required") {
    if (!called) return report(diagnostics[inAlternative ? "missing-state-arguments-in-alternative" : "missing-state-arguments"], { state });
    return /^\(\s*\)/.test(ahead)
      ? report(diagnostics[inAlternative ? "empty-state-arguments-in-alternative" : "empty-state-arguments"], { state })
      : undefined;
  }
  if (takes !== "none" || !called) return undefined;
  const layer = state === "show" ? /^\(\s*([\p{L}\p{N}_@-]+)\s*\)/u.exec(ahead)?.[1] : undefined;
  return layer
    ? report(diagnostics[inAlternative ? "layer-in-show-state-in-alternative" : "layer-in-show-state"], { layer })
    : report(diagnostics[inAlternative ? "arguments-on-plain-state-in-alternative" : "arguments-on-plain-state"], { state });
}

function checkNonThemeState(node: NodeView, state: string, place: ScriptPlace): Outcome[] {
  const refused = stateArgumentReport(state, readAfter(node, place, 200), isInAlternative(node));
  return refused ? [validationDiagnostic(refused, node.from - 1, node.to)] : [];
}

function checkThemeState(node: NodeView, place: ScriptPlace): Outcome[] {
  const parameters = /^\(([^()\r\n]*)\)?/.exec(readAfter(node, place, 64));
  const scheme = parameters?.[1]?.trim();
  const unclosed = parameters != null && !parameters[0].endsWith(")");
  if (unclosed || scheme === "light" || scheme === "dark") return [];
  const to = node.to + (parameters?.[0].length ?? 0);
  const inAlternative = isInAlternative(node);
  const refused = parameters
    ? report(diagnostics[inAlternative ? "unknown-theme-scheme-in-alternative" : "unknown-theme-scheme"], { arguments: parameters[0] })
    : report(diagnostics[inAlternative ? "missing-theme-scheme-in-alternative" : "missing-theme-scheme"]);
  return [validationDiagnostic(refused, node.from - 1, to)];
}

function checkSelectorState(node: NodeView, place: ScriptPlace): Outcome[] {
  const state = node.text();
  if (!isKnownSelectorState(state)) {
    const unknown = diagnostics[isInAlternative(node) ? "unknown-selector-state-in-alternative" : "unknown-selector-state"];
    return [validationDiagnostic(report(unknown, { state }), node.from - 1, node.to)];
  }
  return state === "theme" ? checkThemeState(node, place) : checkNonThemeState(node, state, place);
}

function checkParenClosedList(node: NodeView): Outcome[] {
  const end = findExplicitChild(node, `${node.name}_end`);
  if (end && firstDescendant(end, PAREN_CLOSE)) return [];
  const begin = findExplicitChild(node, `${node.name}_begin`);
  const open = (begin && firstDescendant(begin, PAREN_OPEN)) ?? node;
  return [validationDiagnostic(report(diagnostics["unclosed-selector-parameters"]), open.from, open.from + 1)];
}

export const SELECTOR_SYNTAX: LocalSyntaxRule = {
  name: "selectorSyntax",
  nodes: ["SelectorStateName", ...PAREN_CLOSED_LISTS],
  check(node, _script, place) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    if (node.name === "SelectorStateName") return checkSelectorState(node, place);
    if (PAREN_CLOSED_LISTS.has(node.name)) return checkParenClosedList(node);
    return [];
  },
};
