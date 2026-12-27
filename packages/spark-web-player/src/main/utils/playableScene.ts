import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { programLocator } from "@impower/sparkdown/src/compiler/workspace";
import type { LinePoint } from "./startRefusal";

export const inPlayableScene = (
  program: SparkProgram,
  point: LinePoint,
): boolean => {
  const span = program.sceneSpans?.[point.file]?.find(
    ([first, last]) => first <= point.line && point.line <= last,
  );
  if (!span) {
    return false;
  }
  const [first, last] = span;
  const file = Object.keys(program.scripts).indexOf(point.file);
  const named = Object.values(program.sceneLocations ?? {}).some(
    (location) => location[0] === file && location[1] === first,
  );
  if (named) {
    return true;
  }
  const locator = programLocator(program);
  const played = locator.locationOf(locator.addressAt(point.file, first));
  return played !== undefined && played.startLine <= last;
};
