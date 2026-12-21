import { describe, expect, test } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import {
  MAIN_URI,
  createHarness,
  flattenMessages,
  flushMicrotasks,
  settle,
} from "./harness/uiTestHarness";

const STORY = `define style.speakername {
  font_family = "chelsea_market"
}

define character.raffles {
  name = "RAFFLES"
}

layout main {
  stage {
    backdrop { image "black" }
  }
}

screen textbox {
  textbox {
    slot
  }
}

layout dialogue in textbox {
  speakername #clear { text }
  dialogue #clear { text }
}

layout action in textbox {
  action #clear { text }
}

scene start
  Raffles sighs.
  raffles: Hospitals are rackets, Bunny.
end
`;

const lineOf = (text: string) =>
  STORY.split("\n").findIndex((line) => line.includes(text));

const uiBatches = (messages: any[]) =>
  messages
    .filter((m) => m.method === "ui/batch" && m.params?.beat !== undefined)
    .map((m) => m.params);

const looseUiOps = (messages: any[]) =>
  flattenMessages(messages).filter(
    (m) =>
      m.method?.startsWith("ui/") &&
      !(m.method === "ui/batch" && m.params?.beat !== undefined),
  );

const opsOf = (batch: any) => flattenMessages(batch.messages);

const writesText = (batch: any, text: string) =>
  opsOf(batch)
    .filter((m: any) => m.method === "ui/write-text")
    .some((m: any) =>
      (m.params?.instructions ?? [])
        .map((i: any) => i.text ?? "")
        .join("")
        .includes(text),
    );

const playConnect = async (simulation?: "success" | "fail") => {
  const h = createHarness(STORY, lineOf("Hospitals are rackets"), {
    beforeConnect: (game: Game) => {
      game.context.system.composeBeats = true;
      game.context.system.previewing = undefined;
      if (simulation) {
        game.simulation = simulation;
      }
    },
  });
  await h.ready;
  h.jumpToFlow("start");
  return h;
};

describe("Play builds the screen in one frame (#3748)", () => {
  test("the connect reconcile waits for the first beat and goes out with it in one swept batch", async () => {
    const h = await playConnect("success");
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    expect(looseUiOps(h.messages)).toEqual([]);
    expect(uiBatches(h.messages)).toEqual([]);

    h.game.start();
    await settle(h);

    expect(looseUiOps(h.messages).filter((m: any) => m.method !== "ui/motion-ended")).toEqual([]);
    const [first] = uiBatches(h.messages);
    expect(first).toBeTruthy();
    expect(first.sweep).toBe(true);
    const ops = opsOf(first);
    expect(ops.some((m: any) => m.method === "ui/reconcile-begin")).toBe(true);
    expect(writesText(first, "Raffles sighs")).toBe(true);
  });

  test("a Play that cannot reach its line rewinds and still shows the connect and its first beat together", async () => {
    const h = await playConnect("fail");
    h.game.setStartFrom({ file: MAIN_URI, line: lineOf("Raffles sighs") });
    expect(uiBatches(h.messages)).toEqual([]);

    h.game.start();
    await settle(h);

    const [first] = uiBatches(h.messages);
    expect(first).toBeTruthy();
    expect(first.sweep).toBe(true);
    expect(opsOf(first).some((m: any) => m.method === "ui/reconcile-begin")).toBe(true);
    expect(writesText(first, "Raffles sighs")).toBe(true);
  });

  test("a connect to a game already running shows its reconcile at once", async () => {
    const h = await playConnect("success");
    h.game.start();
    await settle(h);
    h.reset();

    await h.reconnect();
    await flushMicrotasks(10);

    const [connect] = uiBatches(h.messages);
    expect(connect?.sweep).toBe(true);
    expect(opsOf(connect).some((m: any) => m.method === "ui/reconcile-begin")).toBe(true);
  });

  test("a start with no reached line shows the connect before its first beat, which keeps its motion", async () => {
    const h = await playConnect();
    expect(uiBatches(h.messages)).toEqual([]);

    h.game.start();
    await settle(h);

    const [connect, beat] = uiBatches(h.messages);
    expect(connect?.sweep).toBe(true);
    expect(opsOf(connect).some((m: any) => m.method === "ui/reconcile-begin")).toBe(true);
    expect(beat).toBeTruthy();
    expect(opsOf(beat).some((m: any) => m.method === "ui/reconcile-begin")).toBe(false);
  });
});
