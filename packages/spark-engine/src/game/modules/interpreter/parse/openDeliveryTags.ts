import type { CompiledTag } from "@impower/sparkdown/src/display/storyParts";
import type { Chunk } from "../types/Chunk";

export interface OpenDeliveryTags {
  readonly speeds: number[];
  readonly pitches: Pick<Chunk, "pitch" | "pitchMultiplier">[];
}

export const noDeliveryTags = (): OpenDeliveryTags => ({ speeds: [], pitches: [] });

export const openDeliveryTag = (open: OpenDeliveryTags, { name, value }: CompiledTag): boolean => {
  if (name === "speed") {
    open.speeds.push(value ?? 1);
    return true;
  }
  if (name === "pitch" || name === "p") {
    open.pitches.push({ pitch: value ?? 0 });
    return true;
  }
  if (name === "pitch*") {
    open.pitches.push({ pitchMultiplier: value ?? 1 });
    return true;
  }
  return false;
};

export const closeDeliveryTag = (open: OpenDeliveryTags, name: string): void => {
  if (name === "speed") open.speeds.pop();
  else if (name === "pitch" || name === "p") open.pitches.pop();
};
