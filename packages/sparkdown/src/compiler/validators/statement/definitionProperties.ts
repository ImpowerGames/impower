import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { closeMatchDataOf } from "../../diagnostics/messageFormatting";
import { isNil } from "../../lower/define/configDefineEval";
import { type ConfigField, type ConfigValue, readDefine } from "../../lower/define/configDefineReading";
import type { SourceSpan } from "../../lower/define/structSource";
import { amendKeywordNode, amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { defineHeader, defineWrittenKindNode, isConfigDefineKind, LIST_ITEM, nestedBlocks, OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { hasFixedFields } from "../../syntax/fixedFields";
import { luauKeyText, quoteLuauString } from "../../syntax/ruleNames";
import type { RedundantDeclareData, UnknownPropertyData } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { isRemovedUiSetting } from "../script/configUiScaling";
import { amendHeaderProblem } from "../syntax/amendHeaderForm";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { amendsWholeKind, isDefined } from "./amendTargets";
import diagnostics from "./definitionProperties.diagnostics.ts";
import {
  isRecursiveType,
  ITEM,
  knownDefinitionProperties,
  type KnownProperty,
  type PropertyOwner,
} from "../tables/definitionProperties";
import { declaredAt, heldKinds, isDescribed, type KeyedField, type Level, levelsInField, listedIn, namesKey, ownLevel, suggestedIn, takesAnyKey } from "../tables/heldDefinitions";
import { fallsOnWhole, hasOwnValue, inheritedFrom } from "../tables/ownValues";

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

export const listedMatches = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(", ");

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
      checkLevel(definition, reading.fields, [ownLevel(read, type, name, amends)]);
      return definition.outcomes;
    });
  },
};

const tablesAround = (value: ConfigValue, tables: readonly string[], key: string): readonly string[] =>
  value.kind === "table" && value.form === "table" ? [...tables, key] : tables;

function checkLevel(
  definition: CheckedDefinition,
  fields: readonly ConfigField[],
  levels: readonly Level[],
  tables: readonly string[] = [],
): void {
  if (!levels.some(isDescribed)) return;
  const hasItems = fields.some((field) => field.kind === "item");
  const ignoresKeys = !definition.keepsKeysBesideItems && hasItems;
  for (const field of fields) {
    if (field.kind === "item") {
      const key = field.number === undefined ? LIST_ITEM : `[${field.number}]`;
      checkValue(definition, field, levels, tablesAround(field.value, tables, key));
    } else if (field.kind === "field" && field.numberKey) {
      checkValue(definition, field, levels, tablesAround(field.value, tables, `[${field.key}]`));
    } else if (!ignoresKeys && !field.key.startsWith("$")) {
      checkField(definition, field, levels, tables, hasItems);
    }
  }
}

function declaredBefore(level: Level, key: string): KnownProperty | undefined {
  const { amends, isHeld } = level;
  const property = declaredAt(level, key);
  const isDeclaredHere = !isHeld && property?.ownedHere && (!amends || property.amended);
  return isDeclaredHere ? undefined : property;
}

function checkField(
  definition: CheckedDefinition,
  field: KeyedField,
  levels: readonly Level[],
  tables: readonly string[],
  isBesideItems: boolean,
): void {
  if (field.declared) {
    const property = levels.flatMap((level) => declaredBefore(level, field.key) ?? [])[0];
    if (!property) return;
    definition.outcomes.push(redundantDeclare(definition, field, field.declared, property.owner));
  } else if (!levels.some((level) => namesKey(level, field) || takesAnyKey(level))) {
    if (!isReportedElsewhere(definition, levels[0]!.path, field.key)) {
      definition.outcomes.push(unknownProperty(definition, field, levels, tables));
    }
    return;
  }
  if (field.kind === "field") {
    if (definition.overrides || !isBesideItems) checkNil(definition, field, levels);
    checkValue(definition, field, levels, tablesAround(field.value, tables, luauKeyText(field.key)));
  }
}

