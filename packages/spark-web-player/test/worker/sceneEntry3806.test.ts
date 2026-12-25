import { afterEach, describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle, writtenText } from "./playerHarness";

const PICTURES = ["own", "second", "third"];

const SOURCE = `${PICTURES.map((name) => `define image.${name} {\n  src = "https://example.com/${name}.svg"\n}\n`).join("\n")}
scene start
  Opening.
  -> Next
end

scene Next
  [[show backdrop own]]
  Line one.
  [[show backdrop second]]
  Line two.
  [[show portrait third]]
  Line three.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").indexOf(`  ${text}`);

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

let h: Harness | undefined;

afterEach(() => {
  h?.dispose();
  h = undefined;
});

const open = async (line: number) => {
  h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line },
    manualClock: true,
  });
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  await h.compile();
  await h.select(line);
  await settle(40);
  return h;
};

const ops = (sent: any[]): any[] =>
  sent.flatMap((m) => (m?.method === "ui/beat" || m?.method === "ui/batch" ? ops(m.params.messages) : [m]));

const loadedAhead = (sent: any[]): string[][] => {
  const lists: string[][] = [];
  for (const { method, params } of ops(sent)) {
    if (method !== "assets/prefetch" || params.replace === undefined) continue;
    if (params.replace) lists.push([]);
    lists.at(-1)!.push(...params.items.map((item: any) => /(\w+)\.svg/.exec(item.src)?.[1]));
  }
  return lists;
};

const drawnAhead = (sent: any[]): string[][] =>
  ops(sent)
    .filter((m) => m?.method === "assets/draw")
    .map((m) => m.params.pictures.map((picture: any) => `${picture.content.imageNames}@${picture.distance}`));

const lineCounts = (sent: any[]) =>
  ops(sent)
    .filter((m) => (m?.method === "assets/prefetch" && m.params.replace) || m?.method === "assets/draw")
    .map(({ method, params }) => `${method} ${params.linesShown}`);

const playFrom = async (line: number, shown: string) => {
  const harness = await open(line);
  const before = harness.toRouter.length;
  await harness.controller.startGameAndApp();
  await settle(40);
  const sent = () => harness.toRouter.slice(before);
  const deadline = Date.now() + 30_000;
  while (!writtenText(sent()).includes(shown) && Date.now() < deadline) {
    await harness.tick(1000 / 60, 10);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(writtenText(sent())).toContain(shown);
  await harness.tick(100, 60);
  const lists = { loaded: loadedAhead(sent()), drawn: drawnAhead(sent()) };
  await harness.controller.destroyGameAndApp();
  return lists;
};

const AHEAD: Record<string, { loaded: string[]; played: string[]; standing: string }> = {
  "Line one.": { loaded: ["second", "third"], played: ["second@1", "third@2"], standing: "own@1" },
  "Line two.": { loaded: ["third"], played: ["third@1"], standing: "second@1" },
};

describe("where the story starts in a scene, the line about to be shown is not the next line (#3806)", () => {
  it.each(Object.keys(AHEAD))("the preview opened at %s loads and draws the lines after it, and keeps the pictures on screen drawn", async (text) => {
    const { toRouter } = await open(lineOf(text));
    const { loaded, played, standing } = AHEAD[text]!;
    expect(loadedAhead(toRouter)).toEqual([loaded]);
    expect(drawnAhead(toRouter).map((list) => [...list].sort())).toEqual([[...played, standing].sort()]);
  }, 120_000);

  it("the preview says no count of lines, on entering a scene or on a move of the caret within one (#4073)", async () => {
    const harness = await open(lineOf("Line one."));
    for (const text of ["Line two.", "Opening.", "Line three."]) {
      await harness.select(lineOf(text));
      await settle(40);
    }
    const counts = lineCounts(harness.toRouter);
    expect(counts.filter((message) => message.startsWith("assets/draw")).length).toBeGreaterThanOrEqual(4);
    expect(counts.filter((message) => message.startsWith("assets/prefetch")).length).toBeGreaterThanOrEqual(4);
    expect(counts.filter((message) => !message.endsWith(" undefined"))).toEqual([]);
  }, 120_000);

  it.each(Object.keys(AHEAD))("PLAY started at %s loads and draws the lines after it", async (text) => {
    const { loaded, played } = AHEAD[text]!;
    expect(await playFrom(lineOf(text), text)).toEqual({ loaded: [loaded], drawn: [played] });
  }, 120_000);
});
