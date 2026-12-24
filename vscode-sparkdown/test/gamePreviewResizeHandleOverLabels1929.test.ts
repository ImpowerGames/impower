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
      <div id="resize-handle"></div>
      <div id="left-items">
        <div id="location-items">
          <div id="launch-info"><span id="launch-state-icon" data-state="play"></span><span id="launch-label">${left}</span></div>
          <div id="execution-info"><span id="connection-label">→</span><span id="executed-label">${left}</span></div>
        </div>
      </div>
      <div id="middle-items"></div>
      <div id="right-items"><div id="size-label">${right}</div></div>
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
  await handle(600, `${URI} : 5`, "");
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

const handle = async (width: number, left: string, right: string) => {
  const page = await open(width, left, right);
  try {
    const box = (await page.locator("#resize-handle").boundingBox())!;
    const overText = await page.evaluate((h) => {
      const labels = document.querySelectorAll("#launch-label, #connection-label, #executed-label, #size-label");
      return [...labels].some((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return [...range.getClientRects()].some(
          (r) => r.left < h.x + h.width && r.right > h.x && r.top < h.y + h.height && r.bottom > h.y,
        );
      });
    }, box);
    const clip = { x: box.x - 4, y: box.y - 2, width: box.width + 8, height: box.height + 4 };
    const shown = await page.screenshot({ clip });
    await page.addStyleTag({ content: "spark-web-player #resize-handle { visibility: hidden }" });
    const hidden = await page.screenshot({ clip });
    return { shows: !shown.equals(hidden), overText };
  } finally {
    await page.close();
  }
};

describe("the Game Preview's resize handle", () => {
  it("in Chromium, shows clear of location labels that reach the bar's centre", async () => {
    expect(await handle(600, `${URI} : 5`, "")).toEqual({ shows: true, overText: false });
  });

  it("in Chromium, shows clear of a size label that reaches the bar's centre", async () => {
    expect(await handle(600, "", "1920 × 1080 ".repeat(8))).toEqual({ shows: true, overText: false });
  });

  it("in Chromium, shows where the labels end before the bar's centre", async () => {
    expect(await handle(600, "a : 5", "")).toEqual({ shows: true, overText: false });
  });

  it("in Chromium, shows clear of the location labels in a 320px preview", async () => {
    expect(await handle(320, `${URI} : 5`, "320 × 77")).toEqual({ shows: true, overText: false });
  });
});

describe("the Game Preview's bar in a 320px preview", () => {
  it("in Chromium, keeps the size readout inside the bar and clips the location labels instead", async () => {
    const page = await open(320, `${URI} : 5`, "320 × 77");
    try {
      const fit = await page.evaluate(() => {
        const toolbar = document.querySelector("#toolbar")!.getBoundingClientRect();
        const size = document.querySelector("#size-label")!.getBoundingClientRect();
        const left = document.querySelector("#left-items")!.getBoundingClientRect();
        return { sizeInside: size.right <= toolbar.right + 0.5, leftClear: left.right <= size.left + 0.5 };
      });
      expect(fit).toEqual({ sizeInside: true, leftClear: true });
    } finally {
      await page.close();
    }
  });
});
