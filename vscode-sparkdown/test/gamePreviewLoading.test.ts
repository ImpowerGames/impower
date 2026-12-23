import { JSDOM } from "jsdom";
import { beforeAll, describe, expect, it, vi } from "vitest";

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

let manager: any;

beforeAll(async () => {
  const { SparkdownPreviewGamePanelManager } =
    await import("../src/managers/SparkdownPreviewGamePanelManager");
  manager = SparkdownPreviewGamePanelManager.instance;
}, 120000);

const panelPage = () => {
  const html: string = manager.getWebviewContent(
    { cspSource: "csp", asWebviewUri: (uri: string) => uri },
    { extensionUri: "ext" },
  );
  return new JSDOM(html).window;
};

const shown = (window: Window, element: Element | null) => {
  expect(element).not.toBeNull();
  for (let e: Element | null = element; e; e = e.parentElement) {
    const style = window.getComputedStyle(e);
    if (style.display === "none" || style.opacity === "0") {
      return false;
    }
  }
  return true;
};

const sweepsOn = (window: Window, element: Element) => {
  const sweeps: CSSStyleRule[] = [];
  for (const sheet of Array.from(window.document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      const selector = (rule as CSSStyleRule).selectorText;
      if (!selector?.endsWith("::before")) {
        continue;
      }
      const host = selector.slice(0, -"::before".length);
      const style = (rule as CSSStyleRule).style;
      if (
        element.matches(host) &&
        style.getPropertyValue("content") &&
        style.getPropertyValue("animation")
      ) {
        sweeps.push(rule as CSSStyleRule);
      }
    }
  }
  return sweeps;
};

describe("the Game Preview panel before its first preview", () => {
  it("shows that the preview is loading while the player is hidden", () => {
    const window = panelPage();
    const document = window.document;
    const loading = document.querySelector('[role="progressbar"]');

    expect(shown(window as any, document.querySelector("spark-web-player"))).toBe(
      false,
    );
    expect(shown(window as any, loading)).toBe(true);
    expect(loading?.getAttribute("aria-label")).toBe("Loading Game Preview");
    expect(sweepsOn(window as any, loading!).length).toBeGreaterThan(0);
  });

  it.each(["loading", "preview-loading"])(
    "leaves a game element of class %s unstyled by the panel's indicator",
    (className) => {
      const window = panelPage();
      const document = window.document;
      document.body.classList.add("ready");
      const player = document.querySelector("spark-web-player")!;
      player.innerHTML = `<div id="game"><div id="game-ui"><div class="layouts"><div class="${className}"><div class="text">LOADMARK</div></div></div></div></div>`;
      const layout = player.querySelector(`.${className}`)!;
      const style = window.getComputedStyle(layout);

      expect(shown(window as any, layout)).toBe(true);
      expect(style.height).not.toBe("2px");
      expect(style.overflow).not.toBe("hidden");
      expect(style.pointerEvents).not.toBe("none");
      expect(sweepsOn(window as any, layout)).toEqual([]);
    },
  );

  it("shows the player in place of the loading indicator once revealed", () => {
    const window = panelPage();
    const document = window.document;
    document.body.classList.add("ready");

    expect(shown(window as any, document.querySelector("spark-web-player"))).toBe(
      true,
    );
    expect(shown(window as any, document.querySelector('[role="progressbar"]'))).toBe(
      false,
    );
  });
});
