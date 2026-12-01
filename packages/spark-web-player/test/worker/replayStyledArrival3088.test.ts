import { PlayBeatMessage } from "@impower/spark-editor-protocol/src/protocols/preview/PlayBeatMessage";
import { StartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/StartGameMessage";
import { afterEach, describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const LAYOUTS = `style panel {
  opacity = 1
  @initial { opacity = 0 }
  @show { transition-duration = 1500ms }
  @hide { opacity = 0; transition-duration = 1500ms }
}

layout styled {
  panel {
    text "Styled"
  }
}

layout outgoing {
  panel {
    text "Outgoing"
  }
}
`;

const OPENS = `${LAYOUTS}
scene start
  Setup.
  Arrive. [[open styled]]
  Stay.
end
`;

const SWAPS = `${LAYOUTS}
scene start
  Setup. [[open outgoing]]
  Arrive. [[close outgoing]] [[open styled]]
  Stay.
end
`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

let harness: Harness | undefined;

afterEach(() => {
  harness?.dispose();
  harness = undefined;
});

interface Transition {
  presence: string;
  text: string;
  end: () => void;
}

const holdTransitions = (player: Harness): Transition[] => {
  const win = player.overlay.ownerDocument.defaultView as any;
  const started: Transition[] = [];
  const running = new WeakMap<Element, { presence: string; animation: any }>();
  win.Element.prototype.getAnimations = function (this: Element) {
    const presence = this.getAttribute("data-presence");
    const text = this.textContent?.trim() ?? "";
    if ((presence !== "show" && presence !== "hide") || (text !== "Styled" && text !== "Outgoing")) {
      return [];
    }
    let held = running.get(this);
    if (held?.presence !== presence) {
      let end!: () => void;
      const finished = new Promise<void>((resolve) => {
        end = resolve;
      });
      const animation: any = {
        transitionProperty: "opacity",
        playState: "running",
        finished,
        effect: { target: this, getComputedTiming: () => ({ endTime: 1500 }) },
        finish() {
          animation.playState = "finished";
          end();
        },
      };
      held = { presence, animation };
      running.set(this, held);
      started.push({ presence, text, end: () => animation.finish() });
    }
    return held.animation.playState === "running" ? [held.animation] : [];
  };
  return started;
};

const seen = (started: Transition[]) => started.map(({ presence, text }) => `${presence} ${text}`);

const endAll = (started: Transition[]) => started.forEach((transition) => transition.end());

async function stillAt(source: string, text: string) {
  const line = source.split("\n").findIndex((l) => l.trim().startsWith(text));
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: source }],
    startFrom: { file: MAIN_URI, line },
    manualClock: true,
  });
  harness = player;
  const win = player.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  win.document.getAnimations ??= () => [];
  player.controller.registerProtocolHandlers();
  await player.compile();
  await player.select(line);
  await settle(40);
  return player;
}

const beatPlaying = (player: Harness) => player.controller.getGameState().beat?.playing;

async function replay(player: Harness) {
  void player.controller.handlePlayBeat(PlayBeatMessage.type.request({}));
  await settle(20);
  await player.tick(100, 6);
}

async function playToEnd(player: Harness) {
  for (let frame = 0; frame < 60 && beatPlaying(player); frame += 1) {
    await player.tick(100);
  }
  await settle(20);
}

describe("Replay beat plays a styled arrival (#3088)", () => {
  it("fades in a layout the replayed beat opens and plays until the fade ends", async () => {
    const player = await stillAt(OPENS, "Arrive.");
    expect(player.overlay.textContent).toContain("Styled");
    const started = holdTransitions(player);
    await replay(player);
    expect(seen(started)).toEqual(["show Styled"]);
    await player.tick(100, 10);
    expect(beatPlaying(player)).toBe(true);
    endAll(started);
    await playToEnd(player);
    expect(beatPlaying(player)).toBe(false);
    expect(player.overlay.textContent).toContain("Styled");
    expect(player.overlay.querySelectorAll("[data-presence]")).toHaveLength(0);
  }, 120_000);

  it("does not fade in a layout an earlier beat opened", async () => {
    const player = await stillAt(OPENS, "Stay.");
    const started = holdTransitions(player);
    await replay(player);
    await playToEnd(player);
    expect(seen(started)).toEqual([]);
    expect(player.overlay.textContent).toContain("Styled");
  }, 120_000);

  it("settles a click during the departure on the beat's end frame", async () => {
    const player = await stillAt(SWAPS, "Arrive.");
    const started = holdTransitions(player);
    await replay(player);
    expect(seen(started)).toEqual(["hide Outgoing"]);
    player.workerState.gameState.game!.connection.receive({
      jsonrpc: "2.0",
      method: "event",
      params: { type: "pointerdown", button: 0 },
    } as any);
    await settle(20);
    await player.tick(100, 6);
    expect(beatPlaying(player)).toBe(false);
    expect(player.overlay.textContent).toContain("Styled");
    expect(player.overlay.textContent).not.toContain("Outgoing");
    expect(player.overlay.querySelectorAll("[data-presence]")).toHaveLength(0);
  }, 120_000);

  it("lets a layout the beat closes leave before the one it opens arrives, as Play From Here does", async () => {
    const replayed = await stillAt(SWAPS, "Arrive.");
    const replayStarted = holdTransitions(replayed);
    await replay(replayed);
    expect(seen(replayStarted)).toEqual(["hide Outgoing"]);
    endAll(replayStarted);
    await replayed.tick(100, 6);
    expect(seen(replayStarted)).toEqual(["hide Outgoing", "show Styled"]);
    endAll(replayStarted);
    await playToEnd(replayed);
    expect(replayed.overlay.textContent).toContain("Styled");
    expect(replayed.overlay.textContent).not.toContain("Outgoing");
    replayed.dispose();
    harness = undefined;

    const played = await stillAt(SWAPS, "Arrive.");
    const playStarted = holdTransitions(played);
    await played.controller.handleStartGame(StartGameMessage.type.request({}));
    await played.tick(100, 12);
    expect(seen(playStarted)).toEqual(["hide Outgoing"]);
    endAll(playStarted);
    await played.tick(100, 12);
    expect(seen(playStarted)).toEqual(["hide Outgoing", "show Styled"]);
  }, 180_000);
});
