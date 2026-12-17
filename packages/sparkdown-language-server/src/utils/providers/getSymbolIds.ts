import { SparkdownAnnotations } from "@impower/sparkdown/src/compiler/classes/SparkdownCombinedAnnotator";

export const getSymbolIds = (
  annotations: SparkdownAnnotations,
  symbol: { from: number; to: number },
): { symbolIds?: string[]; interdependentIds?: string[] } => {
  const r = annotations.references.iter();
  while (r.value) {
    if (r.from === symbol.from && r.to === symbol.to) {
      return {
        symbolIds: r.value.type.symbolIds,
        interdependentIds: r.value.type.interdependentIds,
      };
    }
    r.next();
  }
  return {};
};
