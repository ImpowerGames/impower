import { afterEach, describe, expect, it } from "vitest";
import UIManager from "../../src/app/managers/UIManager";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const LOOKS = Array.from({ length: 12 }, (_, i) => `look${i}`);
const PICTURES = [...LOOKS, "held"];

const portraitAt = (line: number) => (line === 11 ? "held" : LOOKS[(line * 5) % 12]);

const SOURCE = `${PICTURES.map(
  (name) => `define image.${name} {
  src = "https://example.com/${name}.svg"
}
`,
).join("\n")}
override config.assets {
  beat_timeout = 0
}

scene start
  [[show backdrop look0]]
${Array.from({ length: 40 }, (_, i) => `  [[show portrait ${portraitAt(i)}]]\n  Line ${i}.\n`).join("")}  done
end
`;

const lineOf = (text: string) => SOURCE.split("\n").indexOf(`  ${text}`);

const DRAW_MS = 100;

let h: Awaited<ReturnType<typeof createPlayerHarness>> | undefined;
let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  h?.dispose();
  h = undefined;
});

const recordDrawing = () => {
  const drawn: string[] = [];
  const proto = UIManager.prototype as any;
  const mountAhead = proto.mountAhead;
  proto.mountAhead = function (picture: any) {
    drawn.push(String(picture.content.imageNames));
    let finished = false;
    const span = { remove() {} };
    return [
      {
        span,
        get drawn() {
          return finished;
        },
        whenDrawn: () =>
          new Promise<void>((resolve) =>
            setTimeout(() => {
              finished = true;
              resolve();
            }, DRAW_MS),
          ),
        dispose() {},
      },
    ];
  };
  restore = () => {
    proto.mountAhead = mountAhead;
  };
  return drawn;
};

const followInspector = (controller: any) => {
  controller._inspectorFollowsCursor = true;
  controller.inspectorPreviewEligible = () => true;
  controller.inspectStoppedDefinition = async () => {
    await settle(DRAW_MS * 3);
    return false;
  };
};

describe("drawing ahead waits for the beat the reader moved to (#3528)", () => {
  const click = async (follow: boolean) => {
    const drawn = recordDrawing();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: lineOf("Line 10.") },
      holdImage: (src) => (src.includes("held.svg") ? held : undefined),
    });
    const win = h.overlay.ownerDocument.defaultView as any;
    win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
    await h.compile();
    if (follow) followInspector(h.controller);
    for (let i = 0; i < 1000 && drawn.length === 0; i++) {
      await settle(5);
    }
    expect(drawn.length).toBeGreaterThan(0);
    const shows = (text: string) => h!.overlay.textContent?.includes(text) ?? false;
    expect(shows("Line 11.")).toBe(false);

    const before = drawn.length;
    const { previewed } = await h.selectWithoutWaiting(lineOf("Line 11."));
    await settle(DRAW_MS * 6);
    const whilePending = drawn.slice(before);
    expect({ painted: shows("Line 11."), whilePending }).toEqual({ painted: false, whilePending: [] });

    release();
    await previewed;
    for (let i = 0; i < 1000 && !shows("Line 11."); i++) {
      await settle(5);
    }
    expect(shows("Line 11.")).toBe(true);
    const atPaint = drawn.length;
    for (let i = 0; i < 1000 && drawn.length === atPaint; i++) {
      await settle(5);
    }
    expect(drawn.length).toBeGreaterThan(atPaint);
  };

  it("draws nothing ahead from a stopped-preview click until that line paints, and draws ahead again after", () => click(false), 120_000);

  it("draws nothing ahead from a stopped-preview click while the definition inspector follows the cursor, until that line paints", () => click(true), 120_000);
});
