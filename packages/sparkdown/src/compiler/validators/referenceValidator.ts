import { assetCollisionReport } from "../diagnostics/compilerDiagnostics";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import { UNRESOLVED_VARIABLE_CODES } from "../diagnostics/unresolvedNames";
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
import type { AssetCollision } from "../types/diagnosticTypes";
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
import diagnostics from "./referenceValidator.diagnostics.ts";

const isNoPicture = (type: string, name: string) => type === "image" && name === "none";

export const UNRESOLVED_REFERENCE_CODES: ReadonlySet<string> = new Set(
  [diagnostics["unresolved-name"], diagnostics["unresolved-name-of-any-type"], diagnostics["unresolved-type-name"], diagnostics["unresolved-type"]].map(({ code }) => code),
);

type PushReport = (reported: Reported, data?: Partial<CloseMatchData & MissingAssetData>) => void;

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
  push: PushReport,
): void {
  const id = reference.symbolIds?.[0];
  const alias = id?.slice(CHARACTER_ALIAS_ID.length);
  if (!alias) return;
  const owner = reference.assigned?.name ?? "";
  const own = read.entry("character", owner) as
    | { name?: unknown; aliases?: unknown }
    | undefined;
  if (alias === owner || alias === nameText(own?.name)) {
    push(report(diagnostics["alias-of-own-name"], { alias }));
  } else if (
    Array.isArray(own?.aliases) &&
    own.aliases.indexOf(alias) !== own.aliases.lastIndexOf(alias)
  ) {
    push(report(diagnostics["repeated-alias"], { alias }));
  } else {
    const other = read
      .get(CHARACTER_NAME_OWNERS, alias)
      .find((name) => name !== owner);
    if (other) push(report(diagnostics["alias-of-other-character"], { alias, character_other: other, character: owner }));
  }
}

function checkResolvedSelector(
  selector: SparkSelector | undefined,
  found: ResolvedSelector,
  expectedSelectorTypes: readonly string[],
  read: ProjectReadView,
  push: PushReport,
): void {
  if (
    expectedSelectorTypes.length > 0 &&
    found.typed &&
    !expectedSelectorTypes.includes(found.type as string)
  ) {
    push(report(diagnostics["not-assignable"], { type: found.type as string, types_expected: formatList([...expectedSelectorTypes])! }));
  }
  const name = selector?.name;
  if (
    name &&
    selector.types?.includes("video") &&
    read.has("video", name) &&
    selector.types.some((type) => type !== "video" && read.has(type, name))
  ) {
    push(report(diagnostics["image-and-video"], { name }));
  }
}

function reportAmbiguousAlias(
  reference: Reference,
  selector: SparkSelector | undefined,
  aliasOwners: readonly string[],
  push: PushReport,
): void {
  const cue =
    selector?.displayName ??
    reference.selectors!.find((s) => s.property === "aliases")!.value;
  push(
    report(diagnostics["ambiguous-alias"], {
      cue: cue!,
      characters: aliasOwners.slice(0, -1).map((owner) => `\`${owner}\``).join(", "),
      character_last: aliasOwners.at(-1)!,
      cues: aliasOwners.map((owner) => `${cue} as ${owner}`),
    }),
  );
}

function unresolvedSelector(selector: SparkSelector | undefined, expectedSelectorTypes: readonly string[]): Reported {
  const name = selector?.displayName || selector?.name;
  if (selector && name) {
    const type = selector.displayType || selector.types?.[0] || expectedSelectorTypes[0];
    return type ? report(diagnostics["unresolved-name"], { type, name }) : report(diagnostics["unresolved-name-of-any-type"], { name });
  }
  return selector?.types ? report(diagnostics["unresolved-type-name"], { type: selector.types[0]! }) : report(diagnostics["unresolved-type"]);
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
  push: PushReport,
): void {
  if (isSuppressedUnresolved(reference, selector, read)) {
    return;
  }
  if (
    reference.otherKind &&
    selector?.name &&
    read.has(reference.otherKind.kind, selector.name)
  ) {
    push(otherClauseKindReport(selector.name, reference.otherKind));
    return;
  }
  const type =
    selector?.displayType || selector?.types?.[0] || expectedSelectorTypes[0];
  const searched =
    selector?.types && selector.types.length > 0
      ? selector.types
      : expectedSelectorTypes;
  push(
    unresolvedSelector(selector, expectedSelectorTypes),
    selector?.name && !selector.name.includes(".")
      ? missingAmong(read, selector.name, type, searched)
      : undefined,
  );
}

