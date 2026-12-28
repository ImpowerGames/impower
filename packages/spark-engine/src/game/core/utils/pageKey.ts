import type { Instructions } from "../types/Instructions";

function unrouted(instructions: Instructions): Instructions {
  const layout = (instructions.layout ?? [])
    .filter((event) => !event.auto)
    .map((event) => event.written ?? event);
  if (layout.length > 0) {
    return { ...instructions, layout };
  }
  const { layout: _routed, ...rest } = instructions;
  return rest;
}

export function pageKey(instructions: Instructions): string {
  const routed = instructions.layout?.some((event) => event.auto || event.written);
  const { hold, speech, auto, pause, clears, ...beat } = routed ? unrouted(instructions) : instructions;
  return JSON.stringify(beat);
}
