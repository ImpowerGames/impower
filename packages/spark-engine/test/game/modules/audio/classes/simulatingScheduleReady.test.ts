import { describe, expect, it } from "vitest";
import type { Game } from "../../../../../src/game/core/classes/Game";
import { applyBuiltinDefaults } from "@impower/sparkdown/src/compiler/utils/applyBuiltinDefaults";
import { AudioModule } from "../../../../../src/game/modules/audio/classes/AudioModule";

class ReadyProbeAudioModule extends AudioModule {
  updates: string[] = [];

  get readySize() {
    return this._triggerReady.size;
  }

  protected override async loadAllAudio() {}

  protected override update(channel: string) {
    this.updates.push(channel);
  }
}

const createModule = () => {
  const context: any = { system: { simulating: true }, config: {} };
  applyBuiltinDefaults(context);
  const game = { context, connection: { epoch: 0 } };
  return { game, audio: new ReadyProbeAudioModule(game as unknown as Game) };
};

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe("simulated audio schedules leave no ready entry (#3237)", () => {
  it("keeps the ready map size across simulated beats that stop and fade channels", async () => {
    const { audio } = createModule();
    const before = audio.readySize;
    for (let beat = 0; beat < 5; beat++) {
      audio.stopChannel("sound");
      audio.stopChannel("voice");
      audio.fadeChannel("music", 0.5);
      await settle();
    }
    expect(audio.readySize).toBe(before);
    expect(audio.updates).toEqual([]);
  });

  it("returns distinct ids for simulated schedules without running them", async () => {
    const { audio } = createModule();
    const first = audio.schedule("sound", [{ control: "stop" }]);
    const second = audio.schedule("sound", [{ control: "stop" }]);
    await settle();
    expect(first).not.toBe(second);
    audio.trigger(first);
    expect(audio.updates).toEqual([]);
  });
});
