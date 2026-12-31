import { afterEach, describe, expect, test, vi } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const ui = (h: UIHarness): any => h.game.module.ui;

const STORY = `replace layout main {
  panel {
    content #kind=dialogue { text }
  }
}

scene start
  Hello.
end
`;

async function open() {
  const h = createHarness(STORY, 0, { reactive: true });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("two games in one process (I-3873)", () => {
  test("a change in one game leaves the other's search caches in place", async () => {
    const [one, two] = [await open(), await open()];
    const walks = vi.spyOn(Element.prototype, "findChildren");
    const searched = (h: UIHarness) => {
      walks.mockClear();
      expect(ui(h).findElements("dialogue")).toHaveLength(1);
      return walks.mock.calls.length > 0;
    };
    searched(one);
    expect(searched(one)).toBe(false);

    const [panel] = ui(two).findElements("panel");
    const added = ui(two).elements.createElement(panel, { name: "note" });
    const other = ui(two).elements.createElement(panel, { name: "note" });
    ui(two).elements.moveElement(other, added);
    ui(two).elements.destroyElement(added);
    expect(searched(one)).toBe(false);
    expect(searched(two)).toBe(true);

    ui(one).elements.createElement(ui(one).findElements("panel")[0], { name: "note" });
    expect(searched(one)).toBe(true);
  });
});

describe("an element that is leaving", () => {
  test("keeps what stands inside it out of every search, and gives it back once it has left", async () => {
    const h = createHarness(
      `override style.main {
  (>> thought) {
    opacity = 1
    transition = "opacity 0.3s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

replace layout main {
  thought #clear {
    frame { text }
  }
  caption #clear { text }
}

scene start
  Begin.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        holdPresence: true,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    const play = async (text: Record<string, { text: string }[]>) => {
      const line = new Coordinator(h.game, { end: 0, text } as never);
      for (let i = 0; i < 10; i += 1) {
        await flushMicrotasks(10);
        line.onUpdate({ deltaMS: 100 } as never);
      }
      await flushMicrotasks(20);
    };
    const settle = async () => {
      while (h.releasePresence() > 0) {
        await flushMicrotasks(40);
      }
    };
    await play({ thought: [{ text: "Hm." }], caption: [{ text: "One." }] });
    await settle();
    const [frame] = ui(h).findElements("frame");
    expect(frame.parent.name).toContain("thought");

    await play({ caption: [{ text: "Two." }] });
    expect(ui(h).searchForAll(ui(h)._root, "frame").map((el: Element) => el.id)).toEqual([frame.id]);
    expect(ui(h).findIds("thought")).toEqual([frame.parent.id]);
    expect(ui(h).findElements("frame")).toHaveLength(0);
    expect(ui(h).findIds("frame")).toEqual([]);
    expect(ui(h).textElements("frame")).toHaveLength(0);

    await settle();
    expect(ui(h).findIds("frame")).toEqual([frame.id]);
  });
});
