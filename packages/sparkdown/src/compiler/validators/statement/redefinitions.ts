import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type ConfigField, readDefine } from "../../lower/define/configDefineReading";
import { pathNames } from "../../lower/expression/lowerExpression";
import { KIND_DEFAULTS, amendKeywordNode } from "../../syntax/amendSyntax";
import { keywordBraceBody, skippedHeaderToken } from "../../syntax/braceBlocks";
import {
  defineBody,
  defineHeader,
  defineParentNode,
  defineWrittenKindNode,
  firstUnexpectedHeaderToken,
  hasTypedValueCheck,
  isConfigDefineKind,
  OWN_KEYWORD_KINDS,
  ownKeywordNode,
} from "../../syntax/defineSyntax";
import { DECLARATION_PLACEMENT_CODES } from "../../syntax/declarationPlacement";
import { isLibraryFunctionName } from "../../../program/stdlib/libraryFunctionNames";
import type { AmendMode } from "../../types/definitionTypes";
import {
  DiagnosticSeverity,
  DUPLICATE_NAME_CODE,
  REDEFINITION_CODE,
  type RedefinitionData,
} from "../../types/diagnosticTypes";
import type { FactPlace, GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY } from "../inputTables";
import { AMENDMENT_NODES } from "../syntax/amendHeaderForm";

export interface DefinitionFact {
  kind: string;
  name: string;
  target: string;
  mode: AmendMode;
  amends: boolean;
  form: string;
  droppedParent?: string;
  readsScript: boolean;
  before: string;
  from: number;
  to: number;
}

const readsScriptValue = (fields: readonly ConfigField[]): boolean =>
  fields.some((field) => {
    if (field.kind === "pending") return false;
    if (field.value.kind === "table") return readsScriptValue(field.value.fields);
    const path = pathNames(field.value.expr);
    return path?.length === 1 || (path?.length === 2 && !hasTypedValueCheck(path[0]!.name));
  });

const DEFINE_BEFORE_TARGET = /define\s+$/;

function defineFact(node: NodeView): DefinitionFact | undefined {
  const header = defineHeader(node);
  const nameNode = header && getDescendent("LuauDefineName", header);
  const kindNode = defineWrittenKindNode(node);
  const named = nameNode?.text().trim();
  if (!header || !nameNode || !named || firstUnexpectedHeaderToken(node)?.name !== "LuauDefineBody" || !defineBody(node)) {
    return undefined;
  }
  if (!kindNode && getDescendent("LuauDefineParentName", header)) return undefined;
  const kind = kindNode?.text().trim() ?? named;
  if (OWN_KEYWORD_KINDS.has(kind)) return undefined;
  const from = (kindNode ?? nameNode).from;
  const target = kindNode ? `${kind}.${named}` : kind;
  return {
    kind,
    name: kindNode ? named : KIND_DEFAULTS,
    target,
    mode: "override",
    amends: amendKeywordNode(node) !== null,
    form: `override ${target} { … }`,
    droppedParent: defineParentNode(node)?.text().trim(),
    readsScript:
      kindNode !== null &&
      kind === "style" &&
      node.inTree((define, text) => readsScriptValue(readDefine(define, text).fields)),
    before: DEFINE_BEFORE_TARGET.exec(node.text().slice(0, from - node.from))?.[0] ?? "",
    from,
    to: nameNode.to,
  };
}

function keywordFact(node: NodeView, keyword: NodeView): DefinitionFact | undefined {
  const nameNode = getDescendent("LuauDefineName", node);
  const body = keywordBraceBody(node);
  const name = nameNode?.text().trim();
  if (!nameNode || !name || !body || skippedHeaderToken(node)) return undefined;
  const kind = keyword.text().trim();
  const written = node.text().slice(keyword.from - node.from, body.from - node.from);
  return {
    kind,
    name,
    target: node.text().slice(keyword.from - node.from, nameNode.to - node.from),
    mode: "replace",
    amends: amendKeywordNode(node) !== null,
    form: `replace ${written.trim().replace(/\s+/g, " ")} { … }`,
    readsScript: false,
    before: "",
    from: keyword.from,
    to: nameNode.to,
  };
}

