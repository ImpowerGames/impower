import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { closeMatchDataOf, closeMatches, type CloseMatchData } from "../../diagnostics/messageFormatting";
import { isAuthoredLuauName } from "../../lint/luauNames";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import { isLuauName, quoteLuauString, RESERVED } from "../../syntax/ruleNames";
import type { DefinitionShapes } from "../../typecheck/bridge/definitionShapes";
import type { UndeclaredProperty } from "../../typecheck/bridge/unitDiagnostics";
import type { SparkProgram } from "../../types/programTypes";
import type { ProjectReadView } from "../contracts";
import { finishedProgramView, type LiveInputs } from "../programView";
import type { StoreValue } from "./definitionAnnotationTypes";
import { listedMatches, ownerText } from "../statement/definitionProperties";
import { mayBeUnlisted } from "../statement/definitionValues";
import { type HeldFields, NOTHING_HELD } from "./heldFields";
import {
  type ArgumentCounts,
  type ExpectedType,
  expectedType,
  functionCounts,
  isNamedByType,
  isRecursiveType,
  knownDefinitionProperties,
  knownProperty,
  leavesNamesToChecker,
  makerCounts,
  mayComeFromFile,
  type NamedIn,
  propertyOwner,
  suggestedFixedField,
  suggestedProperty,
  takesNewKeys,
  type WrittenSignatures,
  type WrittenTypes,
} from "../tables/definitionProperties";
import { keptShapeOf } from "../tables/keptShapes";
import { type AssignedValueType, WRITTEN_VALUE_TYPE } from "../tables/declarationExpectations";
import diagnostics from "./undeclaredProperties.diagnostics.ts";

export interface ProgramDefinitions extends DefinitionShapes {
  view: ProjectReadView;
  typeNames: readonly string[];
  expectedType(type: string, name: string, path: readonly string[], zeros: readonly boolean[]): ExpectedType | undefined;
  functionCounts(type: string, name: string, path: readonly string[]): ArgumentCounts | undefined;
  makerCounts(type: string, name: string): ArgumentCounts | undefined;
  countsNamed(name: string): readonly ArgumentCounts[];
  givesFunctions(): boolean;
  ownerOf(type: string, name: string, path: readonly string[]): NamedIn | undefined;
  assignedType(type: string, name: string, property: string, written: string): AssignedValueType | undefined;
  storeValue(name: string): StoreValue | undefined;
  held: HeldFields;
}

export type PropertyUse = "read" | "write";

export interface UndeclaredReport {
  report: Reported;
  data?: CloseMatchData;
}

function useReport(use: PropertyUse, property: string, { owner, table }: { owner: string; table: string }, keys: readonly string[]): Reported {
  const [match] = keys;
  const matches = listedMatches(keys);
  if (use === "write") {
    if (match === undefined) return report(diagnostics["undeclared-property"], { property, owner });
    return keys.length === 1
      ? report(diagnostics["undeclared-property-with-match"], { property, owner, match })
      : report(diagnostics["undeclared-property-with-matches"], { property, owner, matches });
  }
  if (match === undefined) return report(diagnostics["undeclared-key"], { property, table });
  return keys.length === 1
    ? report(diagnostics["undeclared-key-with-match"], { property, table, match })
    : report(diagnostics["undeclared-key-with-matches"], { property, table, matches });
}

export function undeclaredReport(use: PropertyUse, key: string, holder: { owner: string; table: string }, keys: readonly string[], written: string): UndeclaredReport {
  const reported = useReport(use, key, holder, keys);
  if (keys.length === 0) return { report: reported };
  const [match, ...others] = written !== key ? keys.map(quoteLuauString) : keys;
  return { report: reported, data: { ...closeMatchDataOf(key, match!, others), expect: written } };
}

