import { SHOWING_STATE } from "../../constants/selectorStates";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { inPlainDefineKey, selectorRefusalAt } from "../../utils/selectorRefusal";
import type { NodeView, StatementValidator } from "../contracts";
import { SHOWING_NAMED } from "../tables/layoutElements";
import { statementReader } from "../viewReader";

export const SHOWING_NAME_CODE = "showing-name";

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
    return [
      {
        kind: "diagnostic",
        from,
        to: from + name.length,
        code: SHOWING_NAME_CODE,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: `No layout or element is named \`${name}\`.` },
      },
    ];
  },
};
