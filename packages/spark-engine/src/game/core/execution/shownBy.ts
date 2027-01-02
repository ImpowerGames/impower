import type { StoryPart } from "@impower/sparkdown/src/display/storyParts";
import type { Choice, Stop, Value } from "@impower/sparkdown/src/vm";

export const shownBy = (
  stop: Stop,
): {
  display: readonly Value[];
  choices: readonly Choice[];
  parts: readonly StoryPart[];
} | null => {
  const beat =
    stop.kind === "beat"
      ? stop.beat
      : stop.kind === "choices" || stop.kind === "chose"
        ? stop.caption
        : stop.kind === "ended"
          ? stop.last
          : null;
  const choices =
    stop.kind === "choices" || stop.kind === "chose" ? stop.choices : [];
  if (
    !beat?.parts.length &&
    !beat?.display.length &&
    choices.length === 0
  ) {
    return null;
  }
  return {
    display: beat?.display ?? [],
    choices: stop.kind === "chose" ? [] : choices,
    parts: beat?.parts ?? [],
  };
};
