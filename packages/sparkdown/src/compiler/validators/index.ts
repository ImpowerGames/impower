export { collectLayerNames } from "./collectLayerNames";
export { finishedProgramView } from "./programView";
export { getExpectedSelectorTypes } from "./getExpectedSelectorTypes";
export {
  hasFixedFields,
  isRecursiveType,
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
export { definitionKinds, isDefinitionKind } from "./statement/amendTargets";
export { type DefinedTarget } from "./opaque/definitionReadings";
export { picturedCharacters } from "./picturedCharacters";
export { resolveSelector } from "./resolveSelector";
export { REDEFINITION_CODES } from "./statement/redefinitions";
export { default as startSceneDiagnostics } from "./statement/startScene.diagnostics.ts";
export {
  kindSetByNew,
  newPropertyKeyAt,
  newPropertyPlaceAt,
  type NewPropertyKey,
  type NewPropertyPlace,
  type ProgramScript,
} from "./opaque/newProperties";
