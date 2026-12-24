import type { Host } from "../vm/Host";

export const processHost: Host = {
  log: (_level, text) => {
    // eslint-disable-next-line no-console
    console.log(text);
  },
  unixTime: () => Date.now() / 1000,
  clock: () =>
    typeof performance !== "undefined" && performance.now ? performance.now() / 1000 : Date.now() / 1000,
  localOffset: (unixTime) => -new Date(unixTime * 1000).getTimezoneOffset() * 60,
  toggleConsole: () => {},
  progress: () => {},
};

export const processToken = (): number => 1 + Math.floor(Math.random() * (Number.MAX_SAFE_INTEGER - 1));
