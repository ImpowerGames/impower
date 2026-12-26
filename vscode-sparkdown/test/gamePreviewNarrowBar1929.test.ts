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
const URI = "vscode-test-web://mount/main/scripts/chapter-one/opening.sd";

const bar = (left: string, right: string) => `
  <div id="viewport">
    <div id="toolbar">
      <div id="left-items">
        <div id="location-items">
          <div id="launch-info"><span id="launch-label">${left}</span></div>
          <div id="execution-info"><span id="connection-label">→</span><span id="executed-label">${left}</span></div>
        </div>
      </div>
      <div id="middle-items"></div>
      <div id="right-items"><button id="aspect-ratio-button" class="toolbar-button bar-menu-button"><span id="size-label">${right}</span></button></div>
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
  await (await open(320, `${URI} : 5`, "320 × 77")).close();
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

const open = async (width: number, left: string, right: string) => {
  const page = await browser.newPage({ viewport: { width, height: 200 } });
  await page.setContent(
    template
      .replace(/<html([^>]*)>/, `<html$1 style="--vscode-editor-background: #1f1f1f; --vscode-foreground: #cccccc;">`)
      .replace("</head>", `<style>${PLAYER_CSS}</style></head>`)
      .replace("<body>", `<body class="ready">`)
      .replace(/<spark-web-player([^>]*)><\/spark-web-player>/, `<spark-web-player$1>${bar(left, right)}</spark-web-player>`),
  );
  await page.evaluate(() => new Promise((framed) => requestAnimationFrame(framed)));
  return page;
};

describe("the Game Preview's bar in a 320px preview", () => {
  it("in Chromium, keeps the size readout inside the bar and clips the location labels instead", async () => {
    const page = await open(320, `${URI} : 5`, "320 × 77");
    try {
      const fit = await page.evaluate(() => {
        const toolbar = document.querySelector("#toolbar")!.getBoundingClientRect();
        const size = document.querySelector("#aspect-ratio-button")!.getBoundingClientRect();
        const left = document.querySelector("#left-items")!.getBoundingClientRect();
        return { sizeInside: size.right <= toolbar.right + 0.5, leftClear: left.right <= size.left + 0.5 };
      });
      expect(fit).toEqual({ sizeInside: true, leftClear: true });
    } finally {
      await page.close();
    }
  });
});
