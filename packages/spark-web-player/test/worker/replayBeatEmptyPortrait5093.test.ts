import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const source = (...lines: string[]) =>
  [
    ...["hero", "villain"].flatMap((name) => [`define image.${name} {`, `  src = "https://example.com/${name}.png"`, "}", ""]),
    ...lines,
    "",
  ].join("\n");

const SCENE = source(
  "scene start",
  "  [[show portrait villain]]",
  "  Setup.",
  "  [[show portrait hero using fade over 2s with shake]]",
  "  One.",
  "  Between.",
  "  [[hide portrait after 1s with spin over 1s once]]",
  "  Gone.",
  "end",
);

const storyEndingWith = (last: string) =>
  source(
    "layout phone {",
    "  portrait",
    "  stream.thread #replace=run {",
    "    template.bubble.incoming #kind=dialogue #variant=receive { text }",
    "    template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }",
    "  }",
    "}",
    "",
    "scene start",
    "  [[open phone]]",
    "  [[show portrait villain]]",
    "  MIA [receive]: Setup.",
    "  [[show portrait hero]]",
    "  SAM [send]: Final line.",
    `  ${last}`,
    "end",
  );

const MENU = source(
  "define character.mia {",
  '  name = "MIA"',
  "}",
  "",
  "scene start",
  "  Setup.",
  "  MIA: [[show portrait hero using fade over 2s with shake]] hello",
  "  choose",
  "    * Left",
  "      Went left.",
  "  end",
  "end",
);

vi.setConfig({ testTimeout: 300_000 });

const harnesses: { dispose: () => void }[] = [];
afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

const messagesIn = (message: any): any[] =>
  message?.method === "ui/batch" ? message.params.messages.flatMap(messagesIn) : [message];

const writesTo = (message: any, target: string): any[] =>
  messagesIn(message).filter((m) => m?.params?.target === target && /^ui\/write-/.test(m.method));

const empties = (message: any, target: string): boolean => writesTo(message, target).some((m) => !m.params.instructions?.length);

const draws = (message: any, target: string): boolean => writesTo(message, target).some((m) => m.params.instructions?.length > 0);

async function previewAt(text: string, at: string) {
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
  return h;
}

async function screensOfReplay(text: string, at: string, presses = 1): Promise<any[]> {
  const h = await previewAt(text, at);
  let heard = 0;
  for (let press = 0; press < presses; press++) {
    heard = h.toPage.length;
    expect(await h.controller.playBeat()).toBe(true);
    await settle(40);
  }
  return h.toPage.slice(heard).filter((m: any) => m?.method === "ui/batch");
}

function expectDrawnWhereCleared(screens: any[], target: string): void {
  const clearing = screens.filter((screen) => empties(screen, target));
  expect(clearing).toHaveLength(1);
  expect(draws(clearing[0], target)).toBe(true);
  expect(screens.filter((screen) => screen.params.sweep)).toEqual(clearing);
}

describe("Replay beat never shows the screen without the beat (#5093)", () => {
  it.each([
    ["a show", "[[show portrait hero", "portrait", 1],
    ["a show, from its line of text", "One.", "portrait", 1],
    ["a hide", "[[hide portrait", "portrait", 1],
    ["a line of text", "Between.", "action", 1],
    ["a show replayed while it plays", "[[show portrait hero", "portrait", 2],
  ])("%s is drawn in the batch that clears the screen", async (_, at, target, presses) => {
    expectDrawnWhereCleared(await screensOfReplay(SCENE, at, presses), target);
  });

  it.each(["fin", "-> END"])("a story's last line, replayed from the `%s` after it, is drawn in the batch that clears the screen", async (last) => {
    expectDrawnWhereCleared(await screensOfReplay(storyEndingWith(last), last), "portrait");
  });

  it("a menu is drawn with the line before it, which stands still, in the batch that clears the screen", async () => {
    const screens = await screensOfReplay(MENU, "choose");
    for (const target of ["dialogue", "speakername", "portrait"]) {
      expectDrawnWhereCleared(screens, target);
      expect(screens.flatMap((screen) => writesTo(screen, target)).every((m) => m.params.instant)).toBe(true);
    }
  });

  it("a story's ending opens once its last line has played", async () => {
    const h = await previewAt(storyEndingWith("fin"), "fin");
    const ending = () => h.overlay.querySelector(".ending") !== null;
    const playing = () => h.controller.getGameState().beat?.playing;
    expect(ending()).toBe(true);
    expect(await h.controller.playBeat()).toBe(true);
    await settle(40);
    expect(playing()).toBe(true);
    expect(ending()).toBe(false);
    for (let ticks = 0; ticks < 60 && playing(); ticks++) {
      await h.tick(100);
    }
    await settle(40);
    expect(playing()).toBe(false);
    expect(ending()).toBe(true);
  });
});
