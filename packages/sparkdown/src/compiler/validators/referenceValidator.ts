import type { Reference } from "../classes/annotators/ReferenceAnnotator";
import { UNRESOLVED_VARIABLE_CODE } from "../types/DiagnosticCode";
import { DiagnosticSeverity } from "../types/SparkDiagnostic";
import type { SparkSelector } from "../types/SparkSelector";
import { CHARACTER_ALIAS_ID } from "../utils/characterAliasOwners";
import {
  clauseWordKindMessage,
  transitionBesideUsingMessage,
  transitionWithoutUsingMessage,
} from "../utils/clauseWordKind";
import { type CloseMatchData } from "../utils/closeMatch";
import { formatList } from "../utils/formatList";
import { missingAssetData, type MissingAssetData } from "../utils/missingAsset";
import { readProperty } from "../utils/readProperty";
import { typedImageTypes } from "../utils/resolveImageReference";
import type { AnnotationItem, Outcome, ProjectReadView, StatementValidator } from "./contracts";
import { CONFIGURED_DEFINITIONS, DECLARED_PARENT_TYPE } from "./inputTables";
import { CHARACTER_ALIAS_TABLE, CHARACTER_NAME_OWNERS } from "./tables/characterNames";
import {
  declarationKeyOf,
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  POSSIBLE_STRING_IDENTIFIERS,
  SCHEMA_SCALAR_TYPES,
} from "./tables/declarationExpectations";
import { LAYER_NAME } from "./tables/layerNames";
import { CALLABLE, CLOSE_MATCH, RESOLVED_SELECTOR, type ResolvedSelector, selectorKeyOf } from "./tables/lookups";
import { PICTURED_CHARACTER } from "./tables/pictureOwners";

export const REFERENCE_CODES = {
  missingHandler: "missing-handler",
  aliasForm: "alias-form",
  aliasConflict: "alias-conflict",
  builtinConflict: "builtin-conflict",
  unresolvedName: "unresolved-name",
  notAssignable: "not-assignable",
  imageAndVideo: "image-and-video",
  ambiguousAlias: "ambiguous-alias",
  layerAndCharacter: "layer-and-character",
  otherKind: "other-kind",
  invalidValue: "invalid-property-value",
  propertyType: "property-type",
} as const;

const layoutElementName = (selector: SparkSelector | undefined) => {
  if (selector?.displayType !== "layer" || !selector.name) {
    return undefined;
  }
  const [name, instance, ...rest] = selector.name.split("#");
  if (rest.length > 0 || (instance !== undefined && !/^\d+$/.test(instance))) {
    return undefined;
  }
  return name || undefined;
};

