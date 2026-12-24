import type { Define, ValueMap } from "../../vm";
import { inheritDefaults } from "../builtins/builtinStructs";
import { getContextEntry } from "../syntax/contextEntries";
import { SYNTH_TYPE, type SynthValues } from "../types/inspectionTypes";
import type { DefineSite, SparkProgram } from "../types/programTypes";
import { buildDefinesContext, levelProps, readProgramDefine } from "./buildContextFromStory";

interface RuntimeValues {
  readonly defines: readonly Define[];
  readonly amendments: readonly (DefineSite & { readonly fields: ValueMap })[];
}

export function synthValuesOf(
  { defines, amendments }: RuntimeValues,
  program: SparkProgram,
  builtin: Record<string, unknown> | undefined,
): SynthValues {
  const defaults = inheritDefaults(getContextEntry(buildDefinesContext(defines, SYNTH_TYPE), SYNTH_TYPE, "$default"), builtin);
  return {
    resolve: (binding) => (binding === "$default" ? defaults : readProgramDefine(defines, program, binding, defaults)),
    written: ({ uri, line }) => {
      const ran = amendments.find((amendment) => amendment.uri === uri && amendment.line === line);
      return ran && levelProps(ran.fields);
    },
  };
}
