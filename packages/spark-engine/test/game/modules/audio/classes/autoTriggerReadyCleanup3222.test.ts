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
  const context: any = { system: {}, config: {} };
  applyBuiltinDefaults(context);
  const game = { context, connection: { epoch: 0 } };
  return { game, audio: new ReadyProbeAudioModule(game as unknown as Game) };
};

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe("auto-triggered audio leaves the ready map (#3222)", () => {
  it("keeps the ready map size across beats that stop and fade channels", async () => {
    const { audio } = createModule();
    const before = audio.readySize;
    for (let beat = 0; beat < 5; beat++) {
      audio.stopChannel("sound");
      audio.stopChannel("voice");
      audio.fadeChannel("music", 0.5);
      await settle();
    }
    expect(audio.updates).toHaveLength(15);
    expect(audio.readySize).toBe(before);
  });

  it("holds no entry for a stop or fade once it has loaded and run", async () => {
    const { audio } = createModule();
    const stopId = audio.stopChannel("sound");
    const fadeId = audio.fadeChannel("music", 0);
    await settle();
    expect(audio.isReady(stopId)).toBe(false);
    expect(audio.isReady(fadeId)).toBe(false);
  });

  it("drops the entry of an auto trigger whose epoch was superseded, without running it", async () => {
    const { game, audio } = createModule();
    const id = audio.stopChannel("sound");
    game.connection.epoch++;
    await settle();
    expect(audio.updates).toEqual([]);
    expect(audio.isReady(id)).toBe(false);
  });

  it("waits for trigger(id) on a schedule without autoTrigger, then removes it", async () => {
    const { audio } = createModule();
    const id = audio.schedule("sound", [{ control: "stop" }]);
    await settle();
    expect(audio.isReady(id)).toBe(true);
    expect(audio.updates).toEqual([]);
    audio.trigger(id);
    expect(audio.updates).toEqual(["sound"]);
    expect(audio.isReady(id)).toBe(false);
  });
});
