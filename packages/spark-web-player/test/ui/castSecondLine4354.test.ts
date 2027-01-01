import { afterEach, describe, expect, test, vi } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { advanceTo, timeline, useTimedAnimations } from "./timedAnimation";

const story = (content: string, lines: string[], styles = "") => `define character.sam {
  name = "SAM"
}

define character.mia {
  name = "MIA"
}

${styles}

replace layout main {
  content #kind=action #clear { text }
  cast {
    template.actor {
      ${content} { text }
    }
  }
}

scene start
  [[open main]] ${lines[0]}
${lines.slice(1).map((line) => `  ${line}`).join("\n")}
end
`;

const CLEARED = "content #kind=dialogue #clear";
const KEPT = "content #kind=dialogue";

const FADES = `define style.content {
  transition = "opacity 0.2s linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}`;

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function play(source: string) {
  const h = createDOMHarness(source, 0, { compose: true, autoOpenAll: false });
  await h.ready;
  restore = useTimedAnimations(h);
  h.game.context.system.now = () => timeline.currentTime;
  h.game.module.ui.sweepReconcile();
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks(15);
      vi.advanceTimersByTime(0);
    }
  };
  const run = async (ms: number) => {
    const end = timeline.currentTime + ms;
    while (timeline.currentTime < end) {
      const from = timeline.currentTime;
      await advanceTo(Math.min(end, from + 10));
      h.ui.onUpdate({ elapsedTime: timeline.currentTime / 1000 } as never);
      h.game.update({ deltaMS: timeline.currentTime - from } as never);
      await settle();
    }
  };
  const cards = () =>
    Object.fromEntries(
      [...h.overlay.querySelectorAll<HTMLElement>("[data-speaker]")].map((card) => [
        card.dataset["speaker"],
        [...card.querySelectorAll(".text .textletter")].map((part) => part.textContent).join(""),
      ]),
    );
  h.game.start();
  await settle();
  await run(1500);
  return {
    cards,
    run,
    click: async (ms = 1500) => {
      h.game.clickedToContinue();
      await settle();
      await run(ms);
    },
    back: async () => {
      expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
      await settle();
      await run(1500);
    },
  };
}

describe("the words on a cast's card (I-4354)", () => {
  test.each([
    ["marked `#clear`", CLEARED],
    ["with no `#clear`", KEPT],
  ])("are those of its speaker's latest line, on an element %s, as the story goes on and steps back", async (_, content) => {
    const page = await play(story(content, ["sam: First.", "sam: Second.", "sam: Third."]));
    expect(page.cards()).toEqual({ sam: "First." });
    await page.click();
    expect(page.cards()).toEqual({ sam: "Second." });
    await page.back();
    expect(page.cards()).toEqual({ sam: "First." });
    await page.click();
    expect(page.cards()).toEqual({ sam: "Second." });
    await page.click();
    expect(page.cards()).toEqual({ sam: "Third." });
  });

  test("replace the same words when a line repeats them", async () => {
    const page = await play(story(CLEARED, ["sam: Again.", "sam: Again."]));
    await page.click();
    expect(page.cards()).toEqual({ sam: "Again." });
  });

  test("are replaced from the first moment the next line types", async () => {
    const page = await play(story(CLEARED, ["sam: First.", "sam: Second."]));
    await page.click(30);
    expect(page.cards()).toEqual({ sam: "Second." });
  });

  test("are replaced on a card whose words fade in and out", async () => {
    const page = await play(story(CLEARED, ["sam: First.", "sam: Second."], FADES));
    await page.click();
    expect(page.cards()).toEqual({ sam: "Second." });
    await page.back();
    expect(page.cards()).toEqual({ sam: "First." });
  });

  test("are replaced while the words of the line before last still fade out", async () => {
    const page = await play(story(CLEARED, ["sam: First.", "The clock ticks.", "sam: Second."], FADES));
    await page.click(60);
    await page.click();
    expect(page.cards()).toEqual({ sam: "Second." });
  });

  test("grow by the rest of a line that goes on in the same box after a click", async () => {
    const page = await play(story(CLEARED, ["sam: First .. > .. and more.", "sam: Second."]));
    expect(page.cards()).toEqual({ sam: "First" });
    await page.click();
    expect(page.cards()).toEqual({ sam: "First and more." });
    await page.click();
    expect(page.cards()).toEqual({ sam: "Second." });
  });

  test("stay through lines that write elsewhere when the element has no `#clear`", async () => {
    const page = await play(story(KEPT, ["sam: First.", "The clock ticks.", "mia: Hello.", "sam: Second."]));
    await page.click();
    expect(page.cards()).toEqual({ sam: "First." });
    await page.click();
    expect(page.cards()).toEqual({ sam: "First.", mia: "Hello." });
    await page.click();
    expect(page.cards()).toEqual({ sam: "Second.", mia: "Hello." });
  });
});
