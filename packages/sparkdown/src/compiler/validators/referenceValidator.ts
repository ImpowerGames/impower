import { assetCollisionReport } from "../diagnostics/compilerDiagnostics";
import type { Reference } from "../documents/annotators/ReferenceAnnotator";
import {
  formatList,
  missingAssetData,
  type CloseMatchData,
  type MissingAssetData,
} from "../diagnostics/messageFormatting";
import { CHARACTER_ALIAS_ID, nameText } from "../syntax/dialogue";
import { otherClauseKindReport } from "../syntax/directives";
import { OWN_KEYWORD_KINDS } from "../syntax/defineSyntax";
import { typedImageTypes } from "../syntax/imageResolution";
import { ASSET_TYPES } from "../syntax/styleConstants";
import { isStdLibFunctionName } from "../../program/stdlib/StdLibSignatures";
import { DiagnosticSeverity, UNRESOLVED_VARIABLE_CODE, type AssetCollision, type Reported } from "../types/diagnosticTypes";
import { SYNTH_TYPE } from "../types/inspectionTypes";
import type { SparkSelector } from "../types/programTypes";
import type {
  AnnotationItem,
  Outcome,
  ProjectReadView,
  StatementValidator,
} from "./contracts";
import { validationDiagnostic } from "./syntax/validationOutcome";
import { ASSET_COLLISIONS, DECLARED_PARENT_TYPE } from "./inputTables";
import {
  CHARACTER_ALIAS_TABLE,
  CHARACTER_NAME_OWNERS,
} from "./tables/characterNames";
import {
  type AssignedValueType,
  type DeclarationKey,
  declarationKeyOf,
  EXPECTED_PROPERTY_VALUE,
  EXPECTED_SELECTOR_TYPES,
  satisfiesExpectedType,
  SCHEMA_SCALAR_TYPES,
  WRITTEN_VALUE_TYPE,
} from "./tables/declarationExpectations";
import { isRecursiveType } from "./tables/definitionProperties";
import { LAYER_NAME } from "./tables/layerNames";
import {
  CALLABLE,
  CLOSE_MATCH,
  RESOLVED_SELECTOR,
  selectorKeyOf,
  type ResolvedSelector,
} from "./tables/lookups";
import { PICTURED_CHARACTER } from "./tables/pictureOwners";

const isNoPicture = (type: string, name: string) => type === "image" && name === "none";

export const ASSET_COLLISION_CODE = "asset-collision";

export const REFERENCE_CODES = {
  missingHandler: "missing-handler",
  aliasConflict: "alias-conflict",
  unresolvedName: "unresolved-name",
  notAssignable: "not-assignable",
  imageAndVideo: "image-and-video",
  ambiguousAlias: "ambiguous-alias",
  layerAndCharacter: "layer-and-character",
  propertyType: "property-type",
} as const;

interface ReportOutcome {
  (reported: Reported): void;
  (code: string, severity: DiagnosticSeverity, message: string, data?: Partial<CloseMatchData & MissingAssetData>): void;
}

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

const missingAmong = (
  read: ProjectReadView,
  name: string,
  type: string | undefined,
  types: readonly string[],
) => {
  const data = {
    ...read.get(CLOSE_MATCH, [name, types]),
    ...missingAssetData(name, type),
  };
  return Object.keys(data).length > 0 ? data : undefined;
};