export const DEFINITION_HEADERS: StatementValidator<NodeView, DefinitionFact> = {
  name: "definition-headers",
  items: { nodes: AMENDMENT_NODES },
  check(node, _read, emit) {
    if (node.parent) return [];
    const keyword = ownKeywordNode(node) as NodeView | undefined;
    const fact = keyword ? keywordFact(node, keyword) : defineFact(node);
    if (fact) emit(`${fact.kind}\u0000${fact.name}`, fact);
    return [];
  },
};

const isBuiltIn = (read: ProjectReadView, { kind, name }: DefinitionFact): boolean =>
  read.get(BUILTIN_ENTRY, [kind, name]) || (name === KIND_DEFAULTS && isConfigDefineKind(kind));

const previousPlace = (first: FactPlace, here: FactPlace): string =>
  `at line ${first.line + 1}${first.uri === here.uri ? "" : ` of \`${first.path ?? first.uri}\``}`;

function repeatSeverity(
  fact: number,
  facts: readonly DefinitionFact[],
  first: number,
  place: (fact: number) => FactPlace,
): DiagnosticSeverity {
  const { kind, name, readsScript } = facts[fact]!;
  const isError =
    kind === "style" && name !== KIND_DEFAULTS
      ? readsScript && facts.slice(0, fact).some((earlier) => !earlier.amends && earlier.readsScript)
      : !OWN_KEYWORD_KINDS.has(kind) || place(fact).uri !== place(first).uri;
  return isError ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning;
}

const isRefusedKindName = ({ kind, name }: DefinitionFact): boolean =>
  name === KIND_DEFAULTS && isLibraryFunctionName(kind);

const keepsProgramAmended = (fact: number, facts: readonly DefinitionFact[]): boolean =>
  facts[fact]!.name !== KIND_DEFAULTS &&
  facts[fact]!.droppedParent === undefined &&
  facts.every(({ amends }, other) => other === fact || amends === other > fact);

function redefinition(
  fact: number,
  facts: readonly DefinitionFact[],
  where: string,
  severity: DiagnosticSeverity,
): GroupOutcome {
  const definition = facts[fact]!;
  const { kind, name, mode, form, target, before, droppedParent, from, to } = definition;
  const shown = name === KIND_DEFAULTS ? `\`${kind}\`` : `${kind} \`${name}\``;
  const purpose = mode === "replace" ? "replace" : "change";
  const left = droppedParent
    ? ` \`${mode}\` keeps the parent it was defined with, so \`as ${droppedParent}\` is left out.`
    : "";
  const data: RedefinitionData = { redefinition: { write: mode, before }, expect: target };
  return {
    kind: "diagnostic",
    fact,
    from,
    to,
    code: REDEFINITION_CODE,
    severity,
    message: `Redefinition of ${shown}, previously defined ${where}. Use \`${form}\` to ${purpose} it.${left}`,
    suppressedBy: [...DECLARATION_PLACEMENT_CODES, DUPLICATE_NAME_CODE],
    ...(keepsProgramAmended(fact, facts) ? { data } : {}),
  };
}

export const REDEFINITIONS: GroupValidator<DefinitionFact> = {
  name: "redefinitions",
  facts: DEFINITION_HEADERS,
  check(_key, facts, read, place) {
    const [first, ...repeats] = facts.flatMap(({ amends }, fact) => (amends ? [] : [fact]));
    if (first === undefined || isRefusedKindName(facts[first]!)) return [];
    const outcomes: GroupOutcome[] = isBuiltIn(read, facts[first]!)
      ? [redefinition(first, facts, "in the built-in definitions", DiagnosticSeverity.Warning)]
      : [];
    if (repeats.length === 0) return outcomes;
    const at = place(first, facts[first]!.from);
    return [
      ...outcomes,
      ...repeats.map((fact) =>
        redefinition(fact, facts, previousPlace(at, place(fact, facts[fact]!.from)), repeatSeverity(fact, facts, first, place)),
      ),
    ];
  },
};
