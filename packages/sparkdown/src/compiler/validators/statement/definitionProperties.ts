import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { closeMatchDataOf } from "../../diagnostics/messageFormatting";
import { isNil } from "../../lower/define/configDefineEval";
import { type ConfigField, type ConfigValue, readDefine } from "../../lower/define/configDefineReading";
import { listedKeyframes } from "../../lower/define/definitionShape";
import type { SourceSpan } from "../../lower/define/structSource";
import { amendKeywordNode, amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { defineHeader, defineWrittenKindNode, isConfigDefineKind, LIST_ITEM, nestedBlocks, OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { luauKeyText, quoteLuauString } from "../../syntax/ruleNames";
import {
  DiagnosticSeverity,
  REDUNDANT_DECLARE_CODE,
  type RedundantDeclareData,
  UNKNOWN_PROPERTY_CODE,
  type UnknownPropertyData,
} from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { isRemovedUiSetting } from "../script/configUiScaling";
import { amendHeaderProblem } from "../syntax/amendHeaderForm";
import { amendsWholeKind, isDefined } from "./amendTargets";
import {
  hasFixedFields,
  isNamedByType,
  ITEM,
  isRecursiveType,
  knownDefinitionProperties,
  type KnownDefinitionProperties,
  type KnownProperty,
  knownProperty,
  type PropertyOwner,
  suggestedProperty,
  takesNewKeys,
} from "../tables/definitionProperties";
import { fallsOnWhole, hasOwnValue, inheritedFrom } from "../tables/ownValues";

const NIL_CHANGES_NOTHING_CODE = "nil-changes-nothing";

type KeyedField = Exclude<ConfigField, { kind: "item" }>;

interface CheckedDefinition {
  read: ProjectReadView;
  type: string;
  name: string;
  text: (from: number, to: number) => string;
  base: number;
  keepsKeysBesideItems: boolean;
  amends: boolean;
  overrides: boolean;
  outcomes: Outcome[];
}

const isReportedElsewhere = ({ type, name }: CheckedDefinition, path: readonly string[], key: string): boolean =>
  hasFixedFields(type) || isRemovedUiSetting(type, name, path, key);

export const ownerText = ({ type, name }: PropertyOwner): string =>
  name === undefined || name === KIND_DEFAULTS ? type : `${type} \`${name}\``;

const checkedTarget = (node: NodeView): Required<PropertyOwner> | undefined => {
  const kind = defineWrittenKindNode(node)?.text().trim();
  const name = getDescendent("LuauDefineName", defineHeader(node) ?? node)?.text().trim();
  if (!name) return undefined;
  if (kind) return { type: kind, name };
  return amendsWholeKind(node) ? { type: name, name: KIND_DEFAULTS } : undefined;
};

export const oneOf = (names: readonly string[]): string =>
  `${names.length > 1 ? "one of " : ""}${names.map((name) => `\`${name}\``).join(", ")}`;

export const DEFINITION_PROPERTIES: StatementValidator<NodeView> = {
  name: "definition-properties",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    const target = checkedTarget(node);
    if (!target) return [];
    const { type, name } = target;
    if (OWN_KEYWORD_KINDS.has(type) || isRecursiveType(read, type)) return [];
    const amends = amendKeywordNode(node) !== null;
    if (amends && amendHeaderProblem(node)) return [];
    if (amends && name !== KIND_DEFAULTS && !isDefined(read, type, name)) return [];
    if (!knownDefinitionProperties(read, type, name, [], amends).described) return [];
    return node.inTree((define, text) => {
      const reading = readDefine(define, text);
      const definition: CheckedDefinition = {
        read,
        type,
        name,
        text,
        base: define.from - node.from,
        keepsKeysBesideItems: !("kind" in reading),
        amends,
        overrides: amendModeOf(define, text) === "override",
        outcomes: [],
      };
      checkLevel(definition, reading.fields, []);
      return definition.outcomes;
    });
  },
};

const tablesAround = (value: ConfigValue, tables: readonly string[], key: string): readonly string[] =>
  value.kind === "table" && value.form === "table" ? [...tables, key] : tables;

function checkLevel(
  definition: CheckedDefinition,
  fields: readonly ConfigField[],
  path: readonly string[],
  tables: readonly string[] = [],
): void {
  const known = knownDefinitionProperties(definition.read, definition.type, definition.name, path, definition.amends);
  if (!known.described && !known.written) return;
  const ignoresKeys = !definition.keepsKeysBesideItems && fields.some((field) => field.kind === "item");
  for (const field of fields) {
    if (field.kind === "item") {
      const key = field.number === undefined ? LIST_ITEM : `[${field.number}]`;
      checkValue(definition, field.value, [...path, "0"], tablesAround(field.value, tables, key));
    } else if (!ignoresKeys && !field.key.startsWith("$")) {
      checkField(definition, field, known, path, tables);
    }
  }
}

function checkField(
  definition: CheckedDefinition,
  field: KeyedField,
  known: KnownDefinitionProperties,
  path: readonly string[],
  tables: readonly string[],
): void {
  const property = knownProperty(known, definition.type, field.key);
  const isKnown = property !== undefined || isNamedByType(known, field.key);
  if (field.declared) {
    if (!property || (property.ownedHere && (!definition.amends || property.amended))) return;
    definition.outcomes.push(redundantDeclare(definition, field, field.declared, property.owner));
  } else if (!isKnown) {
    if (!takesNewKeys(known) && !isReportedElsewhere(definition, path, field.key)) {
      definition.outcomes.push(unknownProperty(definition, field, known, path, tables));
    }
    if (!takesNewKeys(known)) return;
  }
  if (field.kind === "field") {
    checkNil(definition, field, property, [...path, field.key]);
    if (!isKnown) return;
    checkValue(definition, field.value, [...path, field.key], tablesAround(field.value, tables, luauKeyText(field.key)));
  }
}

function checkNil(
  { read, type, name, base, overrides, outcomes }: CheckedDefinition,
  { declared, value }: Extract<ConfigField, { kind: "field" }>,
  property: KnownProperty | undefined,
  path: readonly string[],
): void {
  if (declared || value.kind !== "scalar" || value.reported || !isNil(value.expr)) return;
  if (name === KIND_DEFAULTS || isConfigDefineKind(type) || path.includes(ITEM)) return;
  if (overrides && (hasOwnValue(read, type, name, path) || fallsOnWhole(read, type, name, path))) return;
  const written = path.map(luauKeyText).join(".");
  const definition = ownerText({ type, name });
  const source = inheritedFrom(read, type, name, path, property && (property.owner.name ?? KIND_DEFAULTS));
  const why = overrides ? `${definition} has no \`${written}\` of its own` : "it only removes a value in an `override`";
  const keeps = source && `, and ${definition} keeps the \`${written}\` it inherits from ${source.name === undefined ? `the kind \`${type}\`` : ownerText(source)}`;
  outcomes.push({
    kind: "diagnostic",
    from: value.span.from - base,
    to: value.span.to - base,
    code: NIL_CHANGES_NOTHING_CODE,
    severity: DiagnosticSeverity.Warning,
    message: `\`nil\` changes nothing here: ${why}. Leave this line out${keeps ?? ""}.`,
  });
}

