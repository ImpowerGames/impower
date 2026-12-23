import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { closeMatchData } from "../../diagnostics/messageFormatting";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import {
  defineHeader,
  defineKindNode,
  defineParentNode,
  defineWrittenKindNode,
  isConfigDefineKind,
  isTreeEntry,
  OWN_KEYWORD_KINDS,
  ownKeywordNode,
} from "../../syntax/defineSyntax";
import { VIEW_STRUCT_TYPE } from "../../syntax/ruleNames";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { DEFINITION_LAYERS } from "../inputTables";
import { AMEND_HEADER_CODE, amendHeaderProblem, AMENDMENT_NODES, amendWarning } from "../syntax/amendHeaderForm";
import { CLOSE_MATCH } from "../tables/lookups";

export const AMEND_TARGET_CODE = "amend-target";

export const AMEND_PARENT_CODE = "amend-parent";

export const isDefinitionKind = (read: ProjectReadView, kind: string): boolean =>
  read.has(kind, "$default") || isConfigDefineKind(kind);

export const amendsWholeKind = (node: NodeView): boolean =>
  amendKeywordNode(node)?.text().trim() === "override" && defineKindNode(node) === null;

export const isDefined = (read: ProjectReadView, kind: string, name: string): boolean =>
  !name.startsWith("$") && read.has(kind, name);

export const isTree = (read: ProjectReadView, type: string, name: string): boolean =>
  !name.startsWith("$") && isTreeEntry(type, read.entry(type, name));

export const definitionKinds = (read: ProjectReadView): string[] =>
  read.types().filter((type) => !type.startsWith("$") && !OWN_KEYWORD_KINDS.has(type) && isDefinitionKind(read, type));

function unknownName(read: ProjectReadView, nameNode: NodeView, type: string, shown: string): Outcome[] {
  const name = nameNode.text().trim();
  if (isDefined(read, type, name)) return [];
  const data = read.get(CLOSE_MATCH, [name, [type]]);
  const question = data ? ` Did you mean \`${data.closeMatch.match}\`?` : "";
  return [amendWarning(nameNode, AMEND_TARGET_CODE, `\`${name}\` is not a known ${shown}.${question}`, data)];
}

const ELEMENT_TYPES: Readonly<Record<string, string>> = {
  layout: VIEW_STRUCT_TYPE,
  screen: "screen",
  component: "component",
};

function unknownKind(read: ProjectReadView, mode: string, kind: string, at: { from: number; to: number }): Outcome {
  const element = Object.keys(ELEMENT_TYPES).find((keyword) => isTree(read, ELEMENT_TYPES[keyword]!, kind));
  if (element) {
    const form = `\`replace ${element} ${kind} { … }\``;
    const reason = mode === "override" ? `, and a ${element} can't be merged. Use ${form}.` : `. Write ${form}.`;
    return amendWarning(at, AMEND_TARGET_CODE, `\`${kind}\` is a ${element}${reason}`);
  }
  const data = closeMatchData(kind, definitionKinds(read));
  const question = data ? ` Did you mean \`${data.closeMatch.match}\`?` : "";
  const forms = mode === "replace" ? " `replace` takes a definition, as `replace KIND.NAME { … }`, or a layout, as `replace layout NAME { … }`." : "";
  return amendWarning(at, AMEND_TARGET_CODE, `\`${kind}\` is not a known kind of definition.${question}${forms}`, data);
}

function refusedKind(read: ProjectReadView, mode: string, kind: string, at: { from: number; to: number }): Outcome {
  if (!isDefinitionKind(read, kind)) return unknownKind(read, mode, kind, at);
  return amendWarning(
    at,
    AMEND_HEADER_CODE,
    `\`replace\` takes one definition, not a whole kind. Write \`replace ${kind}.NAME { … }\`, or change the defaults of every ${kind} with \`override ${kind} { … }\`.`,
  );
}

function unusedParent(read: ProjectReadView, node: NodeView, kind: string, name: string): Outcome[] {
  const parentNode = defineParentNode(node);
  const parent = parentNode?.text().trim();
  if (!parentNode || !parent) return [];
  const layers = read.get(DEFINITION_LAYERS, [kind, name]);
  if ([layers?.builtin, layers?.project].some((layer) => layer?.parents?.includes(parent))) return [];
  const keyword = amendKeywordNode(node)?.text().trim();
  return [
    amendWarning(
      parentNode,
      AMEND_PARENT_CODE,
      `\`as ${parent}\` does nothing here: \`${keyword}\` keeps the parent \`${kind}.${name}\` was defined with.`,
    ),
  ];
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
      const type = node.name === "LuauView" ? VIEW_STRUCT_TYPE : kind;
      return mode === "replace" && nameNode ? unknownName(read, nameNode, type, kind) : [];
    }
    const nameNode = getDescendent("LuauDefineName", defineHeader(node) ?? node);
    const kindNode = defineWrittenKindNode(node);
    const kind = (kindNode ?? nameNode)?.text().trim();
    if (!nameNode || !kind || OWN_KEYWORD_KINDS.has(kind) || (!kindNode && !amendsWholeKind(node))) return [];
    if (!isDefinitionKind(read, kind)) return [unknownKind(read, mode, kind, kindNode ?? nameNode)];
    if (!kindNode) return [];
    const name = nameNode.text().trim();
    if (isTree(read, kind, name)) return [unknownKind(read, mode, name, nameNode)];
    const unknown = unknownName(read, nameNode, kind, kind);
    return unknown.length > 0 ? unknown : unusedParent(read, node, kind, name);
  },
};
