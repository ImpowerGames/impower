import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

vi.setConfig({ testTimeout: 300_000 });

const harnesses: { dispose: () => void }[] = [];
afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

const messagesIn = (message: any): any[] =>
  message?.method === "ui/batch" ? message.params.messages.flatMap(messagesIn) : [message];

const story = (...look: string[]) =>
  [
    "define video.intro {",
    '  src = "https://example.com/intro.webm"',
    "}",
    "define font.display {",
    '  src = "https://example.com/display.woff2"',
    '  font_family = "Display"',
    "}",
    "",
    ...look,
    "",
    "scene start",
    "  Before.",
    "  [[play intro]]",
    "  After.",
    "  [[play lost]]",
    "  Last.",
    "end",
    "",
  ].join("\n");

async function previewAt(text: string, at: string) {
  const line = text.split("\n").findIndex((row) => row.trim() === at);
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line },
    manualClock: true,
  });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(60);
  const count = () => h.overlay.querySelectorAll(".cutscene").length;
  const replay = async () => {
    const heard = h.toPage.length;
    expect(await h.controller.playBeat()).toBe(true);
    await settle(60);
    return h.toPage.slice(heard).flatMap(messagesIn);
  };
  return { count, replay };
}

const creates = ({ method, params }: any) => method === "ui/create" && params.name === "cutscene";
const sweeps = ({ method }: any) => method === "ui/reconcile-sweep";
const arrives = ({ method, params }: any) => method === "ui/update" && params.attributes?.["data-presence"] === "initial";
const plays = ({ method }: any) => method === "ui/play-cutscene";

function showsCutsceneAfter(heard: any[], before: number): number[] {
  let shows = before;
  return heard.map(({ method, params }) => {
    if (method === "ui/showing") {
      shows = (params.reset ? 0 : shows) + (params.changes.cutscene ?? 0);
    }
    return shows;
  });
}

describe("Replay beat on a cutscene line (I-5001)", () => {
  it("opens no layout for a video that is not defined", async () => {
    const { count, replay } = await previewAt(story(), "[[play lost]]");
    expect(count()).toBe(0);
    for (let press = 0; press < 2; press += 1) {
      const heard = await replay();
      expect(heard.filter(creates)).toEqual([]);
      expect(heard.filter(plays)).toEqual([]);
      expect(count()).toBe(0);
    }
  });

  it.each([
    ["the built-in look", []],
    ["a font of its own", ["override style.cutscene {", '  font_family = "Display"', "}"]],
  ])("with %s, draws the layout again before the page drops what was not redrawn", async (_what, look) => {
    const { count, replay } = await previewAt(story(...look), "[[play intro]]");
    expect(count()).toBe(1);
    const first = await replay();
    expect(first.filter(creates)).toEqual([]);
    expect(first.filter(plays)).toHaveLength(1);
    const second = await replay();
    expect(second.filter(creates)).toHaveLength(1);
    expect(second.findIndex(creates)).toBeLessThan(second.findIndex(sweeps));
    expect(second.filter(plays)).toHaveLength(1);
  });

  it.each([
    ["the built-in look", []],
    ["an arrival of its own", ["override style.cutscene {", "  (@initial) { opacity = 0 }", '  (@show) { transition = "opacity 1s linear" }', "}"]],
  ])("with %s, the layout counts as showing from the beat on, not before it", async (_what, look) => {
    const bends = ["override style.textbox {", "  opacity = 1", "  (@showing(cutscene)) { opacity = 0.5 }", "}"];
    const { replay } = await previewAt(story(...look, ...bends), "[[play intro]]");
    let before = 1;
    for (let press = 0; press < 3; press += 1) {
      const heard = await replay();
      const shows = showsCutsceneAfter(heard, before);
      expect(heard.filter(sweeps)).toHaveLength(1);
      expect(shows[heard.findIndex(sweeps)]).toBe(0);
      expect(shows[heard.findIndex(plays)]).toBe(1);
      before = shows.at(-1)!;
    }
  });

  it("starts the arrival that the author's style gives the layout on every press", async () => {
    const look = [
      "override style.cutscene {",
      "  (@initial) { opacity = 0 }",
      '  (@show) { transition = "opacity 1s linear" }',
      "  (@hide) { opacity = 0 }",
      "}",
    ];
    const { replay } = await previewAt(story(...look), "[[play intro]]");
    for (let press = 0; press < 2; press += 1) {
      const heard = await replay();
      const made = heard.filter(creates).map(({ params }) => params.element);
      expect(made).toHaveLength(1);
      const arrival = heard.findIndex((message) => arrives(message) && message.params.element === made[0]);
      expect(arrival).toBeGreaterThan(heard.findIndex(sweeps));
      expect(heard.filter(sweeps)).toHaveLength(1);
      expect(heard.filter(plays)).toHaveLength(1);
    }
  });
});
