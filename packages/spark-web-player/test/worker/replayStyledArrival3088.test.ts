import { PlayBeatMessage } from "@impower/spark-editor-protocol/src/protocols/preview/PlayBeatMessage";
import { afterEach, describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = `style panel {
  opacity = 1
  @initial { opacity = 0 }
  @show { transition-duration = 1500ms }
  @hide { opacity = 0 }
}

layout styled {
  panel {
    text "Styled"
  }
}

scene start
  Setup.
  Arrive. [[open styled]]
  Stay.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.trim().startsWith(text));

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

let harness: Harness | undefined;

afterEach(() => {
  harness?.dispose();
  harness = undefined;
});

const flatten = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    Array.isArray(m?.params?.messages) ? flatten(m.params.messages) : [m],
  );

const arrivals = (player: Harness, from: number) =>
  flatten(player.toPage.slice(from))
    .filter((m) => m?.method === "ui/presence")
    .flatMap((m) => m.params.effects)
    .filter((e: any) => e.presence === "show" && e.element.includes("-styled-"));

async function stillAt(text: string) {
  const line = lineOf(text);
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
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

async function replay(player: Harness) {
  const from = player.toPage.length;
  void player.controller.handlePlayBeat(PlayBeatMessage.type.request({}));
  await settle(20);
  await player.tick(100, 3);
  return from;
}

const beatPlaying = (player: Harness) => player.controller.getGameState().beat?.playing;

describe("Replay beat plays a styled layout's arrival (#3088)", () => {
  it("replays the @show arrival of a layout the replayed beat opens", async () => {
    const player = await stillAt("Arrive.");
    expect(player.overlay.textContent).toContain("Styled");
    const from = await replay(player);
    expect(beatPlaying(player)).toBe(true);
    expect(arrivals(player, from)).not.toEqual([]);
  }, 120_000);

  it("does not replay the arrival of a layout an earlier beat opened", async () => {
    const player = await stillAt("Stay.");
    expect(player.overlay.textContent).toContain("Styled");
    const from = await replay(player);
    expect(arrivals(player, from)).toEqual([]);
  }, 120_000);

  it("rests on the arrived layout after the replay", async () => {
    const player = await stillAt("Arrive.");
    await replay(player);
    for (let elapsed = 0; elapsed < 6000 && beatPlaying(player); elapsed += 100) {
      await player.tick(100);
    }
    await settle(20);
    expect(beatPlaying(player)).toBe(false);
    expect(player.overlay.textContent).toContain("Styled");
    expect(player.overlay.querySelectorAll("[data-presence]")).toHaveLength(0);
  }, 120_000);
});
