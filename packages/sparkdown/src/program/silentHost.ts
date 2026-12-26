import type { Host } from "../vm/Host";

export const silentHost = (host: Host): Host => ({
  log: () => {},
  unixTime: () => host.unixTime(),
  clock: () => host.clock(),
  localOffset: (unixTime) => host.localOffset(unixTime),
  toggleConsole: () => {},
  progress: (at) => host.progress(at),
});
