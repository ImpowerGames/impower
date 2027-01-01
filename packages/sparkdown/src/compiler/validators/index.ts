export { collectLayerNames } from "./collectLayerNames";
export { finishedProgramView } from "./programView";
export { getExpectedSelectorTypes } from "./getExpectedSelectorTypes";
export { hasFixedFields } from "../syntax/fixedFields";
export {
  isRecursiveType,
  ITEM,
  definedValue,
  knownDefinitionProperties,
  knownProperty,
  suggestedProperty,
  takesNewKeys,
  type KnownDefinitionProperties,
  type KnownProperty,
  type PropertyOwner,
  type PropertySuggestion,
} from "./tables/definitionProperties";
export { levelsAt, takesAnyKey, type Level } from "./tables/heldDefinitions";
export { definitionKinds, isDefinitionKind } from "./statement/amendTargets";
export { type DefinedTarget } from "./opaque/definitionReadings";
export { picturedCharacters } from "./picturedCharacters";
export { resolveSelector } from "./resolveSelector";
export { REDEFINITION_CODES } from "./statement/redefinitions";
export { PART_STYLE_CODES } from "./statement/styleNames";
export { UNIQUE_NAME_CODES } from "./statement/uniqueNames";
export { default as startSceneDiagnostics } from "./statement/startScene.diagnostics.ts";
export {
  kindSetByNew,
  newPropertyKeyAt,
  newPropertyPlaceAt,
  newPropertyValueAt,
  type NewPropertyKey,
  type NewPropertyPlace,
  type ProgramScript,
} from "./opaque/newProperties";
