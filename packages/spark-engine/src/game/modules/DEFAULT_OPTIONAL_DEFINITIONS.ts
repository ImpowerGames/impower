import { combineStructMap } from "../core/utils/combineStructMap";
import { audioOptionalDefinitions } from "./audio/audioOptionalDefinitions";
import { uiOptionalDefinitions } from "./ui/uiOptionalDefinitions";

export const DEFAULT_OPTIONAL_DEFINITIONS = combineStructMap(
  audioOptionalDefinitions(),
  uiOptionalDefinitions(),
);
