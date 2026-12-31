import { describe, expect, test } from "vitest";
import {
  createDOMHarness,
  flushMicrotasks,
  type DOMHarness,
} from "./domTestHarness";

const SOURCE = `layout inventory {
  column.panel #child_gap=8 {
    text.speakername "Inventory"
    text "Rope"
  }
}



scene start
  [[open inventory]]
  HERO: You rummage through your pack.
end
`;

const LINE = SOURCE.split("\n").findIndex((l) => l.includes("You rummage"));

function expectAuthoredKept(h: DOMHarness) {
  const authored = h.overlay.querySelector<HTMLElement>(
    ".panel > .text.speakername",
  );
  expect(authored, h.overlay.innerHTML).not.toBeNull();
  expect(authored!.textContent).toBe("Inventory");
  expect(authored!.style.display).not.toBe("none");
  const builtin = [
    ...h.overlay.querySelectorAll<HTMLElement>(".speakername"),
  ].filter((el) => el.className === "speakername");
  const written = builtin.filter((el) => el.closest(".dialogue"));
  expect(written).toHaveLength(1);
  expect(written[0]!.textContent, written[0]!.outerHTML).toContain("HERO");
  expect(builtin.filter((el) => el.textContent)).toEqual(written);
  expect((h.ui as any).findTargetElements("speakername")).toEqual(builtin);
}

describe("an author's element whose class names a builtin target", () => {
  test("keeps its text when the page resolves the story's write", async () => {
    const h = createDOMHarness(SOURCE, 0, { reactive: true });
    await h.ready;
    h.jumpTo("start");
    let beat = h.nextBeat();
    while (beat) {
      await h.display(beat, true);
      await flushMicrotasks(10);
      beat = h.nextBeat();
    }
    expectAuthoredKept(h);
  });

  test("keeps its text when a composed preview beat writes the target", async () => {
    const h = createDOMHarness(SOURCE, LINE, { reactive: true, compose: true });
    await h.ready;
    await h.rerender(SOURCE, LINE);
    await flushMicrotasks(10);
    expectAuthoredKept(h);
  });

  for (const target of ["note"]) {
    test(`a write to \`${target}\` leaves the layout of that name as it is, with no stream on the screen`, async () => {
      const source = `replace layout textbox {
  content #kind=action #clear { text }
}

layout note {
  text "Do not forget"
  note #clear { text }
}

scene start
  [[open note]]
  @${target}: Bring the rope.
  You leave.
end
`;
      const h = createDOMHarness(source, 0, { reactive: true });
      await h.ready;
      h.jumpTo("start");
      const shown: string[] = [];
      let beat = h.nextBeat();
      while (beat) {
        await h.display(beat, true);
        await flushMicrotasks(10);
        const root = h.overlay.querySelector<HTMLElement>(".note[data-layout-root]");
        shown.push([...(root?.children ?? [])].map((el) => `${el.className}: ${el.textContent}`).join(", "));
        beat = h.nextBeat();
      }
      expect(shown.at(-1)).toBe("text: Do not forget, note: Bring the rope.");
    });
  }

  test("keeps its text in a layout that replaces `main` when the story writes a title", async () => {
    const source = `replace layout main {
  column.panel {
    text.title "Inventory"
    text "Rope"
  }
}



scene start
  ^: Chapter One
  You rummage through your pack.
end
`;
    const h = createDOMHarness(source, 0, { reactive: true });
    await h.ready;
    h.jumpTo("start");
    let beat = h.nextBeat();
    while (beat) {
      await h.display(beat, true);
      await flushMicrotasks(10);
      beat = h.nextBeat();
    }
    const authored = h.overlay.querySelector<HTMLElement>(
      ".panel > .text.title",
    );
    expect(authored, h.overlay.innerHTML).not.toBeNull();
    expect(authored!.textContent).toBe("Inventory");
    expect(authored!.style.display).not.toBe("none");
  });
});