function checkValue(
  definition: CheckedDefinition,
  value: ConfigValue,
  path: readonly string[],
  tables: readonly string[],
): void {
  const listed = listedKeyframes(definition.type, path, value);
  if (listed.kind === "table") checkLevel(definition, listed.fields, path, tables);
}

function redundantDeclare(
  definition: CheckedDefinition,
  field: KeyedField,
  at: SourceSpan,
  owner: PropertyOwner,
): Outcome {
  const data: RedundantDeclareData = {
    redundantDeclare: { name: field.key },
    expect: definition.text(at.from, at.to),
  };
  return {
    kind: "diagnostic",
    from: at.from - definition.base,
    to: at.to - definition.base,
    code: REDUNDANT_DECLARE_CODE,
    severity: DiagnosticSeverity.Warning,
    message: `Property \`${field.key}\` is already declared by ${ownerText(owner)}; remove \`declare\` to override it.`,
    data,
  };
}

function unknownProperty(
  definition: CheckedDefinition,
  { key, keySpan, keyInBrackets, modifiersFrom }: KeyedField,
  known: KnownDefinitionProperties,
  path: readonly string[],
  tables: readonly string[],
): Outcome {
  const { read, type, name, text, amends } = definition;
  const written = text(keySpan.from, keySpan.to);
  const modifiers = modifiersFrom === undefined ? "" : text(modifiersFrom, keySpan.from);
  const suggestion = suggestedProperty(read, type, name, path, key, amends, known.written?.keys);
  const suggested = suggestion?.path?.join(".") ?? suggestion?.key;
  const close = suggestion && !suggestion.path ? [suggestion.key, ...(suggestion.others ?? [])] : [];
  const placed = suggestion?.blocks ? [nestedBlocks(suggestion.blocks, luauKeyText(suggestion.key))] : close;
  const [match, ...others] = close.map(keyInBrackets ? quoteLuauString : luauKeyText);
  const data: UnknownPropertyData = {
    ...(match === undefined ? {} : closeMatchDataOf(key, match, others)),
    unknownProperty: {
      name: key,
      ...(suggested ? { suggestion: suggested } : {}),
      ...(tables.length === 0 ? { declareBefore: modifiers } : {}),
    },
    expect: written,
  };
  const problem = `Cannot add property \`${key}\` to ${ownerText({ type, name })}.`;
  const question = placed.length > 0 ? ` Did you mean ${oneOf(placed)}?` : "";
  const remedy = tables.length
    ? `write it in a block instead of a table: \`${nestedBlocks(tables, `declare ${luauKeyText(key)} = …`)}\`.`
    : `write \`declare ${modifiers}${written}\`.`;
  return {
    kind: "diagnostic",
    from: keySpan.from - definition.base,
    to: keySpan.to - definition.base,
    code: UNKNOWN_PROPERTY_CODE,
    severity: DiagnosticSeverity.Warning,
    message: `${problem}${question} To add it on purpose, ${remedy}`,
    data,
  };
}
