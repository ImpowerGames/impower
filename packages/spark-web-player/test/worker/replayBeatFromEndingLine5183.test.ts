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

const BEATS = [
  "[[show portrait villain]]",
  "Setup.",
  "[[show portrait hero using fade over 2s with shake]]",
  "One.",
];

vi.setConfig({ testTimeout: 300_000 });

const harnesses: { dispose: () => void }[] = [];
afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

const messagesIn = (message: any): any[] =>
  message?.method === "ui/batch" ? message.params.messages.flatMap(messagesIn) : [message];

async function replay(text: string, at: string) {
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
  const heard = h.toPage.length;
  expect(await h.controller.playBeat()).toBe(true);
  await settle(40);
  return h.toPage
    .slice(heard)
    .flatMap(messagesIn)
    .filter((m) => m?.method === "ui/write-image" && m.params.target === "portrait" && m.params.instructions.length > 0)
    .map(({ params }) => ({
      instant: Boolean(params.instant),
      writes: params.instructions.map((i: any) => [i.control, i.content?.imageNames].filter(Boolean).join(" ")),
    }));
}

describe("Replay beat from the line that ends a story starts from the picture the beat replaces (#5183)", () => {
  it.each([
    ["fin", source(...BEATS, "fin"), "fin"],
    ["-> END", source(...BEATS, "-> END"), "-> END"],
    ["the closing end", source(...BEATS), "end"],
  ])("from %s", async (_, text, at) => {
    expect(await replay(text, at)).toEqual([
      { instant: true, writes: ["show villain"] },
      { instant: false, writes: ["show hero"] },
    ]);
  });
});