export function programDefinitions(
  program: SparkProgram,
  inputs: LiveInputs,
  assignedGlobals: readonly string[],
  written: WrittenTypes & WrittenSignatures,
  storeValue: (name: string) => StoreValue | undefined,
  heldIn: (view: ProjectReadView) => HeldFields = () => NOTHING_HELD,
): ProgramDefinitions {
  const view = finishedProgramView(program, inputs);
  const held = heldIn(view);
  const { context = {}, functionLocations = {}, sceneLocations = {}, knotLocations = {} } = program;
  const shadowing = new Set(assignedGlobals);
  const isType = (name: string): boolean =>
    Object.hasOwn(context, name) &&
    !shadowing.has(name) &&
    !OWN_KEYWORD_KINDS.has(name) &&
    ![functionLocations, sceneLocations, knotLocations].some((locations) => Object.hasOwn(locations, name));
  const hasTypes = (name: string): boolean => isType(name) && !isRecursiveType(view, name);
  const isKind = (name: string): boolean => hasTypes(name) && knownDefinitionProperties(view, name, KIND_DEFAULTS, [], true).described;
  const sources = { read: view, heldLines: held.linesOf.bind(held), holdsValue: held.holdsValue.bind(held), ...written, isKind };
  const types = { ...sources, found: new Map<string, string>(), ownNames: new Map<string, string>() };
  return {
    view,
    typeNames: Object.keys(context).filter((name) => isLuauName(name) && !RESERVED.has(name) && isType(name)),
    isType,
    shapeOf: (type, kept) => keptShapeOf(type, sources, kept),
    expectedType: (type, name, path, zeros) => (hasTypes(type) ? expectedType(types, type, name, path, zeros) : undefined),
    functionCounts: (type, name, path) => (hasTypes(type) ? functionCounts(types, type, name, path) : undefined),
    makerCounts: (type, name) => (hasTypes(type) ? makerCounts(types, type, name) : undefined),
    countsNamed: written.countsNamed,
    givesFunctions: written.givesFunctions,
    ownerOf: (type, name, path) => (hasTypes(type) ? propertyOwner(view, type, name, path) : undefined),
    assignedType: (type, name, property, written) => view.get(WRITTEN_VALUE_TYPE, [type, name, property, written]),
    storeValue,
    held,
  };
}

function suggestedKeys(
  view: ProjectReadView,
  { type, path: [name, ...path], added = [], key, hasFixedFields }: UndeclaredProperty,
  inBrackets: boolean,
  namedByType: readonly string[] = [],
): string[] {
  const suggestion = hasFixedFields
    ? suggestedFixedField(type, path, key)
    : suggestedProperty(view, type, name!, path, key, true, [...new Set([...added, ...namedByType])]);
  if (!suggestion) return [];
  if (!suggestion.path) {
    const keys = [suggestion.key, ...(suggestion.others ?? [])];
    return inBrackets ? keys : keys.filter(isLuauName);
  }
  const isInside = path.every((segment, at) => suggestion.path![at] === segment);
  const inner = suggestion.path.slice(path.length);
  return isInside && !inBrackets && inner.every(isLuauName) ? [inner.join(".")] : [];
}

export function undeclaredName(
  { view }: ProgramDefinitions,
  mayGiveName: (type: string, key: string) => boolean,
  { type, key }: UndeclaredProperty,
  use: PropertyUse,
  written: string,
): UndeclaredReport | undefined {
  if (key.startsWith("$") || !isAuthoredLuauName(key) || view.has(type, key) || mayBeUnlisted(view, type, key)) return undefined;
  const known = knownDefinitionProperties(view, type, KIND_DEFAULTS, [], true);
  if (knownProperty(known, type, key) || mayGiveName(type, key)) return undefined;
  const near = closeMatches(key, [...view.names(type), ...known.properties.map((property) => property.key)]);
  return undeclaredReport(use, key, { owner: type, table: type }, written !== key ? near : near.filter(isLuauName), written);
}

export const isFilePropertyOfKind = ({ type, path, key }: UndeclaredProperty): boolean =>
  path.length === 1 && path[0] === KIND_DEFAULTS && mayComeFromFile(type, key);

export function undeclaredProperty(
  { view }: ProgramDefinitions,
  undeclared: UndeclaredProperty,
  use: PropertyUse,
  written: string,
): UndeclaredReport | undefined {
  const { type, path, key, kinds, hasFixedFields } = undeclared;
  const [name, ...inner] = path;
  if (name === undefined || key.startsWith("$") || !isAuthoredLuauName(key)) return undefined;
  const known = knownDefinitionProperties(view, type, name, inner, true);
  if (!hasFixedFields && (knownProperty(known, type, key) || isNamedByType(known, key) || (takesNewKeys(known) && !leavesNamesToChecker(known)))) return undefined;
  const held = kinds?.join(" | ");
  const holder = { owner: held ?? ownerText({ type, name }), table: held ?? (name === KIND_DEFAULTS ? type : name) };
  return undeclaredReport(use, key, holder, suggestedKeys(view, undeclared, written !== key, known.written?.keys), written);
}
