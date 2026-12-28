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
} from "../../syntax/defineSyntax";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { DEFINITION_LAYERS } from "../inputTables";
import { amendHeaderProblem, AMENDMENT_NODES, amendWarning } from "../syntax/amendHeaderForm";
import { CLOSE_MATCH } from "../tables/lookups";

export const AMEND_TARGET_CODE = "amend-target";

export const AMEND_HEADER_CODE = "amend-header";

export const AMEND_PARENT_CODE = "amend-parent";

export const isDefinitionKind = (read: ProjectReadView, kind: string): boolean =>
  read.has(kind, "$default") || isConfigDefineKind(kind);

export const amendsWholeKind = (node: NodeView): boolean =>
  amendKeywordNode(node)?.text().trim() === "override" && defineKindNode(node) === null;

export const isDefined = (read: ProjectReadView, kind: string, name: string): boolean =>
  !name.startsWith("$") && read.has(kind, name);

export const definitionKinds = (read: ProjectReadView): string[] =>
  read.types().filter((type) => !type.startsWith("$") && !OWN_KEYWORD_KINDS.has(type) && isDefinitionKind(read, type));

function unknownName(read: ProjectReadView, nameNode: NodeView, type: string, shown: string): Outcome[] {
  const name = nameNode.text().trim();
  if (isDefined(read, type, name)) return [];
  const data = read.get(CLOSE_MATCH, [name, [type]]);
  const question = data ? ` Did you mean \`${data.closeMatch.match}\`?` : "";
  return [amendWarning(nameNode, { code: AMEND_TARGET_CODE, message: `\`${name}\` is not a known ${shown}.${question}` }, data)];
}

function unknownKind(read: ProjectReadView, mode: string, kind: string, at: { from: number; to: number }): Outcome {
  const element = [...OWN_KEYWORD_KINDS].find((keyword) => isDefined(read, keyword, kind));
  if (element) {
    const form = `\`replace ${element} ${kind} { … }\``;
    const reason = mode === "override" ? `, and a ${element} can't be merged. Use ${form}.` : `. Write ${form}.`;
    return amendWarning(at, { code: AMEND_TARGET_CODE, message: `\`${kind}\` is a ${element}${reason}` });
  }
  const data = closeMatchData(kind, definitionKinds(read));
  const question = data ? ` Did you mean \`${data.closeMatch.match}\`?` : "";
  const forms = mode === "replace" ? " `replace` takes a definition, as `replace KIND.NAME { … }`, or a layout, as `replace layout NAME { … }`." : "";
  return amendWarning(at, { code: AMEND_TARGET_CODE, message: `\`${kind}\` is not a known kind of definition.${question}${forms}` }, data);
}

function refusedKind(read: ProjectReadView, mode: string, kind: string, at: { from: number; to: number }): Outcome {
  if (!isDefinitionKind(read, kind)) return unknownKind(read, mode, kind, at);
  return amendWarning(at, {
    code: AMEND_HEADER_CODE,
    message: `\`replace\` takes one definition, not a whole kind. Write \`replace ${kind}.NAME { … }\`, or change the defaults of every ${kind} with \`override ${kind} { … }\`.`,
  });
}

function unusedParent(read: ProjectReadView, node: NodeView, kind: string, name: string): Outcome[] {
  const parentNode = defineParentNode(node);
  const parent = parentNode?.text().trim();
  if (!parentNode || !parent) return [];
  const layers = read.get(DEFINITION_LAYERS, [kind, name]);
  if ([layers?.builtin, layers?.project].some((layer) => layer?.parents?.includes(parent))) return [];
  const keyword = amendKeywordNode(node)?.text().trim();
  return [
    amendWarning(parentNode, {
      code: AMEND_PARENT_CODE,
      message: `\`as ${parent}\` does nothing here: \`${keyword}\` keeps the parent \`${kind}.${name}\` was defined with.`,
    }),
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
      return mode === "replace" && nameNode ? unknownName(read, nameNode, kind, kind) : [];
    }
    const nameNode = getDescendent("LuauDefineName", defineHeader(node) ?? node);
    const kindNode = defineWrittenKindNode(node);
    const kind = (kindNode ?? nameNode)?.text().trim();
    if (!nameNode || !kind || OWN_KEYWORD_KINDS.has(kind) || (!kindNode && !amendsWholeKind(node))) return [];
    if (!isDefinitionKind(read, kind)) return [unknownKind(read, mode, kind, kindNode ?? nameNode)];
    if (!kindNode) return [];
    const name = nameNode.text().trim();
    const unknown = unknownName(read, nameNode, kind, kind);
    return unknown.length > 0 ? unknown : unusedParent(read, node, kind, name);
  },
};
