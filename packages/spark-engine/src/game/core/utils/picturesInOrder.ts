import { ownEntry } from "./ownEntry";
import type { ImageInstruction } from "../types/Instruction";
import type { Instructions } from "../types/Instructions";

export function picturesInOrder({ image = {}, imageOrder = [] }: Pick<Instructions, "image" | "imageOrder">): [string, ImageInstruction][] {
  const next = new Map<string, number>();
  const ordered: [string, ImageInstruction][] = [];
  for (const target of imageOrder) {
    const index = next.get(target) ?? 0;
    const event = ownEntry(image, target)?.[index];
    if (event) {
      ordered.push([target, event]);
      next.set(target, index + 1);
    }
  }
  for (const [target, events] of Object.entries(image)) {
    for (const event of events.slice(next.get(target) ?? 0)) {
      ordered.push([target, event]);
    }
  }
  return ordered;
}
