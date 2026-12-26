import type { ProgramRoot } from "../../program/ProgramRoot";
import type { AnnotationsByPlace } from "../lint/definitionAnnotationTypes";
import type { LuauUnit } from "../typecheck/bridge/LuauDocumentChecker";
import type { SparkdownCompilerConfig } from "../types/configTypes";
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

export interface BuiltinTypes {
  annotations: AnnotationsByPlace;
  declares: LuauUnit;
}

export interface PreludeProvider {
  readonly uri: string;
  readonly text: string;
  compiled(): CompiledPrelude;
  globalNames(): ReadonlySet<string>;
  typeNames(): ReadonlySet<string>;
  types(): BuiltinTypes;
}

export const unseededPrelude = (
  { useBuiltinsPrelude, seedBuiltinsIntoStory }: SparkdownCompilerConfig,
  prelude: PreludeProvider,
): PreludeProvider | undefined =>
  useBuiltinsPrelude !== false && !seedBuiltinsIntoStory ? prelude : undefined;