function checkCharacterAlias(
  reference: Reference,
  read: ProjectReadView,
  report: ReportOutcome,
): void {
  const id = reference.symbolIds?.[0];
  const alias = id?.slice(CHARACTER_ALIAS_ID.length);
  if (!alias) return;
  const owner = reference.assigned?.name ?? "";
  const own = read.entry("character", owner) as
    | { name?: unknown; aliases?: unknown }
    | undefined;
  if (alias === owner || alias === nameText(own?.name)) {
    report(
      REFERENCE_CODES.aliasConflict,
      DiagnosticSeverity.Error,
      `\`${alias}\` already names this character, so it cannot be one of its aliases`,
    );
  } else if (
    Array.isArray(own?.aliases) &&
    own.aliases.indexOf(alias) !== own.aliases.lastIndexOf(alias)
  ) {
    report(
      REFERENCE_CODES.aliasConflict,
      DiagnosticSeverity.Error,
      `\`${alias}\` is listed more than once in these aliases`,
    );
  } else {
    const other = read
      .get(CHARACTER_NAME_OWNERS, alias)
      .find((name) => name !== owner);
    if (other) {
      report(
        REFERENCE_CODES.aliasConflict,
        DiagnosticSeverity.Error,
        `\`${alias}\` names the character \`${other}\`, so it cannot be an alias of \`${owner}\``,
      );
    }
  }
}

