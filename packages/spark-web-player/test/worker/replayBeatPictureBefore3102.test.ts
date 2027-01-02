import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const source = (...lines: string[]) =>
  [
    ...["hero", "villain"].flatMap((name) => [`define image.${name} {`, `  src = "https://example.com/${name}.png"`, "}", ""]),
    "scene start",
    ...lines.map((line) => `  ${line}`),
    "end",
    "",
  ].join("\n");

const SHOW = source(
  "[[show portrait villain]]",
  "Setup.",
  "[[show portrait hero using fade over 2s with shake]]",
  "One.",
);
const HIDE = source("[[show portrait hero]]", "Setup.", "[[hide portrait after 1s with spin over 1s once]]", "Four.");

vi.setConfig({ testTimeout: 300_000 });

const harnesses: { dispose: () => void }[] = [];
afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

const messagesIn = (message: any): any[] =>
  message?.method === "ui/batch" ? message.params.messages.flatMap(messagesIn) : [message];

async function messagesOfReplay(text: string, at: string, presses = 1): Promise<any[]> {
  const line = text.split("\n").findIndex((l) => l.trim().startsWith(at));
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line },
    manualClock: true,
  });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(40);
  let heard = 0;
  for (let press = 0; press < presses; press++) {
    heard = h.toPage.length;
    expect(await h.controller.playBeat()).toBe(true);
    await settle(40);
  }
  return h.toPage.slice(heard).flatMap(messagesIn);
}

async function replay(text: string, at: string, presses = 1) {
  return (await messagesOfReplay(text, at, presses))
    .filter((m) => m?.method === "ui/write-image" && m.params.target === "portrait" && m.params.instructions.length > 0)
    .map(({ params }) => ({
      instant: Boolean(params.instant),
      writes: params.instructions.map((i: any) => [i.control, i.content?.imageNames].filter(Boolean).join(" ")),
    }));
}

describe("Replay beat of the line on screen starts from the pictures the beat before left (#3102)", () => {
  it.each(["[[show portrait hero", "One."])("a show replays over the picture it replaces, from %s", async (at) => {
    expect(await replay(SHOW, at)).toEqual([
      { instant: true, writes: ["show villain"] },
      { instant: false, writes: ["show hero"] },
    ]);
  });

  it.each(["[[hide portrait", "Four."])("a hide replays on the picture it hides, from %s", async (at) => {
    expect(await replay(HIDE, at)).toEqual([
      { instant: true, writes: ["show hero"] },
      { instant: false, writes: ["hide"] },
    ]);
  });

  it.each([
    ["show", SHOW, "[[show portrait hero", "show villain", "show hero"],
    ["hide", HIDE, "[[hide portrait", "show hero", "hide"],
  ])("a %s replayed again while it plays starts from them again", async (_, text, at, before, played) => {
    expect((await replay(text, at, 2)).slice(-2)).toEqual([
      { instant: true, writes: [before] },
      { instant: false, writes: [played] },
    ]);
  });

  it("waits for the picture a show replaces as well as the one it shows", async () => {
    const waits = (await messagesOfReplay(SHOW, "[[show portrait hero"))
      .filter((m) => m?.method === "assets/load")
      .map(({ params }) => [params.pin.split(":")[0], params.items.map((i: any) => i.src)]);
    const pictures = ["https://example.com/villain.png", "https://example.com/hero.png"];
    expect(waits).toEqual([
      ["preview", pictures],
      ["beat", pictures],
    ]);
  });
});
