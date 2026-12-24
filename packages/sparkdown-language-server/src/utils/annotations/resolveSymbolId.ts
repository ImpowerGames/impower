import { Reference } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownCompilerConfig } from "@impower/sparkdown/src/compiler/types";
import { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getExpectedSelectorTypes } from "@impower/sparkdown/src/compiler/validators";
import { resolveSelector } from "@impower/sparkdown/src/compiler/validators";
import { selectProperty } from "@impower/sparkdown/src/compiler/syntax";
import { finishedProgramView } from "@impower/sparkdown/src/compiler/validators";

export const resolveSymbolId = (
  refId: string,
  reference: Reference | undefined,
  scopePath: string | undefined,
  program: SparkProgram | undefined,
  config: SparkdownCompilerConfig | undefined,
) => {
  if (refId.startsWith("?.")) {
    if (!program || !reference?.selectors) {
      return null;
    }
    const view = finishedProgramView(program, { definitions: config?.definitions });
    const expectedSelectorTypes = getExpectedSelectorTypes(view, reference?.assigned);
    for (const selector of reference.selectors) {
      let [_, foundPath] = resolveSelector<any>(view, selector, expectedSelectorTypes);
      if (foundPath) {
        return foundPath;
      }
    }
  }
  if (refId.startsWith(".")) {
    return scopePath + refId;
  }
  if (refId.includes("..")) {
    const [obj, foundPath] = selectProperty(program?.context, refId);
    if (obj !== undefined) {
      return foundPath;
    }
  }
  return refId;
};
