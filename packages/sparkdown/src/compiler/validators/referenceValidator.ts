import type { Reference } from "../documents/annotators/ReferenceAnnotator";
import { UNRESOLVED_VARIABLE_CODE } from "../types/diagnosticTypes";
import { DiagnosticSeverity } from "../types/diagnosticTypes";
import type { SparkSelector } from "../types/programTypes";
import { CHARACTER_ALIAS_ID } from "../syntax/dialogue";
import { nameText } from "../syntax/dialogue";
import {
  clauseWordKindMessage,
  transitionBesideUsingMessage,
  transitionWithoutUsingMessage,
} from "../syntax/directives";
import { type CloseMatchData } from "../diagnostics/messageFormatting";
import { formatList } from "../diagnostics/messageFormatting";
import { missingAssetData, type MissingAssetData } from "../diagnostics/messageFormatting";
import { typedImageTypes } from "../syntax/imageResolution";
import type { AnnotationItem, Outcome, ProjectReadView, StatementValidator } from "./contracts";
import { DECLARED_PARENT_TYPE } from "./inputTables";
import { CHARACTER_ALIAS_TABLE, CHARACTER_NAME_OWNERS } from "./tables/characterNames";
import {
  ASSIGNED_VALUE_TYPE,
  declarationKeyOf,
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  SCHEMA_SCALAR_TYPES,
  satisfiesExpectedType,
} from "./tables/declarationExpectations";
import { LAYER_NAME } from "./tables/layerNames";
import { CALLABLE, CLOSE_MATCH, RESOLVED_SELECTOR, type ResolvedSelector, selectorKeyOf } from "./tables/lookups";
import { PICTURED_CHARACTER } from "./tables/pictureOwners";

export const REFERENCE_CODES = {
  missingHandler: "missing-handler",
  aliasConflict: "alias-conflict",
  unresolvedName: "unresolved-name",
  notAssignable: "not-assignable",
  imageAndVideo: "image-and-video",
  ambiguousAlias: "ambiguous-alias",
  layerAndCharacter: "layer-and-character",
  otherKind: "other-kind",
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
      message: { value: message, kind: "markdown" },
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
    const alias = id?.slice(CHARACTER_ALIAS_ID.length);
    if (!alias) return outcomes;
    const owner = reference.assigned?.name ?? "";
    const own = read.entry("character", owner) as { name?: unknown; aliases?: unknown } | undefined;
    if (alias === owner || alias === nameText(own?.name)) {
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
  const declaration = declarationKeyOf(reference.assigned);
  const expectedSelectorTypes = read.get(EXPECTED_SELECTOR_TYPES, declaration);
  if (!reference.prop && expectedSelectorTypes.includes("color")) {
    outcomes.push({ kind: "color", from, to });
  }
  if (reference.selectors) {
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
    if (found) {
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
    } else if (reference.colorKeyword) {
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
      const searched = selector?.types && selector.types.length > 0 ? selector.types : expectedSelectorTypes;
      report(
        REFERENCE_CODES.unresolvedName,
        DiagnosticSeverity.Warning,
        `Cannot find ${validDescription}`,
        selector?.name && !selector.name.includes(".") ? missingAmong(selector.name, type, searched) : undefined,
      );
    }
  } else if (reference.prop) {
    const assigned = read.get(ASSIGNED_VALUE_TYPE, declaration);
    if (assigned !== undefined) {
      const expected = read.get(EXPECTED_PROPERTY_VALUE, declaration);
      if (expected && !satisfiesExpectedType(assigned, expected)) {
        const scalarTypes = read.get(SCHEMA_SCALAR_TYPES, declaration);
        if (!scalarTypes?.includes(assigned.typeOf)) {
          report(
            REFERENCE_CODES.propertyType,
            DiagnosticSeverity.Error,
            `Cannot assign '${assigned.typeOf}' to '${expected.label}' property`,
          );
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
