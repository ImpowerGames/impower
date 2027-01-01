import { isBuiltinElement } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { builtinElementCompletions } from "./builtinElementHelp";

export const styledNames = (program: SparkProgram | undefined): Set<string> =>
  new Set([
    ...Object.keys(program?.sparkle?.layouts ?? {}),
    ...Object.keys(program?.sparkle?.components ?? {}),
    ...builtinElementCompletions().map((item) => item.label).filter(isBuiltinElement),
  ]);
