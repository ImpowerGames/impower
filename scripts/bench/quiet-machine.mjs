import os from "node:os";
import { acquireWaiting, runPool } from "../test-suite-process.mjs";

export const LOADED_PERCENT = 30;
export const BEFORE_MS = 3000;
export const WAIT_SECONDS = 600;

const cpuTimes = () =>
  os.cpus().reduce(
    (sum, { times }) => {
      const all = times.user + times.nice + times.sys + times.idle + times.irq;
      return { busy: sum.busy + all - times.idle, all: sum.all + all };
    },
    { busy: 0, all: 0 },
  );

export function startLoad(read = cpuTimes) {
  const from = read();
  return () => {
    const to = read();
    return to.all > from.all ? Math.round(((to.busy - from.busy) / (to.all - from.all)) * 1000) / 10 : null;
  };
}

export const machine = {
  acquire: acquireWaiting,
  startLoad,
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function reserveMachine({ acquire }, name, { waitSeconds, log }) {
  const told = new Set();
  try {
    return await acquire(`${name}, process ${process.pid} in ${process.cwd()}`, {
      pool: runPool({ directory: process.cwd() }),
      exclusive: true,
      supervised: true,
      waitMs: waitSeconds * 1000,
      route: "take the measurement once they finish, or give it a longer --wait",
      onWait: ({ waiting, detail, holders }) => {
        const state = holders?.length ? detail : waiting;
        if (!told.has(state)) log(`waiting up to ${waitSeconds} s for the machine: ${detail}`);
        told.add(state);
      },
    });
  } catch (error) {
    throw new Error(`no measurement was taken: ${error.message}`, { cause: error });
  }
}

export async function loadBefore({ startLoad, pause }) {
  const stop = startLoad();
  await pause(BEFORE_MS);
  return stop();
}

export const loadReport = (before, during) => ({ before, during, threshold: LOADED_PERCENT, loaded: Math.max(before, during) > LOADED_PERCENT });

const share = (percent) => (percent == null ? "not read" : `${percent}%`);
export const describeLoad = ({ before, during }) => `machine CPU load: ${share(before)} before the run, ${share(during)} during it`;
export const loadedWarning = (load) => (load.loaded ? `${describeLoad(load)}, over the ${load.threshold}% limit: the timings are inconclusive, so take them again on a quieter machine` : null);
