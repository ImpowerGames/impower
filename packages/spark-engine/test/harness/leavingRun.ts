import type {
  KeptCheckpoints,
  LeavingCheckpoints,
} from "../../src/game/core/classes/KeptCheckpoints";

export const leavingRun = (
  route: string,
  relation: {
    covers?: string[];
    coveredBy?: string[];
    markAt?: (index: number) => number;
  } = {},
): LeavingCheckpoints<number, string> => {
  const among =
    (routes: string[] = []) =>
    (kept: KeptCheckpoints<number, string>) =>
      routes.includes(kept.route);
  return {
    route: () => route,
    markAt: relation.markAt ?? ((index) => index * 10),
    covers: among(relation.covers),
    coveredBy: among(relation.coveredBy),
  };
};
