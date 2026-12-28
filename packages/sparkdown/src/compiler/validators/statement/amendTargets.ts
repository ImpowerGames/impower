import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { closeMatchData } from "../../diagnostics/messageFormatting";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import {
  defineHeader,
  defineKindNode,
  defineParentNode,
  defineWrittenKindNode,
  isConfigDefineKind,
  OWN_KEYWORD_KINDS,
  ownKeywordNode,
} from "../../syntax/defineSyntax";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { DEFINITION_LAYERS } from "../inputTables";
import { amendHeaderProblem, AMENDMENT_NODES, amendWarning } from "../syntax/amendHeaderForm";
import { CLOSE_MATCH } from "../tables/lookups";
import diagnostics from "./amendTargets.diagnostics.ts";

export const isDefinitionKind = (read: ProjectReadView, kind: string): boolean =>
  read.has(kind, "$default") || isConfigDefineKind(kind);

export const amendsWholeKind = (node: NodeView): boolean =>
  amendKeywordNode(node)?.text().trim() === "override" && defineKindNode(node) === null;

export const isDefined = (read: ProjectReadView, kind: string, name: string): boolean =>
  !name.startsWith("$") && read.has(kind, name);

export const definitionKinds = (read: ProjectReadView): string[] =>
  read.types().filter((type) => !type.startsWith("$") && !OWN_KEYWORD_KINDS.has(type) && isDefinitionKind(read, type));

function unknownName(read: ProjectReadView, nameNode: NodeView, kind: string): Outcome[] {
  const name = nameNode.text().trim();
  if (isDefined(read, kind, name)) return [];
  const data = read.get(CLOSE_MATCH, [name, [kind]]);
  const unknown = data
    ? report(diagnostics["amend-target-with-match"], { name, kind, match: data.closeMatch.match })
    : report(diagnostics["amend-target"], { name, kind });
  return [amendWarning(nameNode, unknown, data)];
}

function unknownKind(read: ProjectReadView, mode: string, kind: string, at: { from: number; to: number }): Outcome {
  const element = [...OWN_KEYWORD_KINDS].find((keyword) => isDefined(read, keyword, kind));
  if (element) {
    const entry = diagnostics[mode === "override" ? "element-as-override-kind" : "element-as-replace-kind"];
    return amendWarning(at, report(entry, { name: kind, element }));
  }
  const data = closeMatchData(kind, definitionKinds(read));
  const replaces = mode === "replace";
  const unknown = data
    ? report(diagnostics[replaces ? "unknown-replace-kind-with-match" : "unknown-override-kind-with-match"], { kind, match: data.closeMatch.match })
    : report(diagnostics[replaces ? "unknown-replace-kind" : "unknown-override-kind"], { kind });
  return amendWarning(at, unknown, data);
}

const refusedKind = (read: ProjectReadView, mode: string, kind: string, at: { from: number; to: number }): Outcome =>
  isDefinitionKind(read, kind) ? amendWarning(at, report(diagnostics["amend-header"], { kind })) : unknownKind(read, mode, kind, at);

function unusedParent(read: ProjectReadView, node: NodeView, kind: string, name: string): Outcome[] {
  const parentNode = defineParentNode(node);
  const parent = parentNode?.text().trim();
  if (!parentNode || !parent) return [];
  const layers = read.get(DEFINITION_LAYERS, [kind, name]);
  if ([layers?.builtin, layers?.project].some((layer) => layer?.parents?.includes(parent))) return [];
  const mode = amendKeywordNode(node)?.text().trim() ?? "";
  return [amendWarning(parentNode, report(diagnostics["amend-parent"], { parent, mode, kind, name }))];
}

export const AMEND_TARGETS: StatementValidator<NodeView> = {
  name: "amend-targets",
  items: { nodes: AMENDMENT_NODES },
  check(node, read) {
    const mode = amendKeywordNode(node)?.text().trim();
    if (!mode) return [];
    const problem = amendHeaderProblem(node);
    if (problem) return "refusedKind" in problem ? [refusedKind(read, mode, problem.refusedKind, problem)] : [];
    const keyword = ownKeywordNode(node) as NodeView | undefined;
    if (keyword) {
      const nameNode = getDescendent("LuauDefineName", node);
      const kind = keyword.text().trim();
      return mode === "replace" && nameNode ? unknownName(read, nameNode, kind) : [];
    }
    const nameNode = getDescendent("LuauDefineName", defineHeader(node) ?? node);
    const kindNode = defineWrittenKindNode(node);
    const kind = (kindNode ?? nameNode)?.text().trim();
    if (!nameNode || !kind || OWN_KEYWORD_KINDS.has(kind) || (!kindNode && !amendsWholeKind(node))) return [];
    if (!isDefinitionKind(read, kind)) return [unknownKind(read, mode, kind, kindNode ?? nameNode)];
    if (!kindNode) return [];
    const name = nameNode.text().trim();
    const unknown = unknownName(read, nameNode, kind);
    return unknown.length > 0 ? unknown : unusedParent(read, node, kind, name);
  },
};
