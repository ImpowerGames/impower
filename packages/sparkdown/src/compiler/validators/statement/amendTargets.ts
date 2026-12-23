import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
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
  readsToItsBody,
} from "../../syntax/defineSyntax";
import { keywordBraceBody, skippedHeaderToken } from "../../syntax/braceBlocks";
import { VIEW_STRUCT_TYPE } from "../../syntax/ruleNames";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { DEFINITION_LAYERS } from "../inputTables";
import { CLOSE_MATCH } from "../tables/lookups";

export const AMEND_TARGET_CODE = "amend-target";

export const AMEND_PARENT_CODE = "amend-parent";

export const isDefinitionKind = (read: ProjectReadView, kind: string): boolean =>
  isConfigDefineKind(kind) || read.has(kind, "$default");

export const amendsWholeKind = (node: NodeView): boolean =>
  amendKeywordNode(node)?.text().trim() === "override" && defineKindNode(node) === null;

export const isDefined = (read: ProjectReadView, kind: string, name: string): boolean =>
  !name.startsWith("$") && read.has(kind, name);

const definitionKinds = (read: ProjectReadView): string[] =>
  read.types().filter((type) => !type.startsWith("$") && !OWN_KEYWORD_KINDS.has(type) && isDefinitionKind(read, type));

const warning = (at: NodeView, code: string, message: string, data?: unknown): Outcome => ({
  kind: "diagnostic",
  from: at.from,
  to: at.to,
  code,
  severity: DiagnosticSeverity.Warning,
  message,
  ...(data ? { data } : {}),
});

function unknownName(read: ProjectReadView, nameNode: NodeView, type: string, shown: string): Outcome[] {
  const name = nameNode.text().trim();
  if (isDefined(read, type, name)) return [];
  const data = read.get(CLOSE_MATCH, [name, [type]]);
  const question = data ? ` Did you mean \`${data.closeMatch.match}\`?` : "";
  return [warning(nameNode, AMEND_TARGET_CODE, `\`${name}\` is not a known ${shown}.${question}`, data)];
}

function unknownKind(read: ProjectReadView, kindNode: NodeView): Outcome {
  const kind = kindNode.text().trim();
  const data = closeMatchData(kind, definitionKinds(read));
  const question = data ? ` Did you mean \`${data.closeMatch.match}\`?` : "";
  return warning(kindNode, AMEND_TARGET_CODE, `\`${kind}\` is not a known kind of definition.${question}`, data);
}

function unusedParent(read: ProjectReadView, node: NodeView, kind: string, name: string): Outcome[] {
  const parentNode = defineParentNode(node);
  const parent = parentNode?.text().trim();
  if (!parentNode || !parent) return [];
  const layers = read.get(DEFINITION_LAYERS, [kind, name]);
  if ([layers?.builtin, layers?.project].some((layer) => layer?.parents?.includes(parent))) return [];
  const keyword = amendKeywordNode(node)?.text().trim();
  return [
    warning(
      parentNode,
      AMEND_PARENT_CODE,
      `\`as ${parent}\` does nothing here: \`${keyword}\` keeps the parent \`${kind}.${name}\` was defined with.`,
    ),
  ];
}

export const AMEND_TARGETS: StatementValidator<NodeView> = {
  name: "amend-targets",
  items: { nodes: ["LuauDefine", "LuauView", "LuauScreen", "LuauComponent"] },
  check(node, read) {
    const mode = amendKeywordNode(node)?.text().trim();
    if (!mode) return [];
    const keyword = ownKeywordNode(node) as NodeView | undefined;
    if (keyword) {
      const nameNode = getDescendent("LuauDefineName", node);
      const kind = keyword.text().trim();
      const type = node.name === "LuauView" ? VIEW_STRUCT_TYPE : kind;
      const isApplied = mode === "replace" && keywordBraceBody(node) && !skippedHeaderToken(node);
      return isApplied && nameNode ? unknownName(read, nameNode, type, kind) : [];
    }
    if (!readsToItsBody(node)) return [];
    const nameNode = getDescendent("LuauDefineName", defineHeader(node) ?? node);
    const kindNode = defineWrittenKindNode(node);
    const kind = (kindNode ?? nameNode)?.text().trim();
    if (!nameNode || !kind || OWN_KEYWORD_KINDS.has(kind) || (!kindNode && !amendsWholeKind(node))) return [];
    if (!isDefinitionKind(read, kind)) return [unknownKind(read, kindNode ?? nameNode)];
    if (!kindNode) return [];
    const unknown = unknownName(read, nameNode, kind, kind);
    return unknown.length > 0 ? unknown : unusedParent(read, node, kind, nameNode.text().trim());
  },
};
