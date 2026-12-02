import { describe, expect, test, vi } from "vitest";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#e0a000"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const SOURCE = `define hero as character with
  name = "HERO"
end

layout card {
  box {
    image
  }
}

style box {
  position = absolute
  top = 0
  left = 0
  width = 240px
  height = 240px
  image = ui_box
}

scene start
  HERO:
    Before the card.

  [[open card]]

  HERO:
    The card is open now.

  HERO:
    A second line.
end
`;

const OPEN_LINE = SOURCE.split("\n").findIndex((line) => line.includes("[[open card]]"));

type Report = { element: string; image: string };

async function previewed() {
  const h = createDOMHarness(SOURCE, 0, { files: FILES, autoOpenAll: false, reactive: true });
  await h.ready;
  await flushMicrotasks(10);
  const view = h.overlay.ownerDocument.defaultView!;
  const computed = view.getComputedStyle.bind(view);
  view.getComputedStyle = ((el: Element) => {
    const style = computed(el);
    return new Proxy(style, {
      get(target, key) {
        if (key === "getPropertyValue") {
          return (name: string) =>
            name === "--image" ? (el.classList.contains("box") ? '"ui_box"' : "") : target.getPropertyValue(name);
        }
        return Reflect.get(target, key);
      },
    });
  }) as typeof view.getComputedStyle;
  const reports: Report[] = [];
  const app = (h.ui as any).app;
  const emit = app.emit.bind(app);
  app.emit = (message: any) => {
    if (message?.method === "ui/style-image") {
      reports.push(message.params);
    }
    return emit(message);
  };
  await h.preview(OPEN_LINE);
  await flushMicrotasks(40);
  return { h, reports };
}

const box = (h: DOMHarness): HTMLElement => {
  const found = h.overlay.querySelector(".box") as HTMLElement | null;
  if (!found) {
    throw new Error("no box in the player");
  }
  return found;
};

const read = async (h: DOMHarness) => {
  (h.ui as any).readStyleImages();
  await flushMicrotasks(20);
};

describe("a style-drawn picture after a new player manager takes over the same elements (#3120)", () => {
  test("the reused holder reports its picture to the new manager, so the engine draws it", async () => {
    const { h, reports } = await previewed();
    await read(h);
    expect(reports.map((report) => report.image)).toEqual(["ui_box"]);
    expect(box(h).style.display).not.toBe("none");
    const before = box(h);
    reports.length = 0;
    await h.rerender(SOURCE, OPEN_LINE);
    expect(box(h)).toBe(before);
    await read(h);
    expect(reports.map((report) => report.image)).toEqual(["ui_box"]);
    expect(box(h).style.display).not.toBe("none");
  });
});
