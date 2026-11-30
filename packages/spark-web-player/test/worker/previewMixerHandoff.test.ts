import type { AudioPlayerUpdate } from "@impower/spark-engine/src/game/modules/audio/types/AudioPlayerUpdate";
import { expect, it, vi } from "vitest";
import { createStandInAudio } from "./standInAudio";

const outgoingKey = "audio.outgoing";
const continuingKey = "audio.continuing";

it.each([true, false])(
  "handles a due fade tail at an output handoff (previewing: %s)",
  async (previewing) => {
    const audio = createStandInAudio({ fadeTails: true });
    const manager = audio.attach({ previewing }, () => {});
    manager.setPlaysAudio(true);
    for (const key of [outgoingKey, continuingKey]) {
      await manager.loadAudioPlayer({ channel: "music", key, loop: true });
    }
    const update = (...updates: AudioPlayerUpdate[]) =>
      manager.updateAudioPlayers({ channel: "music", updates });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      manager.setOutputOpen(true);
      await update(
        { control: "start", key: outgoingKey, now: true },
        { control: "start", key: continuingKey, now: true },
      );
      const [outgoing] = audio.sourcesOf(outgoingKey);
      const [continuing] = audio.sourcesOf(continuingKey);
      expect(audio.sounding()).toEqual([outgoingKey, continuingKey]);

      manager.setOutputOpen(false);
      await update(
        { control: "stop", key: outgoingKey, now: true },
        { control: "stop", key: continuingKey, now: true },
        { control: "start", key: continuingKey, now: true },
      );
      expect(outgoing!.stopped).toBe(false);
      expect(audio.sounding()).toEqual([]);

      manager.setOutputOpen(true);
      expect.soft(audio.sounding(), "a due outgoing fade must stay isolated when stopped output reopens").toEqual(
        previewing ? [continuingKey] : [outgoingKey, continuingKey],
      );
      expect(continuing!.sounding).toBe(true);
      expect(audio.sourcesOf(continuingKey)).toEqual([continuing]);
      vi.advanceTimersByTime(16);
      expect(audio.sounding()).toEqual([continuingKey]);
    } finally {
      manager.onDispose();
      vi.useRealTimers();
    }
  },
);
