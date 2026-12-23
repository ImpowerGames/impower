import type { RunAhead, SimulationError } from "@impower/sparkdown/src/route";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameEnding } from "../types/GameEnding";

export const endingAhead = (
  ahead: RunAhead,
  location: DocumentLocation | null,
  lastRaised: SimulationError | undefined,
): GameEnding | null => {
  if (ahead.kind === "beat" || ahead.kind === "unknown") {
    return null;
  }
  if (ahead.kind !== "error") {
    return { kind: ahead.kind, location };
  }
  const raised = ahead.message === null ? lastRaised : undefined;
  const message = ahead.message ?? raised?.message;
  const where = raised?.location ?? location;
  return message != null && where
    ? { kind: "error", location: where, error: { message, location: where } }
    : { kind: "error", location: where };
};
