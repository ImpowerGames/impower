import type { ProgramRoot } from "../../program/ProgramRoot";
import type { DefinitionLayerByName } from "../types/definitionTypes";
import type { ParsedText } from "../types/documentTypes";

export const BUILTINS_PRELUDE_URI = "file:///__builtins__.sd";

export interface CompiledPrelude {
  context: Record<string, any>;
  written: Record<string, any>;
  definitionLayers: DefinitionLayerByName;
  root: ProgramRoot | undefined;
  sparkle: Record<string, any>;
  parsed: ParsedText | undefined;
}

export interface PreludeProvider {
  readonly uri: string;
  readonly text: string;
  compiled(): CompiledPrelude;
  globalNames(): ReadonlySet<string>;
  typeNames(): ReadonlySet<string>;
}
