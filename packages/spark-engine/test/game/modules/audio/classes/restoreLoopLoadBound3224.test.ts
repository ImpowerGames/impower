import { describe, expect, it } from "vitest";
import type { Game } from "../../../../../src/game/core/classes/Game";
import type { AudioPlayerUpdate } from "../../../../../src/game/modules/audio/types/AudioPlayerUpdate";
import { AudioModule } from "../../../../../src/game/modules/audio/classes/AudioModule";

class RestoreProbe extends AudioModule {
  started: string[] = [];
  startedTo = new Map<string, number | undefined>();
  answerSilent: () => void = () => {};

  seed(state: any) {
    this._state = state;
  }

  protected override getAudioData(_channel: string, key: string): any[] {
    return [{ channel: "music", key }];
  }

  protected override async loadAudio(data: any): Promise<boolean> {
    if (data.key === "silent") {
      await new Promise<void>((resolve) => {
        this.answerSilent = resolve;
      });
    }
    return true;
  }

  protected override update(channel: string, updates: AudioPlayerUpdate[]) {
    super.update(channel, updates);
    for (const update of updates) {
      if (update.control === "start" && update.key) {
        this.started.push(update.key);
        this.startedTo.set(update.key, update.to);
      }
    }
  }

  override emitSettled(): any {
    return Promise.resolve(undefined);
  }
}

const createProbe = () => {
  const game: any = {
    context: { system: { setTimeout }, config: {} },
    connection: { epoch: 1 },
    replaying: false,
    module: { assets: { config: { restore_timeout: 0.05 } } },
  };
  const audio = new RestoreProbe(game as Game);
  audio.seed({
    channels: { music: { looping: [{ key: "ok" }, { key: "silent" }] } },
  });
  return { game, audio };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const restoreWithin = async (audio: RestoreProbe, ms: number) =>
  Promise.race([
    (audio as any).onRestore().then(() => "restored"),
    new Promise((resolve) =>
      setTimeout(() => resolve(`still waiting after ${ms} ms`), ms),
    ),
  ]);

describe("restore is bounded by restore_timeout when a saved loop never loads (#3224)", () => {
  it("resolves onRestore and starts the loops that did load", async () => {
    const { audio } = createProbe();
    expect(await restoreWithin(audio, 1000)).toBe("restored");
    expect(audio.started).toEqual(["ok"]);
  });

  it("starts a late loop once its load answers while the state still lists it", async () => {
    const { audio } = createProbe();
    await restoreWithin(audio, 1000);
    audio.answerSilent();
    await settle();
    expect(audio.started).toEqual(["ok", "silent"]);
  });

  it("starts a late loop at the level the state holds when its load answers", async () => {
    const { audio } = createProbe();
    await restoreWithin(audio, 1000);
    audio.seed({
      channels: {
        music: { looping: [{ key: "ok" }, { key: "silent", to: 0.2 }] },
      },
    });
    audio.answerSilent();
    await settle();
    expect(audio.started).toEqual(["ok", "silent"]);
    expect(audio.startedTo.get("silent")).toBe(0.2);
  });

  it("does not start a late loop the state no longer lists", async () => {
    const { audio } = createProbe();
    await restoreWithin(audio, 1000);
    audio.seed({ channels: { music: { looping: [{ key: "ok" }] } } });
    audio.answerSilent();
    await settle();
    expect(audio.started).toEqual(["ok"]);
  });

  it("does not start a late loop after a newer connection supersedes the restore", async () => {
    const { game, audio } = createProbe();
    await restoreWithin(audio, 1000);
    game.connection.epoch++;
    audio.answerSilent();
    await settle();
    expect(audio.started).toEqual(["ok"]);
  });
});
