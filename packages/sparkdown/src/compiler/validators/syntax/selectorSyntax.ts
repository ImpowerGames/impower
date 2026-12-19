import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { firstDescendant } from "../../syntax/cstTraversal";
import { findExplicitChild, nodeNameSet } from "../../syntax/ruleNames";
import { isKnownSelectorState, selectorStateArguments } from "../../syntax/styleConstants";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import { DiagnosticSeverity, VALIDATION_CODE } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, NodeView, Outcome, ScriptPlace } from "../contracts";
import { statementReader, viewReader } from "../viewReader";

const PAREN_CLOSED_LISTS = nodeNameSet([
  "RecursiveSelectorFunctionParameters",
  "NthSelectorFunction",
  "SimpleSelectorFunctionParameters",
  "SelectorAtRuleGroup",
  "SelectorSupportsAtRuleGroup",
]);

const PAREN_OPEN = nodeNameSet(["PunctuationParenOpen"]);
const PAREN_CLOSE = nodeNameSet(["PunctuationParenClose"]);

const report = (
  message: string,
  from: number,
  to: number,
  severity: DiagnosticSeverity,
): Outcome => ({
  kind: "diagnostic",
  from,
  to,
  code: VALIDATION_CODE,
  severity,
  message: diagnosticMarkup(message),
});

function readAfter(node: NodeView, place: ScriptPlace, length: number): string {
  let root = node;
  while (root.parent) root = root.parent;
  if (node.to + length <= root.to) {
    return viewReader(root)(node.to, node.to + length);
  }
  const placed = place.node();
  return place.documentText().slice(placed.to, placed.to + length);
}

function deadSelectorStateConsequence(node: NodeView): string {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "RecursiveSelectorFunction" && /^@(?:is|where)\(/.test(parent.text().slice(0, 7))) {
      return "this alternative never matches";
    }
  }
  return "this block never applies";
}

function checkNonThemeState(node: NodeView, state: string, place: ScriptPlace): Outcome[] {
  const takes = selectorStateArguments(state);
  const ahead = readAfter(node, place, 200);
  const called = ahead.startsWith("(");
  const empty = takes === "required" && called && /^\(\s*\)/.test(ahead);
  const problem =
    takes === "required" && !called
      ? "needs its arguments in parentheses right after it"
      : empty
        ? "needs an argument between its parentheses"
        : takes === "none" && called
          ? "takes no arguments"
          : undefined;
  if (!problem) return [];
  const argument = called ? /^\(\s*([\p{L}\p{N}_@-]+)\s*\)/u.exec(ahead)?.[1] : undefined;
  const hint =
    state === "show" && argument
      ? `> Write \`@showing(${argument})\` to apply while \`${argument}\` is on screen, or remove the parentheses after \`@show\``
      : empty
        ? `> e.g. \`@${state}(…)\`, with the argument between the parentheses`
        : called
          ? `> Remove the parentheses after \`@${state}\``
          : `> e.g. \`@${state}(…)\`, with no space before \`(\``;
  return [
    report(
      `\`@${state}\` ${problem}, so ${deadSelectorStateConsequence(node)}\n${hint}`,
      node.from - 1,
      node.to,
      DiagnosticSeverity.Warning,
    ),
  ];
}

function checkThemeState(node: NodeView, place: ScriptPlace): Outcome[] {
  const parameters = /^\(([^()\r\n]*)\)?/.exec(readAfter(node, place, 64));
  const scheme = parameters?.[1]?.trim();
  const unclosed = parameters != null && !parameters[0].endsWith(")");
  if (unclosed || scheme === "light" || scheme === "dark") return [];
  const to = node.to + (parameters?.[0].length ?? 0);
  const given = parameters ? `, not \`${parameters[0]}\`` : " right after it";
  return [
    report(
      `\`@theme\` takes \`(light)\` or \`(dark)\`${given}, so ${deadSelectorStateConsequence(node)}\n> e.g. \`(@theme(dark)) { text_color = "slate90" }\``,
      node.from - 1,
      to,
      DiagnosticSeverity.Warning,
    ),
  ];
}

function checkSelectorState(node: NodeView, place: ScriptPlace): Outcome[] {
  const state = node.text();
  if (!isKnownSelectorState(state)) {
    return [
      report(
        `\`@${state}\` is not a known state, so ${deadSelectorStateConsequence(node)}\n> States are the player's names such as \`@hovered\`, \`@focused\`, \`@pressed\`, \`@first\` and \`@before\``,
        node.from - 1,
        node.to,
        DiagnosticSeverity.Warning,
      ),
    ];
  }
  return state === "theme" ? checkThemeState(node, place) : checkNonThemeState(node, state, place);
}

function checkParenClosedList(node: NodeView): Outcome[] {
  const end = findExplicitChild(node, `${node.name}_end`);
  if (end && firstDescendant(end, PAREN_CLOSE)) return [];
  const begin = findExplicitChild(node, `${node.name}_begin`);
  const open = (begin && firstDescendant(begin, PAREN_OPEN)) ?? node;
  return [report("Missing ')' to close the selector's parameter list", open.from, open.from + 1, DiagnosticSeverity.Error)];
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