const checkReference = (item: AnnotationItem<Reference>, read: ProjectReadView): Outcome[] => {
  const reference = item.value;
  const outcomes: Outcome[] = [];
  const { from, to } = item;
  const report = (
    code: string,
    severity: DiagnosticSeverity,
    message: string,
    data?: Partial<CloseMatchData & MissingAssetData>,
  ) => {
    outcomes.push({
      kind: "diagnostic",
      from,
      to,
      code,
      severity,
      message: { kind: "markdown", value: message },
      ...(data ? { data } : {}),
    });
  };
  const missingAmong = (name: string, type: string | undefined, types: readonly string[]) => {
    const data = {
      ...read.get(CLOSE_MATCH, [name, types]),
      ...missingAssetData(name, type),
    };
    return Object.keys(data).length > 0 ? data : undefined;
  };
  if (reference.usage === "handler") {
    const name = reference.symbolIds?.[0];
    if (name && !read.get(CALLABLE, name)) {
      report(
        REFERENCE_CODES.missingHandler,
        DiagnosticSeverity.Warning,
        `Cannot find function \`${name}\` for this handler — define \`function ${name}() … end\`, or use an inline handler \`{ … }\``,
      );
    }
    return outcomes;
  }
  if (reference.declaration === "character_alias") {
    const id = reference.symbolIds?.[0];
    if (id === undefined) {
      report(REFERENCE_CODES.aliasForm, DiagnosticSeverity.Error, `An alias is a quoted name in a list: \`aliases = { "STRANGER" }\``);
      return outcomes;
    }
    const alias = id.slice(CHARACTER_ALIAS_ID.length);
    if (!alias) {
      report(REFERENCE_CODES.aliasForm, DiagnosticSeverity.Error, `An alias cannot be empty`);
      return outcomes;
    }
    const owner = reference.assigned?.name ?? "";
    const own = read.entry("character", owner) as { name?: unknown; aliases?: unknown } | undefined;
    if (alias === owner || alias === own?.name) {
      report(
        REFERENCE_CODES.aliasConflict,
        DiagnosticSeverity.Error,
        `\`${alias}\` already names this character, so it cannot be one of its aliases`,
      );
    } else if (Array.isArray(own?.aliases) && own.aliases.indexOf(alias) !== own.aliases.lastIndexOf(alias)) {
      report(REFERENCE_CODES.aliasConflict, DiagnosticSeverity.Error, `\`${alias}\` is listed more than once in these aliases`);
    } else {
      const other = read.get(CHARACTER_NAME_OWNERS, alias).find((name) => name !== owner);
      if (other) {
        report(
          REFERENCE_CODES.aliasConflict,
          DiagnosticSeverity.Error,
          `\`${alias}\` names the character \`${other}\`, so it cannot be an alias of \`${owner}\``,
        );
      }
    }
    return outcomes;
  }
  if (reference.asset) {
    const { types, name, typed } = reference.asset;
    const declared = types.some((type) => typedImageTypes(type).some((table) => read.has(table, name)));
    if (declared && !typed) {
      outcomes.push({ kind: "suppress", from, to, code: UNRESOLVED_VARIABLE_CODE });
    } else if (!declared && typed) {
      report(
        REFERENCE_CODES.unresolvedName,
        DiagnosticSeverity.Warning,
        `Cannot find ${types[0]} named \`${name}\``,
        missingAmong(name, types[0], types),
      );
    }
  }
  if (reference.symbolIds) {
    for (const symbolId of reference.symbolIds) {
      if (
        (reference.declaration === "const" || reference.declaration === "var" || reference.declaration === "param") &&
        read.get(CONFIGURED_DEFINITIONS, "builtins")?.[symbolId]
      ) {
        report(
          REFERENCE_CODES.builtinConflict,
          DiagnosticSeverity.Error,
          `Cannot declare ${reference.declaration} named \`${symbolId}\`:\nConflicts with builtin type \`${symbolId}\``,
        );
      }
    }
  }
  if (reference.selectors) {
    const declaration = declarationKeyOf(reference.assigned);
    const expectedSelectorTypes = read.get(EXPECTED_SELECTOR_TYPES, declaration);
    if (expectedSelectorTypes.includes("color")) {
      outcomes.push({ kind: "color", from, to });
    }
    const selector = reference.selectors[0];
    let found: ResolvedSelector | undefined;
    for (const s of reference.selectors) {
      const resolved = read.get(RESOLVED_SELECTOR, selectorKeyOf(s, expectedSelectorTypes));
      if (resolved) {
        found = resolved;
      }
    }
    const aliasMatches = (found ? [] : reference.selectors)
      .filter((s) => s.property === "aliases" && s.value)
      .map((s) => read.get(CHARACTER_ALIAS_TABLE, s.value!));
    const aliasOwners =
      aliasMatches.find((owners) => owners.length === 1) ?? aliasMatches.find((owners) => owners.length > 1) ?? [];
    const layer = layoutElementName(selector);
    if (
      reference.stylingStringIdentifier &&
      selector?.name &&
      read.get(POSSIBLE_STRING_IDENTIFIERS, declaration).includes(selector.name)
    ) {
    } else if (found) {
      if (expectedSelectorTypes.length > 0 && found.typed && !expectedSelectorTypes.includes(found.type as string)) {
        report(
          REFERENCE_CODES.notAssignable,
          DiagnosticSeverity.Warning,
          `Type '${found.type}' is not assignable to type ${formatList([...expectedSelectorTypes])}`,
        );
      }
      const name = selector?.name;
      if (
        name &&
        selector.types?.includes("video") &&
        read.has("video", name) &&
        selector.types.some((type) => type !== "video" && read.has(type, name))
      ) {
        report(
          REFERENCE_CODES.imageAndVideo,
          DiagnosticSeverity.Error,
          `\`${name}\` is defined as both an image and a video, so \`[[show]]\` and \`[[animate]]\` cannot tell which to display: rename one of them`,
        );
      }
    } else if (aliasOwners.length === 1) {
    } else if (aliasOwners.length > 1) {
      const cue = selector?.displayName ?? reference.selectors.find((s) => s.property === "aliases")!.value;
      const either = (items: readonly string[], last: string) =>
        `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`;
      report(
        REFERENCE_CODES.ambiguousAlias,
        DiagnosticSeverity.Warning,
        `\`${cue}\` is an alias of ${either(
          aliasOwners.map((owner) => `\`${owner}\``),
          "and",
        )}, so this line names none of them: write ${either(
          aliasOwners.map((owner) => `\`${cue} as ${owner}\``),
          "or",
        )} to say who speaks`,
      );
    } else if (layer !== undefined && read.get(LAYER_NAME, layer)) {
      if (reference.castTarget && read.get(PICTURED_CHARACTER, selector!.name!)) {
        report(
          REFERENCE_CODES.layerAndCharacter,
          DiagnosticSeverity.Warning,
          `\`${selector!.name}\` names a layer and a character. \`hide\` and \`animate\` use the layer.`,
        );
      }
    } else if (reference.castTarget && selector?.name && read.get(PICTURED_CHARACTER, selector.name)) {
    } else if (
      reference.declaration === "define_type_name" &&
      selector?.types?.some((type) => read.get(DECLARED_PARENT_TYPE, type))
    ) {
    } else if (reference.otherKind && selector?.name && read.has(reference.otherKind.kind, selector.name)) {
      report(
        REFERENCE_CODES.otherKind,
        DiagnosticSeverity.Error,
        reference.otherKind.refusal
          ? transitionWithoutUsingMessage(selector.name, reference.otherKind.refusal)
          : reference.otherKind.beside !== undefined
            ? transitionBesideUsingMessage(selector.name, reference.otherKind.beside)
            : clauseWordKindMessage(selector.name, reference.otherKind.kind, reference.otherKind.word),
      );
    } else {
      const validDescription =
        selector && (selector.displayName || selector.name)
          ? selector.displayType
            ? `${selector.displayType} named \`${selector.displayName || selector.name}\``
            : selector.types && selector.types.length > 0
              ? `${selector.types[0]} named \`${selector.displayName || selector.name}\``
              : expectedSelectorTypes.length > 0
                ? `${expectedSelectorTypes[0]} named \`${selector.displayName || selector.name}\``
                : `\`${selector.displayName || selector.name}\``
          : selector && selector.types
            ? `type named \`${selector.types[0]}\``
            : `type`;
      const type = selector?.displayType || selector?.types?.[0] || expectedSelectorTypes[0];
      const invalidStylingStringIdentifier = reference.stylingStringIdentifier && !type;
      const searched = selector?.types && selector.types.length > 0 ? selector.types : expectedSelectorTypes;
      report(
        invalidStylingStringIdentifier ? REFERENCE_CODES.invalidValue : REFERENCE_CODES.unresolvedName,
        invalidStylingStringIdentifier ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
        invalidStylingStringIdentifier ? `Invalid property value` : `Cannot find ${validDescription}`,
        !invalidStylingStringIdentifier && selector?.name && !selector.name.includes(".")
          ? missingAmong(selector.name, type, searched)
          : undefined,
      );
    }
  } else if (reference.assigned) {
    const declaration = reference.assigned;
    const structType = declaration.type;
    const structName = declaration.name || "$default";
    const structProperty = declaration.property;
    if (structType && structProperty) {
      const struct = read.entry(structType, structName);
      if (struct) {
        const definedPropertyValue = readProperty(structProperty, struct);
        if (definedPropertyValue !== undefined) {
          const key = declarationKeyOf(declaration);
          const expected = read.get(EXPECTED_PROPERTY_VALUE, key);
          if (expected && typeof definedPropertyValue !== expected.typeOf) {
            const scalarTypes = read.get(SCHEMA_SCALAR_TYPES, key);
            if (!scalarTypes?.includes(typeof definedPropertyValue)) {
              report(
                REFERENCE_CODES.propertyType,
                DiagnosticSeverity.Error,
                `Cannot assign '${typeof definedPropertyValue}' to '${expected.label}' property`,
              );
            }
          }
        }
      }
    }
  }
  return outcomes;
};

export const REFERENCE_VALIDATOR: StatementValidator<AnnotationItem<Reference>> = {
  name: "references",
  items: { annotations: "references" },
  suppresses: [UNRESOLVED_VARIABLE_CODE],
  check: (item, read) => checkReference(item, read),
};
