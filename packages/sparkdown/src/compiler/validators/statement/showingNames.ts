import { SHOWING_STATE } from "../../syntax/styleConstants";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { inPlainDefineKey, selectorRefusalAt } from "../../syntax/styleSyntax";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { SHOWING_NAMED } from "../tables/layoutElements";
import { statementReader } from "../viewReader";
import diagnostics from "./showingNames.diagnostics.ts";

export const SHOWING_NAMES: StatementValidator<NodeView> = {
  name: "showing-names",
  items: { nodes: ["SelectorStateName"] },
  check(node, read) {
    if (node.text() !== SHOWING_STATE) return [];
    const text = statementReader(node);
    if (inPlainDefineKey(node, text) || selectorRefusalAt(node, text)) return [];
    const parameters = /^\(([^()\r\n]*)\)/.exec(text(node.to, node.to + 128));
    const name = parameters?.[1]?.trim();
    if (!parameters || !name || read.get(SHOWING_NAMED, name)) return [];
    const from = node.to + 1 + parameters[1]!.indexOf(name);
    return [validationDiagnostic(report(diagnostics["showing-name"], { name }), from, from + name.length)];
  },
};
