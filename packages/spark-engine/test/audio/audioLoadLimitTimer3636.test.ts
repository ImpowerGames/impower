import { describe, expect, it } from "vitest";
import { AudioLoadLimit, type AudioLoadLimitHost } from "../../src/game/modules/audio/transport/AudioLoadLimit";
import type { LoadAudioPlayerParams } from "../../src/game/modules/audio/types/LoadAudioPlayerParams";

const createLimit = (loadAllAudio: AudioLoadLimitHost["loadAllAudio"]) => {
  const pending = new Map<number, () => void>();
  let next = 0;
  const host: AudioLoadLimitHost = {
    getEpoch: () => 0,
    getPage: () => 0,
    superseded: () => false,
    getBeatTimeoutSeconds: () => 8,
    setTimeout: (handler) => {
      next += 1;
      pending.set(next, handler);
      return next;
    },
    clearTimeout: (handle) => {
      pending.delete(handle as number);
    },
    loadAllAudio,
  };
  return { limit: new AudioLoadLimit(host), pending };
};

const data = { channel: "c", key: "k", src: "s" } as LoadAudioPlayerParams;

describe("AudioLoadLimit beat timeout", () => {
  it("cancels its timer once every load settles", async () => {
    const { limit, pending } = createLimit(async () => {});
    const load = limit.load(data);
    let settled = false;
    limit.whenSettled([load], () => (settled = true), () => true);
    expect(pending.size).toBe(1);
    await load.promise;
    await Promise.resolve();
    expect(settled).toBe(true);
    expect(pending.size).toBe(0);
  });

  it("cancels every pending timer when destroyed", () => {
    const { limit, pending } = createLimit(() => new Promise(() => {}));
    limit.whenSettled([limit.load(data)], () => {}, () => true);
    limit.whenSettled([limit.load({ ...data, key: "j" })], () => {}, () => true);
    expect(pending.size).toBe(2);
    limit.destroy();
    expect(pending.size).toBe(0);
  });

  it("still gives up on an overdue load when the timer fires", () => {
    const { limit, pending } = createLimit(() => new Promise(() => {}));
    let settled = false;
    const warn = console.warn;
    console.warn = () => {};
    try {
      limit.whenSettled([limit.load(data)], () => (settled = true), () => false);
      [...pending.values()][0]!();
    } finally {
      console.warn = warn;
    }
    expect(settled).toBe(true);
    expect(limit.hasGivenUp(data)).toBe(true);
  });
});
