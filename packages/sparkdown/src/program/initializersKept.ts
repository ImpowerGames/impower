import type { SparkProgram } from "../compiler/types/SparkProgram";

export const initializersKept = (before: SparkProgram | undefined, program: SparkProgram): boolean => {
  const changes = program.changes;
  return Boolean(
    before &&
      changes?.chunks &&
      !changes.chunks.initializers &&
      changes.since !== undefined &&
      changes.since === before.changes?.id,
  );
};
