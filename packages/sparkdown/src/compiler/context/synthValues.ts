import { inheritDefaults } from "../builtins/builtinStructs";
import { getContextEntry } from "../syntax/contextEntries";
import { SYNTH_TYPE, type SynthValues } from "../types/inspectionTypes";
import type { RuntimeValues, SparkProgram } from "../types/programTypes";
import { buildDefinesContext, levelProps, readProgramDefine } from "./buildContextFromStory";

export function synthValuesOf(
  { defines, amendments }: RuntimeValues,
  program: SparkProgram,
  builtin: Record<string, unknown> | undefined,
): SynthValues {
  const defaults = inheritDefaults(getContextEntry(buildDefinesContext(defines, SYNTH_TYPE), SYNTH_TYPE, "$default"), builtin);
  return {
    resolve: (binding) => (binding === "$default" ? defaults : readProgramDefine(defines, program, binding, defaults)),
    written: ({ uri, line }) => {
      const ran = amendments.findLast((amendment) => amendment.uri === uri && amendment.line === line);
      return ran && levelProps(ran.fields);
    },
  };
}