function checkNil(
  { read, type, name, base, overrides, outcomes }: CheckedDefinition,
  { key, declared, value }: Extract<ConfigField, { kind: "field" }>,
  levels: readonly Level[],
): void {
  const path = [...levels[0]!.path, key];
  if (declared || value.kind !== "scalar" || value.reported || !isNil(value.expr)) return;
  if (name === KIND_DEFAULTS || isConfigDefineKind(type) || path.includes(ITEM) || levels.some(({ isHeld, known, fixed }) => isHeld && (known.described || fixed))) return;
  if (overrides && (hasOwnValue(read, type, name, path) || fallsOnWhole(read, type, name, path))) return;
  const property = declaredAt(levels[0]!, key);
  const source = inheritedFrom(read, type, name, path, property && (property.owner.name ?? KIND_DEFAULTS));
  outcomes.push(validationDiagnostic(nilReport(overrides, ownerText({ type, name }), path.map(luauKeyText).join("."), source), value.span.from - base, value.span.to - base));
}

function nilReport(overrides: boolean, owner: string, property: string, source: PropertyOwner | undefined): Reported {
  if (!source) return overrides ? report(diagnostics["nil-changes-nothing"], { owner, property }) : report(diagnostics["nil-outside-override"]);
  if (source.name === undefined) {
    return report(diagnostics[overrides ? "nil-changes-nothing-inherited-from-kind" : "nil-outside-override-inherited-from-kind"], { owner, property, kind: source.type });
  }
  return report(diagnostics[overrides ? "nil-changes-nothing-inherited" : "nil-outside-override-inherited"], { owner, property, source: ownerText(source) });
}

function checkValue(
  definition: CheckedDefinition,
  field: Extract<ConfigField, { kind: "field" | "item" }>,
  around: readonly Level[],
  tables: readonly string[],
): void {
  if (field.value.kind !== "table") return;
  const levels = levelsInField(definition.read, around, field);
  const listed = listedIn(levels, field.value);
  if (listed.kind === "table") checkLevel(definition, listed.fields, levels, tables);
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
  const declared = report(diagnostics["redundant-declare"], { property: field.key, owner: ownerText(owner) });
  return { ...validationDiagnostic(declared, at.from - definition.base, at.to - definition.base), data };
}

function unknownProperty(
  definition: CheckedDefinition,
  { key, keySpan, keyInBrackets, modifiersFrom }: KeyedField,
  levels: readonly Level[],
  tables: readonly string[],
): Outcome {
  const { read, type, name, text } = definition;
  const written = text(keySpan.from, keySpan.to);
  const modifiers = modifiersFrom === undefined ? "" : text(modifiersFrom, keySpan.from);
  const suggestion = suggestedIn(read, levels, key);
  const suggested = suggestion?.path?.join(".") ?? suggestion?.key;
  const isPosition = written.startsWith("(");
  const near = suggestion && !suggestion.path ? [suggestion.key, ...(suggestion.others ?? [])] : [];
  const close = isPosition ? near.map((name) => `(${name})`) : near;
  const placed = suggestion?.blocks ? [nestedBlocks(suggestion.blocks, luauKeyText(suggestion.key))] : close;
  const [match, ...others] = isPosition ? close : close.map(keyInBrackets ? quoteLuauString : luauKeyText);
  const data: UnknownPropertyData = {
    ...(match === undefined ? {} : closeMatchDataOf(key, match, others)),
    unknownProperty: {
      name: key,
      ...(suggested ? { suggestion: suggested } : {}),
      ...(tables.length === 0 ? { declareBefore: modifiers } : {}),
    },
    expect: written,
  };
  const unknown = unknownReport(
    { property: key, owner: heldKinds(levels)?.join(" | ") ?? ownerText({ type, name }) },
    placed,
    tables.length > 0 ? { block: nestedBlocks(tables, `declare ${luauKeyText(key)} = …`) } : { declaration: `${modifiers}${written}` },
  );
  return { ...validationDiagnostic(unknown, keySpan.from - definition.base, keySpan.to - definition.base), data };
}

function unknownReport(
  unknown: { property: string; owner: string },
  suggested: readonly string[],
  remedy: { block: string } | { declaration: string },
): Reported {
  const [match] = suggested;
  const matches = listedMatches(suggested);
  if ("block" in remedy) {
    const values = { ...unknown, ...remedy };
    if (match === undefined) return report(diagnostics["unknown-property-in-table"], values);
    return suggested.length === 1
      ? report(diagnostics["unknown-property-in-table-with-match"], { ...values, match })
      : report(diagnostics["unknown-property-in-table-with-matches"], { ...values, matches });
  }
  const values = { ...unknown, ...remedy };
  if (match === undefined) return report(diagnostics["unknown-property"], values);
  return suggested.length === 1
    ? report(diagnostics["unknown-property-with-match"], { ...values, match })
    : report(diagnostics["unknown-property-with-matches"], { ...values, matches });
}
