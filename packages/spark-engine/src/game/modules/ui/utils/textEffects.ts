import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import type { TextEffect } from "@impower/sparkdown/src/compiler/types";
import type { TextInstruction } from "../../../core/types/Instruction";
import { setOwnEntry } from "../../../core/utils/ownEntry";
import type { UIContext } from "../media/PictureResolver";

export function textEffectsFor(
  context: UIContext,
  instructions: readonly TextInstruction[] | null | undefined,
): Record<string, TextEffect> | undefined {
  let effects: Record<string, TextEffect> | undefined;
  for (const instruction of instructions ?? []) {
    for (const entry of instruction.effects ?? []) {
      if (effects && Object.hasOwn(effects, entry.name)) {
        continue;
      }
      const def = getContextEntry(context as any, "texteffect", entry.name) as TextEffect | undefined;
      if (def) {
        setOwnEntry((effects ??= {}), entry.name, def);
      }
    }
  }
  return effects;
}
