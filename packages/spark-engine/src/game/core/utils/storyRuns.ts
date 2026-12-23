import type { Standing } from "@impower/sparkdown/src/vm";

export const storyRuns = (status: Standing["status"]): boolean =>
  status === "ready" || status === "paused";
