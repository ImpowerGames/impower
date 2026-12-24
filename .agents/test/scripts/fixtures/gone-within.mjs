import { processIdentity } from "../../../../scripts/reviewer-slots.mjs";
import { sameIdentity } from "../../../scripts/review-job-store.mjs";

const commandLineOf = async (pid) => {
  try {
    const { processCensus } = await import("../../../scripts/agent-handoff.mjs");
    return processCensus().find((p) => p.pid === pid)?.commandLine || "not listed";
  } catch (error) { return `unreadable: ${error.message}`; }
};

export const goneWithin = async (recorded, { ms = 30000, identify = processIdentity } = {}) => {
  if (!recorded?.pid || !recorded.start) throw new Error("goneWithin needs the identity read while the process ran");
  const end = Date.now() + ms;
  while (sameIdentity(recorded, identify(recorded.pid))) {
    if (Date.now() >= end) throw new Error(`PID ${recorded.pid} never disappeared: the process started at ${recorded.start} still runs (command line: ${await commandLineOf(recorded.pid)})`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
