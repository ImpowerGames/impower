import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { getStyleContent } from "@impower/spark-dom/src/utils/getStyleContent";
import { afterEach, describe, expect, test, vi } from "vitest";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { cascadeStyleImages, captureStyleImageReports } from "./styleImageBridge";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

const file = (name: string) => ({
  uri: `inmemory:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/proj/${name}.svg?v=1`,
  data: BOX,
});

const FILES = [file("ui_box"), file("paper")];

const source = (standing: string, acting: string) => `replace layout main {
  box { image }
}

define style.box {
  image = ${standing}
  (@showing(action)) { image = ${acting} }
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}

scene start
  Hello.
end
`;

const WRITTEN = source("image.ui_box", "image.ui_box:shape.action");

const QUOTED = source('"ui_box"', '"ui_box:shape.action"');

const sheetOf = (text: string): string => {
  const uri = "inmemory:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }, ...FILES] as never,
  });
  const { program } = compiler.compile({ textDocument: { uri } });
  expect(Object.values(program.diagnostics ?? {}).flat()).toEqual([]);
  return getStyleContent(program.styles as never, { breakpoints: {}, theme: new Set<string>() });
};

const styled = (name: string, body: string) => sheetOf(`define style.${name} {\n  ${body}\n}\n\nscene start\n  Hi.\nend\n`);

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  vi.restoreAllMocks();
});

describe("a style's picture reference in the stylesheet (I-4767)", () => {
  test("`image` writes the name in quotes, as the quoted spelling does", () => {
    const sheet = sheetOf(WRITTEN);
    expect(sheet).toContain('--image: "ui_box";');
    expect(sheet).toContain('--image: "ui_box:shape.action";');
    expect(sheet).toEqual(sheetOf(QUOTED));
  });

  test("`background_image` keeps the picture's theme variable", () => {
    expect(styled("menu_card", "background_image = image.paper")).toContain("background-image: var(--theme-image-paper);");
  });
});

describe("a box styled with picture references in the player (I-4767)", () => {
  test("it shows the picture, and bends when an action line shows", async () => {
    const h = createDOMHarness(WRITTEN, 0, { files: FILES, autoOpenAll: false, reactive: true });
    unlayOut = layOutPictures(h.overlay.ownerDocument);
    await h.ready;
    await flushMicrotasks(10);
    const sheet = [...h.overlay.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");
    const pictures = [...sheet.slice(sheet.indexOf(" .box {")).matchAll(/--image: ([^;]+);/g)].map((match) => match[1]!);
    expect(pictures).toEqual(['"ui_box"', '"ui_box:shape.action"']);
    cascadeStyleImages(h.overlay, (el) =>
      !el.classList.contains("box") ? "" : el.closest('[data-showing~="action"]') ? pictures[1]! : pictures[0]!,
    );
    const reports = captureStyleImageReports(h.ui);
    const triggers: string[] = [];
    const playback = MorphPlayback.for(h.overlay);
    const mount = playback.mount.bind(playback);
    vi.spyOn(playback, "mount").mockImplementation((...args) => {
      triggers.push(...args[1].plays.map((play) => play.timing.trigger ?? ""));
      return mount(...args);
    });
    const shown = () => h.overlay.querySelector(".box .image > .instance")?.getAttribute("image");
    const read = async () => {
      (h.ui as unknown as { readStyleImages(): void }).readStyleImages();
      await flushMicrotasks(40);
    };
    h.game.context.system.previewing = undefined;
    h.game.module.ui.setMotion(true);

    await read();
    expect(shown()).toBe("ui_box");
    expect(triggers).toEqual([]);

    (h.ui as unknown as { applyShowing(showing: { changes: Record<string, number> }): void }).applyShowing({ changes: { action: 1 } });
    await read();
    expect(shown()).toBe("ui_box:shape.action");
    expect(triggers).toEqual(["change"]);
    expect(reports.map((report) => report.image)).toEqual(["ui_box", "ui_box:shape.action"]);
  });
});