function checkSelectors(
  reference: Reference,
  expectedSelectorTypes: readonly string[],
  read: ProjectReadView,
  push: PushReport,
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
    checkResolvedSelector(selector, found, expectedSelectorTypes, read, push);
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
    reportAmbiguousAlias(reference, selector, aliasOwners, push);
    return;
  }
  const layer = layoutElementName(selector);
  if (layer !== undefined && read.get(LAYER_NAME, layer)) {
    if (reference.castTarget && read.get(PICTURED_CHARACTER, selector!.name!)) {
      push(report(diagnostics["layer-and-character"], { name: selector!.name! }));
    }
    return;
  }
  reportUnresolvedSelector(reference, selector, expectedSelectorTypes, read, push);
}

export function wrongPropertyType(
  declaration: DeclarationKey,
  assigned: AssignedValueType,
  read: ProjectReadView,
): Reported | undefined {
  const expected = read.get(EXPECTED_PROPERTY_VALUE, declaration);
  if (!expected || (assigned.cssText && declaration[0] === "style")) return undefined;
  const taken = read.get(SCHEMA_SCALAR_TYPES, declaration);
  const isNumberForWord = expected.words && assigned.holdsNumber && taken !== undefined;
  if (!isNumberForWord && satisfiesExpectedType(assigned, expected)) return undefined;
  const found = isNumberForWord ? "number" : assigned.typeOf;
  if (taken?.includes(found)) return undefined;
  return report(diagnostics["property-type"], { type: found, type_expected: expected.label });
}

function checkPropertyValue(
  declaration: ReturnType<typeof declarationKeyOf>,
  written: string,
  read: ProjectReadView,
  push: PushReport,
): void {
  const [type, name] = declaration;
  if (name === "$default" || !(isRecursiveType(read, type) || OWN_KEYWORD_KINDS.has(type) || type === SYNTH_TYPE)) return;
  const assigned = read.get(WRITTEN_VALUE_TYPE, [...declaration, written]);
  const wrong = assigned && wrongPropertyType(declaration, assigned, read);
  if (wrong) push(wrong);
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
  const push: PushReport = (reported, data) => {
    outcomes.push({ ...validationDiagnostic(reported, from, to), ...(data ? { data } : {}) });
  };
  const collision = collisionOf(item, read);
  if (collision) {
    outcomes.push({ kind: "diagnostic", from, to, ...assetCollisionReport(collision) });
    emit(`${collision.table}/${collision.name}`, true);
  }
  if (reference.usage === "handler") {
    const name = reference.symbolIds?.[0];
    if (name && !read.get(CALLABLE, name)) {
      const isLibraryFunction = !reference.called && isStdLibFunctionName(name);
      outcomes.push({
        ...validationDiagnostic(report(diagnostics[isLibraryFunction ? "library-function-as-handler" : "missing-handler"], { name }), from, to),
        supersedes: UNRESOLVED_VARIABLE_CODES,
        ...(reference.called ? { onlySuperseding: true as const } : {}),
      });
    }
    return outcomes;
  }
  if (reference.declaration === "character_alias") {
    checkCharacterAlias(reference, read, push);
    return outcomes;
  }
  if (reference.asset) {
    const { types, name } = reference.asset;
    const declared = types.some((type) =>
      typedImageTypes(type).some((table) => read.has(table, name)),
    );
    if (!declared && !isNoPicture(types[0]!, name)) {
      push(report(diagnostics["unresolved-name"], { type: types[0]!, name }), missingAmong(read, name, types[0], types));
    }
  }
  if (reference.member) {
    const { kind, name } = reference.member;
    if (!read.has(kind, name)) {
      push(report(diagnostics["unresolved-name"], { type: kind, name }), missingAmong(read, name, kind, [kind]));
    }
    return outcomes;
  }
  const declaration = declarationKeyOf(reference.assigned);
  const expectedSelectorTypes = read.get(EXPECTED_SELECTOR_TYPES, declaration);
  if (!reference.prop && expectedSelectorTypes.includes("color")) {
    outcomes.push({ kind: "color", from, to });
  }
  if (reference.selectors) {
    checkSelectors(reference, expectedSelectorTypes, read, push);
  } else if (reference.prop) {
    checkPropertyValue(declaration, item.written, read, push);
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
