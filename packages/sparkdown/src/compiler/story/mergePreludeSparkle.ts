import type { CompiledPrelude } from "../builtins/preludeTypes";
import type { SparkProgram } from "../types/programTypes";

export function mergePreludeSparkle(
  program: SparkProgram,
  sparkle: CompiledPrelude["sparkle"],
  copies: WeakMap<object, object>,
): void {
  for (const kind of ["layouts", "screens", "components"] as const) {
    const trees = sparkle[kind];
    if (!trees) continue;
    program.sparkle ??= {};
    program.sparkle[kind] ??= {};
    for (const [name, tree] of Object.entries(trees) as [string, object][]) {
      let copy = copies.get(tree);
      if (!copy) {
        copy = structuredClone(tree);
        copies.set(tree, copy);
      }
      program.sparkle[kind]![name] = copy as any;
    }
  }
}
