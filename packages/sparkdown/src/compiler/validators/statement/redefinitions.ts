import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { lineNumber, report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { DUPLICATE_NAME_CODES } from "../../diagnostics/loweringCodes";
import { KIND_DEFAULTS, amendKeywordNode } from "../../syntax/amendSyntax";
import { keywordBraceBody } from "../../syntax/braceBlocks";
import { DECLARATION_PLACEMENT_CODES } from "../../syntax/declarationPlacement";
import { defineParentNode, ownKeywordNode } from "../../syntax/defineSyntax";
import { definitionHeaderOf, type DefinitionHeader } from "../../syntax/definitionTargets";
import type { AmendMode } from "../../types/definitionTypes";
import type { RedefinitionData } from "../../types/diagnosticTypes";
import { isLibraryFunctionName } from "../../../program/stdlib/libraryFunctionNames";
import type { FactPlace, GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY } from "../inputTables";
import { AMENDMENT_NODES } from "../syntax/amendHeaderForm";
import { validationDiagnostic } from "../syntax/validationOutcome";
import diagnostics from "./redefinitions.diagnostics.ts";

export const REDEFINITION_CODES: ReadonlySet<string> = new Set(Object.keys(diagnostics));

export interface DefinitionFact {
  kind: string;
  name: string;
  target: string;
  mode: AmendMode;
  amends: boolean;
  form: string;
  droppedParent?: string;
  before: string;
  from: number;
  to: number;
}

const DEFINE_BEFORE_TARGET = /define\s+$/;

const textOf = (node: SyntaxNodeLike): string => (node as NodeView).text();

function defineFact(node: NodeView, { target: { type, name }, nameNode, kindNode }: DefinitionHeader<NodeView>): DefinitionFact {
  const from = (kindNode ?? nameNode).from;
  const target = kindNode ? `${type}.${name}` : type;
  return {
    kind: type,
    name,
    target,
    mode: "override",
    amends: amendKeywordNode(node) !== null,
    form: `override ${target} { … }`,
    droppedParent: defineParentNode(node)?.text().trim(),
    before: DEFINE_BEFORE_TARGET.exec(node.text().slice(0, from - node.from))?.[0] ?? "",
    from,
    to: nameNode.to,
  };
}

function keywordFact(node: NodeView, { target: { type, name }, nameNode }: DefinitionHeader<NodeView>, { from }: NodeView): DefinitionFact {
  const written = node.text().slice(from - node.from, keywordBraceBody(node)!.from - node.from);
  return {
    kind: type,
    name,
    target: node.text().slice(from - node.from, nameNode.to - node.from),
    mode: "replace",
    amends: amendKeywordNode(node) !== null,
    form: `replace ${written.trim().replace(/\s+/g, " ")} { … }`,
    before: "",
    from,
    to: nameNode.to,
  };
}

export const DEFINITION_HEADERS: StatementValidator<NodeView, DefinitionFact> = {
  name: "definition-headers",
  items: { nodes: AMENDMENT_NODES },
  check(node, _read, emit) {
    if (node.parent) return [];
    const header = definitionHeaderOf(node, textOf);
    if (!header) return [];
    const keyword = ownKeywordNode(node) as NodeView | undefined;
    const fact = keyword ? keywordFact(node, header, keyword) : defineFact(node, header);
    emit(`${fact.kind}\u0000${fact.name}`, fact);
    return [];
  },
};

const isBuiltIn = (read: ProjectReadView, { kind, name }: DefinitionFact): boolean => read.get(BUILTIN_ENTRY, [kind, name]);

const shownDefinition = ({ kind, name }: DefinitionFact): string => (name === KIND_DEFAULTS ? `\`${kind}\`` : `${kind} \`${name}\``);

function builtinReport(definition: DefinitionFact): Reported {
  const { mode, form, droppedParent } = definition;
  const values = { definition: shownDefinition(definition), form };
  if (mode === "replace") return report(diagnostics["redefined-builtin-element"], values);
  return droppedParent
    ? report(diagnostics["redefined-builtin-with-parent"], { ...values, parent: droppedParent })
    : report(diagnostics["redefined-builtin"], values);
}

function repeatReport(definition: DefinitionFact, first: FactPlace, here: FactPlace): Reported {
  const { mode, form, droppedParent } = definition;
  const values = { definition: shownDefinition(definition), form, line: lineNumber(first.line + 1) };
  const path = first.uri === here.uri ? undefined : (first.path ?? first.uri);
  if (mode === "replace") {
    return path === undefined ? report(diagnostics["redefined-element"], values) : report(diagnostics["redefined-element-of-other-file"], { ...values, path });
  }
  if (path === undefined) {
    return droppedParent ? report(diagnostics["redefinition-with-parent"], { ...values, parent: droppedParent }) : report(diagnostics["redefinition"], values);
  }
  return droppedParent
    ? report(diagnostics["redefinition-of-other-file-with-parent"], { ...values, path, parent: droppedParent })
    : report(diagnostics["redefinition-of-other-file"], { ...values, path });
}

const isRefusedKindName = ({ kind, name }: DefinitionFact): boolean =>
  name === KIND_DEFAULTS && isLibraryFunctionName(kind);

const keepsProgramAmended = (fact: number, facts: readonly DefinitionFact[]): boolean =>
  facts[fact]!.name !== KIND_DEFAULTS &&
  facts[fact]!.droppedParent === undefined &&
  facts.every(({ amends }, other) => other === fact || amends === other > fact);

function redefinition(fact: number, facts: readonly DefinitionFact[], reported: Reported): GroupOutcome {
  const { mode, target, before, from, to } = facts[fact]!;
  const data: RedefinitionData = { redefinition: { write: mode, before }, expect: target };
  return {
    ...validationDiagnostic(reported, from, to),
    fact,
    suppressedBy: [...DECLARATION_PLACEMENT_CODES, ...DUPLICATE_NAME_CODES],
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
      ? [redefinition(first, facts, builtinReport(facts[first]!))]
      : [];
    if (repeats.length === 0) return outcomes;
    const at = place(first, facts[first]!.from);
    return [
      ...outcomes,
      ...repeats.map((fact) => redefinition(fact, facts, repeatReport(facts[fact]!, at, place(fact, facts[fact]!.from)))),
    ];
  },
};
