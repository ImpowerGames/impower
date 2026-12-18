import type { ProgramRoot } from "../../program/ProgramRoot";
import type { ParsedText } from "../classes/SparkdownDocumentRegistry";

export const BUILTINS_PRELUDE_URI = "file:///__builtins__.sd";

export interface CompiledPrelude {
  context: Record<string, any>;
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
