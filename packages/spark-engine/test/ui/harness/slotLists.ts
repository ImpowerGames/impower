import type { BodyNode, SlotNode, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { bodyChildLists } from "../../../src/game/modules/ui/utils/bodyChildren";

export type SlotLists = Record<string, string[]>;

const slotIn = (nodes: readonly BodyNode[]): SlotNode | undefined => {
  for (const node of nodes) {
    const slot =
      node.kind === "slot" ? node : slotIn(bodyChildLists(node).flatMap(([, children]) => [...(children ?? [])]));
    if (slot) {
      return slot;
    }
  }
  return undefined;
};

export function listInSlots(program: Pick<SparkProgram, "sparkle">, lists: SlotLists): void {
  for (const [name, entries] of Object.entries(lists)) {
    const slot = slotIn(program.sparkle?.layouts?.[name]?.children ?? []);
    if (!slot) {
      throw new Error(`\`${name}\` has no slot to list layouts in.`);
    }
    slot.entries = entries;
  }
}
