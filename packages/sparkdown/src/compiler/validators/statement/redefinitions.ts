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
import type { AmendMode, DefinitionShape } from "../../types/definitionTypes";
import {
  DECLARATION_PLACEMENT_CODE,
  DiagnosticSeverity,
  DUPLICATE_NAME_CODE,
  REDEFINITION_CODE,
  type RedefinitionData,
} from "../../types/diagnosticTypes";
import type { FactPlace, GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY } from "../inputTables";
import { builtinKindShape, hasFixedFields, isRecursiveType } from "../tables/definitionProperties";
import { AMENDMENT_NODES } from "../syntax/amendHeaderForm";

interface WrittenProperty {
  key: string;
  at: number;
  text: string;
  isDeclared: boolean;
  inner?: readonly WrittenProperty[];
}

export interface DefinitionFact {
  kind: string;
  name: string;
  target: string;
  mode: AmendMode;
  form: string;
  droppedParent?: string;
  readsScript: boolean;
  properties?: readonly WrittenProperty[];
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

const propertiesOf = (
  fields: readonly ConfigField[],
  text: (from: number, to: number) => string,
  base: number,
): WrittenProperty[] =>
  fields.flatMap((field) => {
    if (field.kind === "item" || field.key.startsWith("$")) return [];
    const at = field.modifiersFrom ?? field.keySpan.from;
    const block = field.kind === "field" && field.value.kind === "table" && field.value.form === "block" ? field.value : null;
    return {
      key: field.key,
      at: at - base,
      text: text(at, field.keySpan.to),
      isDeclared: field.declared !== undefined,
      ...(block ? { inner: propertiesOf(block.fields, text, base) } : {}),
    };
  });

function shapeOfProperties(properties: readonly WrittenProperty[]): DefinitionShape {
  return { keys: Object.fromEntries(properties.map(({ key, inner }) => [key, inner ? shapeOfProperties(inner) : {}])) };
}

function newProperties(properties: readonly WrittenProperty[], known: readonly DefinitionShape[]): WrittenProperty[] {
  if (known.length === 0 || known.some((shape) => shape.open)) return [];
  return properties.flatMap((property) => {
    if (property.isDeclared) return [];
    const inside = known.flatMap(({ keys }) => (keys && Object.hasOwn(keys, property.key) ? [keys[property.key]!] : []));
    if (inside.length === 0) return property;
    return property.inner ? newProperties(property.inner, inside) : [];
  });
}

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
  const { properties, readsScript } =
    !kindNode || kind === "style"
      ? node.inTree((define, text) => {
          const { fields } = readDefine(define, text);
          return {
            properties: propertiesOf(fields, text, define.from - node.from),
            readsScript: kind === "style" && readsScriptValue(fields),
          };
        })
      : { properties: [], readsScript: false };
  return {
    kind,
    name: kindNode ? named : KIND_DEFAULTS,
    target,
    mode: "override",
    form: `override ${target} { … }`,
    droppedParent: defineParentNode(node)?.text().trim(),
    readsScript,
    ...(kindNode ? {} : { properties }),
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
    if (node.parent || amendKeywordNode(node)) return [];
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
  place: (fact: number) => FactPlace,
): DiagnosticSeverity {
  const { kind, name, readsScript } = facts[fact]!;
  const isError =
    kind === "style" && name !== KIND_DEFAULTS
      ? readsScript && facts.slice(0, fact).some((earlier) => earlier.readsScript)
      : kind !== "screen" && (!OWN_KEYWORD_KINDS.has(kind) || place(fact).uri !== place(0).uri);
  return isError ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning;
}

function addedProperties(fact: number, facts: readonly DefinitionFact[], read: ProjectReadView) {
  const { kind, properties, from } = facts[fact]!;
  if (!properties || hasFixedFields(kind) || isRecursiveType(read, kind)) return [];
  const builtin = builtinKindShape(read, kind);
  const earlier = facts.slice(0, fact).map((definition) => shapeOfProperties(definition.properties ?? []));
  return newProperties(properties, builtin ? [builtin, ...earlier] : earlier).map(({ at, text }) => ({
    at: at - from,
    text,
  }));
}

function redefinition(
  fact: number,
  facts: readonly DefinitionFact[],
  read: ProjectReadView,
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
  const declare = addedProperties(fact, facts, read);
  const data: RedefinitionData = {
    redefinition: { write: mode, before, ...(declare.length > 0 ? { declare } : {}) },
    expect: target,
  };
  return {
    kind: "diagnostic",
    fact,
    from,
    to,
    code: REDEFINITION_CODE,
    severity,
    message: `Redefinition of ${shown}, previously defined ${where}. Use \`${form}\` to ${purpose} it.${left}`,
    suppressedBy: [DECLARATION_PLACEMENT_CODE, DUPLICATE_NAME_CODE],
    ...(droppedParent ? {} : { data }),
  };
}

export const REDEFINITIONS: GroupValidator<DefinitionFact> = {
  name: "redefinitions",
  facts: DEFINITION_HEADERS,
  check(_key, facts, read, place) {
    const [first, ...later] = facts;
    if (!first) return [];
    const outcomes: GroupOutcome[] = isBuiltIn(read, first)
      ? [redefinition(0, facts, read, "in the built-in definitions", DiagnosticSeverity.Warning)]
      : [];
    if (later.length === 0) return outcomes;
    const at = place(0, first.from);
    return [
      ...outcomes,
      ...later.map((fact, i) =>
        redefinition(i + 1, facts, read, previousPlace(at, place(i + 1, fact.from)), repeatSeverity(i + 1, facts, place)),
      ),
    ];
  },
};
