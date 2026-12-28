import type { AnalysisPosition, StoryStatement } from "../../../analysis-backend/contract";
import type { Location } from "../luau/Location";
import { STORY_LINES, type LuauUnit } from "./LuauDocumentChecker";

export interface StoryPlace {
  unit: LuauUnit;
  position: AnalysisPosition;
}

function locationOf(statement: StoryStatement): { location: Location; firstLine: number } | undefined {
  if ("expr" in statement && statement.displayed) return { location: statement.expr.location, firstLine: statement.firstLine };
  if ("unfinished" in statement) return { location: statement.unfinished.location, firstLine: statement.firstLine };
  return undefined;
}

const isUnfinished = (statement: StoryStatement): boolean => "unfinished" in statement;

export function storyPlace(
  units: readonly LuauUnit[],
  { line, character }: { line: number; character: number },
  takesEnd: boolean,
): StoryPlace | undefined {
  for (const unit of units) {
    const { story } = unit;
    if (!story?.lines.includes(line)) continue;
    const statements = [...story.statements.values()].flat();
    for (const statement of [...statements.filter(isUnfinished), ...statements]) {
      const written = locationOf(statement);
      if (!written) continue;
      const { begin, end } = written.location;
      for (let at = begin.line; at <= end.line; at++) {
        if (story.lines[at - written.firstLine - STORY_LINES] !== line) continue;
        const afterBegin = at > begin.line || character >= begin.column;
        const beforeEnd = at < end.line || character < end.column || (takesEnd && character === end.column);
        if (afterBegin && beforeEnd) return { unit, position: { line: at - written.firstLine, column: character } };
      }
    }
  }
  return undefined;
}
