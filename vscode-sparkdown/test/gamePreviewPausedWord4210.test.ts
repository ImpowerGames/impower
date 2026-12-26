// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  return {
    ...fakeVscode(),
    ViewColumn: { Two: 2 },
    Uri: {
      parse: (uri: string) => ({ toString: () => uri }),
      joinPath: (base: string, ...parts: string[]) => [base, ...parts].join("/"),
    },
  };
});

const PLAYER_CSS = readFileSync(
  join(__dirname, "..", "..", "packages", "spark-web-player", "src", "spark-web-player.css"),
  "utf8",
);

type BarState = "play" | "pause" | "ended";

const status = (id: string, text: string) =>
  `<span id="${id}" role="status"${text ? "" : " hidden"}>${text}</span>`;

const bar = (state: BarState) => `
  <div id="viewport">
    <div id="toolbar">
      <div id="run-items" style="flex: none; width: 57px"></div>
      <div id="left-items">
        <div id="location-items">
          <div id="launch-info"><span id="launch-label">main : 6</span></div>
          <div id="execution-info" hidden><span id="connection-label"></span><span id="executed-label"></span></div>
        </div>
      </div>
      <div id="middle-items">
        ${status("completion-status", "")}
        ${status("paused-status", state === "pause" ? "Paused" : "")}
        ${status("ending-status", state === "ended" ? "End of story" : "")}
      </div>
      <div id="right-items">
        <div id="saves-button" style="flex: none; width: 62px"></div>
        <button id="aspect-ratio-button" class="toolbar-button bar-menu-button"><span id="size-label">521 × 475</span></button>
      </div>
    </div>
  </div>`;

let browser: Browser;
let template: string;

beforeAll(async () => {
  const { SparkdownPreviewGamePanelManager } =
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  const manager: any = SparkdownPreviewGamePanelManager.instance;
  template = manager.getWebviewContent(
    { cspSource: "csp", asWebviewUri: (uri: string) => uri },
    { extensionUri: "ext" },
  );
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

const measure = async (width: number, state: BarState) => {
  const page = await browser.newPage({ viewport: { width, height: 200 } });
  try {
    await page.setContent(
      template
        .replace(/<html([^>]*)>/, `<html$1 style="--vscode-editor-background: #1f1f1f; --vscode-foreground: #cccccc;">`)
        .replace("</head>", `<style>${PLAYER_CSS}</style></head>`)
        .replace("<body>", `<body class="ready">`)
        .replace(/<spark-web-player([^>]*)><\/spark-web-player>/, `<spark-web-player$1>${bar(state)}</spark-web-player>`),
    );
    return await page.evaluate((shownStatus) => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const edges = (selector: string) => {
        const { left, right } = rect(selector);
        return { left, right };
      };
      const word = document.querySelector(shownStatus)!;
      const wordBox = word.getBoundingClientRect();
      const middle = rect("#middle-items");
      const overlap = (start: number, end: number, from: number, to: number) =>
        Math.max(0, Math.min(end, to) - Math.max(start, from));
      const label = rect("#launch-label");
      const left = rect("#left-items");
      const style = getComputedStyle(word);
      return {
        rest: {
          label: edges("#launch-label"),
          labelShown: overlap(label.left, label.right, left.left, left.right),
          saves: edges("#saves-button"),
          size: edges("#size-label"),
        },
        rightItemsLeft: rect("#right-items").left,
        word: {
          right: wordBox.right,
          width: wordBox.width,
          contentWidth: word.scrollWidth,
          shownWidth: overlap(wordBox.left, wordBox.right, middle.left, middle.right),
          shownHeight: overlap(wordBox.top, wordBox.bottom, middle.top, middle.bottom),
          height: wordBox.height,
        },
        look: {
          color: style.color,
          fontSize: style.fontSize,
          padding: style.padding,
          backgroundColor: style.backgroundColor,
        },
        middleClips: getComputedStyle(document.querySelector("#middle-items")!).overflow === "hidden",
      };
    }, state === "ended" ? "#ending-status" : "#paused-status");
  } finally {
    await page.close();
  }
};

describe("the word Paused on the Game Preview's bar", () => {
  it("in Chromium, is drawn whole before the bar's right-hand items, in the ending text's look", async () => {
    const paused = await measure(521, "pause");
    const ended = await measure(521, "ended");
    expect(paused.word.width).toBeGreaterThan(0);
    expect(paused.word.shownWidth).toBeCloseTo(paused.word.width, 1);
    expect(paused.word.shownHeight).toBeCloseTo(paused.word.height, 1);
    expect(paused.word.contentWidth).toBeLessThanOrEqual(Math.ceil(paused.word.width));
    expect(paused.word.right).toBeCloseTo(paused.rightItemsLeft, 1);
    expect(paused.look).toEqual(ended.look);
  });

  it("in Chromium, is left out whole where the bar has no room for it", async () => {
    const paused = await measure(240, "pause");
    expect(paused.word.width).toBeGreaterThan(0);
    expect(paused.word.shownHeight).toBe(0);
    expect(paused.middleClips).toBe(true);
  });

  it.each([521, 240])(
    "in Chromium, moves nothing else on a bar %i px wide",
    async (width) => {
      const paused = await measure(width, "pause");
      const playing = await measure(width, "play");
      expect(paused.word.width).toBeGreaterThan(0);
      expect(paused.rest).toEqual(playing.rest);
    },
  );
});
