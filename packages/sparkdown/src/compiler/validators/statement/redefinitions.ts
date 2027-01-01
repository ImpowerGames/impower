import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { lineNumber, report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { type ConfigField, readDefine } from "../../lower/define/configDefineReading";
import { pathNames } from "../../lower/expression/pathNames";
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
import { namesRootStyle } from "../../syntax/uniqueNames";
import { isLibraryFunctionName } from "../../../program/stdlib/libraryFunctionNames";
import type { AmendMode } from "../../types/definitionTypes";
import { DUPLICATE_NAME_CODES } from "../../diagnostics/loweringCodes";
import type { RedefinitionData } from "../../types/diagnosticTypes";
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

const ERRORS = {
  same: diagnostics["redefinition"],
  sameWithParent: diagnostics["redefinition-with-parent"],
  other: diagnostics["redefinition-of-other-file"],
  otherWithParent: diagnostics["redefinition-of-other-file-with-parent"],
} as const;

const WARNINGS = {
  same: diagnostics["merged-redefinition"],
  sameWithParent: diagnostics["merged-redefinition-with-parent"],
  other: diagnostics["merged-redefinition-of-other-file"],
  otherWithParent: diagnostics["merged-redefinition-of-other-file-with-parent"],
} as const;

const shownDefinition = ({ kind, name }: DefinitionFact): string => (name === KIND_DEFAULTS ? `\`${kind}\`` : `${kind} \`${name}\``);

function builtinReport(definition: DefinitionFact): Reported {
  const { mode, form, droppedParent } = definition;
  const values = { definition: shownDefinition(definition), form };
  if (mode === "replace") return report(diagnostics["redefined-builtin-element"], values);
  return droppedParent
    ? report(diagnostics["redefined-builtin-with-parent"], { ...values, parent: droppedParent })
    : report(diagnostics["redefined-builtin"], values);
}

function repeatReport(fact: number, facts: readonly DefinitionFact[], first: FactPlace, here: FactPlace): Reported {
  const definition = facts[fact]!;
  const { kind, name, readsScript, mode, form, droppedParent } = definition;
  const values = { definition: shownDefinition(definition), form, line: lineNumber(first.line + 1) };
  const path = first.uri === here.uri ? undefined : (first.path ?? first.uri);
  if (mode === "replace") {
    return path === undefined ? report(diagnostics["redefined-element"], values) : report(diagnostics["redefined-element-of-other-file"], { ...values, path });
  }
  const isMerged =
    kind === "style" &&
    name !== KIND_DEFAULTS &&
    !(readsScript && facts.slice(0, fact).some((earlier) => !earlier.amends && earlier.readsScript));
  const entries = isMerged ? WARNINGS : ERRORS;
  if (path === undefined) return droppedParent ? report(entries.sameWithParent, { ...values, parent: droppedParent }) : report(entries.same, values);
  return droppedParent ? report(entries.otherWithParent, { ...values, path, parent: droppedParent }) : report(entries.other, { ...values, path });
}

const isRefusedKindName = ({ kind, name }: DefinitionFact): boolean =>
  name === KIND_DEFAULTS && isLibraryFunctionName(kind);

const appliesToNothing = (fact: DefinitionFact): boolean => isRefusedKindName(fact) || namesRootStyle(fact.kind, fact.name);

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
    if (first === undefined || appliesToNothing(facts[first]!)) return [];
    const outcomes: GroupOutcome[] = isBuiltIn(read, facts[first]!)
      ? [redefinition(first, facts, builtinReport(facts[first]!))]
      : [];
    if (repeats.length === 0) return outcomes;
    const at = place(first, facts[first]!.from);
    return [
      ...outcomes,
      ...repeats.map((fact) => redefinition(fact, facts, repeatReport(fact, facts, at, place(fact, facts[fact]!.from)))),
    ];
  },
};