function checkResolvedSelector(
  selector: SparkSelector | undefined,
  found: ResolvedSelector,
  expectedSelectorTypes: readonly string[],
  read: ProjectReadView,
  report: ReportOutcome,
): void {
  if (
    expectedSelectorTypes.length > 0 &&
    found.typed &&
    !expectedSelectorTypes.includes(found.type as string)
  ) {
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
}

function reportAmbiguousAlias(
  reference: Reference,
  selector: SparkSelector | undefined,
  aliasOwners: readonly string[],
  report: ReportOutcome,
): void {
  const cue =
    selector?.displayName ??
    reference.selectors!.find((s) => s.property === "aliases")!.value;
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
}

function describeUnresolvedSelector(
  selector: SparkSelector | undefined,
  expectedSelectorTypes: readonly string[],
): string {
  const display = selector?.displayName || selector?.name;
  if (selector && display) {
    if (selector.displayType) return `${selector.displayType} named \`${display}\``;
    if (selector.types && selector.types.length > 0) {
      return `${selector.types[0]} named \`${display}\``;
    }
    if (expectedSelectorTypes.length > 0) {
      return `${expectedSelectorTypes[0]} named \`${display}\``;
    }
    return `\`${display}\``;
  }
  if (selector?.types) return `type named \`${selector.types[0]}\``;
  return "type";
}

function isSuppressedUnresolved(
  reference: Reference,
  selector: SparkSelector | undefined,
  read: ProjectReadView,
): boolean {
  if (
    reference.castTarget &&
    selector?.name &&
    read.get(PICTURED_CHARACTER, selector.name)
  ) {
    return true;
  }
  if (
    reference.declaration === "define_type_name" &&
    selector?.types?.some((type) => read.get(DECLARED_PARENT_TYPE, type))
  ) {
    return true;
  }
  return !!reference.colorKeyword;
}

function reportUnresolvedSelector(
  reference: Reference,
  selector: SparkSelector | undefined,
  expectedSelectorTypes: readonly string[],
  read: ProjectReadView,
  report: ReportOutcome,
): void {
  if (isSuppressedUnresolved(reference, selector, read)) {
    return;
  }
  if (
    reference.otherKind &&
    selector?.name &&
    read.has(reference.otherKind.kind, selector.name)
  ) {
    report(otherClauseKindReport(selector.name, reference.otherKind));
    return;
  }
  const type =
    selector?.displayType || selector?.types?.[0] || expectedSelectorTypes[0];
  const searched =
    selector?.types && selector.types.length > 0
      ? selector.types
      : expectedSelectorTypes;
  report(
    REFERENCE_CODES.unresolvedName,
    DiagnosticSeverity.Warning,
    `Cannot find ${describeUnresolvedSelector(selector, expectedSelectorTypes)}`,
    selector?.name && !selector.name.includes(".")
      ? missingAmong(read, selector.name, type, searched)
      : undefined,
  );
}

function checkSelectors(
  reference: Reference,
  expectedSelectorTypes: readonly string[],
  read: ProjectReadView,
  report: ReportOutcome,
): void {
  const selectors = reference.selectors!;
  const selector = selectors[0];
  let found: ResolvedSelector | undefined;
  for (const s of selectors) {
    const resolved = read.get(
      RESOLVED_SELECTOR,
      selectorKeyOf(s, expectedSelectorTypes),
    );
    if (resolved) found = resolved;
  }
  if (found) {
    checkResolvedSelector(selector, found, expectedSelectorTypes, read, report);
    return;
  }
  const aliasMatches = selectors
    .filter((s) => s.property === "aliases" && s.value)
    .map((s) => read.get(CHARACTER_ALIAS_TABLE, s.value!));
  const aliasOwners =
    aliasMatches.find((owners) => owners.length === 1) ??
    aliasMatches.find((owners) => owners.length > 1) ??
    [];
  if (aliasOwners.length === 1) return;
  if (aliasOwners.length > 1) {
    reportAmbiguousAlias(reference, selector, aliasOwners, report);
    return;
  }
  const layer = layoutElementName(selector);
  if (layer !== undefined && read.get(LAYER_NAME, layer)) {
    if (reference.castTarget && read.get(PICTURED_CHARACTER, selector!.name!)) {
      report(
        REFERENCE_CODES.layerAndCharacter,
        DiagnosticSeverity.Warning,
        `\`${selector!.name}\` names a layer and a character. \`hide\` and \`animate\` use the layer.`,
      );
    }
    return;
  }
  reportUnresolvedSelector(reference, selector, expectedSelectorTypes, read, report);
}

export function wrongPropertyType(
  declaration: DeclarationKey,
  assigned: AssignedValueType,
  read: ProjectReadView,
): { code: string; severity: DiagnosticSeverity; message: string } | undefined {
  const expected = read.get(EXPECTED_PROPERTY_VALUE, declaration);
  if (!expected || (assigned.cssText && declaration[0] === "style")) return undefined;
  const taken = read.get(SCHEMA_SCALAR_TYPES, declaration);
  const isNumberForWord = expected.words && assigned.holdsNumber && taken !== undefined;
  if (!isNumberForWord && satisfiesExpectedType(assigned, expected)) return undefined;
  const found = isNumberForWord ? "number" : assigned.typeOf;
  if (taken?.includes(found)) return undefined;
  return {
    code: REFERENCE_CODES.propertyType,
    severity: DiagnosticSeverity.Error,
    message: `Cannot assign '${found}' to '${expected.label}' property`,
  };
}

function checkPropertyValue(
  declaration: ReturnType<typeof declarationKeyOf>,
  written: string,
  read: ProjectReadView,
  report: ReportOutcome,
): void {
  const [type, name] = declaration;
  if (name === "$default" || !(isRecursiveType(read, type) || OWN_KEYWORD_KINDS.has(type) || type === SYNTH_TYPE)) return;
  const assigned = read.get(WRITTEN_VALUE_TYPE, [...declaration, written]);
  const wrong = assigned && wrongPropertyType(declaration, assigned, read);
  if (wrong) report(wrong.code, wrong.severity, wrong.message);
}

const COLLIDING_TYPES: readonly string[] = ASSET_TYPES;

function referencedAsset(reference: Reference): { types: readonly string[]; name: string } | undefined {
  if (reference.asset) return reference.asset;
  if (reference.usage || reference.amends || reference.kind !== "read") return undefined;
  const types: string[] = [];
  let name = "";
  for (const id of reference.symbolIds ?? []) {
    const dot = id.indexOf(".");
    const type = id.slice(0, Math.max(dot, 0));
    if (!COLLIDING_TYPES.includes(type)) continue;
    types.push(type);
    name = id.slice(dot + 1);
  }
  return name ? { types, name } : undefined;
}

const offsetFromAssetRoot = (value: unknown): number | undefined => {
  const reference = value as Reference;
  return reference.root !== undefined && referencedAsset(reference) ? reference.root : undefined;
};

function collisionOf(item: AnnotationItem<Reference>, read: ProjectReadView): AssetCollision | undefined {
  const asset = item.rootIsLocal ? undefined : referencedAsset(item.value);
  if (!asset) return undefined;
  const { types, name } = asset;
  const collisions = read.get(ASSET_COLLISIONS, name);
  if (collisions.length === 0) return undefined;
  for (const type of types.flatMap(typedImageTypes)) {
    if (!read.has(type, name)) continue;
    const image = type === "filteredimage" ? read.entry(type, name)?.image : undefined;
    const shown =
      image?.$name === name
        ? typedImageTypes(image.$type ?? "image").find((table) => read.has(table, name))
        : type;
    return collisions.find((collision) => collision.table === shown);
  }
  return undefined;
}

const checkReference = (
  item: AnnotationItem<Reference>,
  read: ProjectReadView,
  emit: (key: string, fact: true) => void,
): Outcome[] => {
  const reference = item.value;
  const outcomes: Outcome[] = [];
  const { from, to } = item;
  const report: ReportOutcome = (worded: Reported | string, severity: DiagnosticSeverity = DiagnosticSeverity.Error, message: string = "", data?: object) => {
    outcomes.push(
      typeof worded === "string"
        ? {
            kind: "diagnostic",
            from,
            to,
            code: worded,
            severity,
            message: { value: message, kind: "markdown" },
            ...(data ? { data } : {}),
          }
        : validationDiagnostic(worded, from, to),
    );
  };
  const collision = collisionOf(item, read);
  if (collision) {
    outcomes.push({ kind: "diagnostic", from, to, code: ASSET_COLLISION_CODE, ...assetCollisionReport(collision) });
    emit(`${collision.table}/${collision.name}`, true);
  }
  if (reference.usage === "handler") {
    const name = reference.symbolIds?.[0];
    if (name && !read.get(CALLABLE, name)) {
      const value =
        !reference.called && isStdLibFunctionName(name)
          ? `\`${name}\` is a library function, which a handler runs only as a call — write \`${name}(…)\`, or use an inline handler \`{ … }\``
          : `Cannot find function \`${name}\` for this handler — define \`function ${name}() … end\`, or use an inline handler \`{ … }\``;
      outcomes.push({
        kind: "diagnostic",
        from,
        to,
        code: REFERENCE_CODES.missingHandler,
        severity: DiagnosticSeverity.Warning,
        message: { value, kind: "markdown" },
        supersedes: [UNRESOLVED_VARIABLE_CODE],
        ...(reference.called ? { onlySuperseding: true as const } : {}),
      });
    }
    return outcomes;
  }
  if (reference.declaration === "character_alias") {
    checkCharacterAlias(reference, read, report);
    return outcomes;
  }
  if (reference.asset) {
    const { types, name } = reference.asset;
    const declared = types.some((type) =>
      typedImageTypes(type).some((table) => read.has(table, name)),
    );
    if (!declared && !isNoPicture(types[0]!, name)) {
      report(
        REFERENCE_CODES.unresolvedName,
        DiagnosticSeverity.Warning,
        `Cannot find ${types[0]} named \`${name}\``,
        missingAmong(read, name, types[0], types),
      );
    }
  }
  if (reference.member) {
    const { kind, name } = reference.member;
    if (!read.has(kind, name)) {
      report(
        REFERENCE_CODES.unresolvedName,
        DiagnosticSeverity.Warning,
        `Cannot find ${kind} named \`${name}\``,
        missingAmong(read, name, kind, [kind]),
      );
    }
    return outcomes;
  }
  const declaration = declarationKeyOf(reference.assigned);
  const expectedSelectorTypes = read.get(EXPECTED_SELECTOR_TYPES, declaration);
  if (!reference.prop && expectedSelectorTypes.includes("color")) {
    outcomes.push({ kind: "color", from, to });
  }
  if (reference.selectors) {
    checkSelectors(reference, expectedSelectorTypes, read, report);
  } else if (reference.prop) {
    checkPropertyValue(declaration, item.written, read, report);
  }
  return outcomes;
};

export const REFERENCE_VALIDATOR: StatementValidator<
  AnnotationItem<Reference>,
  true
> = {
  name: "references",
  items: { annotations: "references" },
  offsetFromRoot: offsetFromAssetRoot,
  check: checkReference,
};
