import {
  LINE_SPEAKER_ATTRIBUTE,
  LINE_VARIANT_ATTRIBUTE,
  SHOWING_ATTRIBUTE,
} from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import type { ShowingParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";

export function showingMarks(counts: Map<string, number>, params: ShowingParams): [string, string | null][] {
  for (const [name, change] of Object.entries(params.changes)) {
    const count = (counts.get(name) ?? 0) + change;
    if (count === 0) {
      counts.delete(name);
    } else {
      counts.set(name, count);
    }
  }
  const value = [...counts]
    .filter(([, count]) => count > 0)
    .map(([name]) => name)
    .sort()
    .join(" ");
  const marks: [string, string | null][] = [[SHOWING_ATTRIBUTE, value || null]];
  if (params.line) {
    marks.push(
      [LINE_VARIANT_ATTRIBUTE, params.line.variant || null],
      [LINE_SPEAKER_ATTRIBUTE, params.line.speaker || null],
    );
  }
  return marks;
}

