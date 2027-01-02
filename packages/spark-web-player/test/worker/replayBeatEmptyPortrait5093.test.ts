import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = [
  ...["hero", "villain"].flatMap((name) => [`define image.${name} {`, `  src = "https://example.com/${name}.png"`, "}", ""]),
  "scene start",
  "  [[show portrait villain]]",
  "  Setup.",
  "  [[show portrait hero using fade over 2s with shake]]",
  "  One.",
  "  Between.",
  "  [[hide portrait after 1s with spin over 1s once]]",
  "  Gone.",
  "end",
  "",
].join("\n");

vi.setConfig({ testTimeout: 300_000 });

const harnesses: { dispose: () => void }[] = [];
afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

const messagesIn = (message: any): any[] =>
  message?.method === "ui/batch" ? message.params.messages.flatMap(messagesIn) : [message];

const empties = (message: any, target: string): boolean =>
  messagesIn(message).some((m) => m?.params?.target === target && /^ui\/write-/.test(m.method) && !m.params.instructions?.length);

const draws = (message: any, target: string): boolean =>
  messagesIn(message).some((m) => m?.params?.target === target && /^ui\/write-/.test(m.method) && m.params.instructions?.length > 0);

async function screensOfReplay(at: string, presses = 1): Promise<any[]> {
  const line = SOURCE.split("\n").findIndex((l) => l.trim().startsWith(at));
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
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
  return h.toPage.slice(heard).filter((m: any) => m?.method === "ui/batch");
}

describe("Replay beat never shows the screen without the beat (#5093)", () => {
  it.each([
    ["a show", "[[show portrait hero", "portrait", 1],
    ["a show, from its line of text", "One.", "portrait", 1],
    ["a hide", "[[hide portrait", "portrait", 1],
    ["a line of text", "Between.", "action", 1],
    ["a show replayed while it plays", "[[show portrait hero", "portrait", 2],
  ])("%s is drawn in the batch that clears the screen", async (_, at, target, presses) => {
    const screens = await screensOfReplay(at, presses);
    const clearing = screens.filter((screen) => empties(screen, target));
    expect(clearing).toHaveLength(1);
    expect(draws(clearing[0], target)).toBe(true);
    expect(screens.filter((screen) => screen.params.sweep)).toEqual(clearing);
  });
});
