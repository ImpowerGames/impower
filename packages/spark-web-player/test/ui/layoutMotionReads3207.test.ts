// @vitest-environment node
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Reads {
  entries: number;
  inside: number;
  letterBoxes: number;
  settled: number;
  boxes: number;
  letters: number;
}

const message = (n: number) => `message ${n}`;

const SCRIPT = `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  stream.thread.messages #height=240px {
    dialogue.bubble { text }
  }
}

stream phone {
  advance = auto
  pause = 0.6s
  stack = bottom
}

style thread {
  overflow-y = auto
  pointer-events = auto
}

style messages {
  gap = 6px
}

style bubble {
  min-height = 50px
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  transition-timing-function = linear
  @initial { opacity = 0; translate = 0 12px }
}

scene start
  [[open phone]]
${Array.from({ length: 44 }, (_, i) => `  RAFFLES: ${message(i + 1)}${i === 43 ? " >" : ""}`).join("\n")}
end
`;

const browser = streamStackBrowser();

describe("the player's measure of one beat in a long stream (I-3207)", () => {
  test("reads about as much inside the entries at 44 settled messages as at 20, one rect per added entry, and never a letter's box", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(20));
    const fewer = await call<Reads>(page, "measureReads");
    await call(page, "follow", message(44));
    const more = await call<Reads>(page, "measureReads");
    expect(more.settled - fewer.settled, "the thread grew").toBeGreaterThanOrEqual(24);
    expect(more.inside, `reads inside entries: ${more.inside} at 44 against ${fewer.inside} at 20`).toBeLessThanOrEqual(fewer.inside * 1.15);
    expect(more.boxes, `boxes: ${more.boxes} at 44 against ${fewer.boxes} at 20`).toBeLessThanOrEqual(fewer.boxes * 1.15);
    expect(
      more.entries - fewer.entries,
      `entry reads: ${more.entries} at 44 against ${fewer.entries} at 20`,
    ).toBeLessThanOrEqual((more.settled - fewer.settled) * 1.5);
    expect(fewer.letterBoxes + more.letterBoxes, "letters' boxes read").toBe(0);
    expect(fewer.letters + more.letters, "letters measured").toBe(0);
    await page.close();
  }, 300_000);

  test("measures the letters near view when a page rule could give a letter a layout transition through an ancestor's state", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    const plain = await call<Reads>(page, "measureReads");
    const ruled = await call<Reads>(
      page,
      "measureReads",
      ".bubble[data-chosen] .text_letter { transition-property: layout; transition-duration: 0.3s; }",
    );
    expect(plain.letters, "no rule: letters are passed by").toBe(0);
    expect(ruled.letters, "a rule that may match: letters near view are measured").toBeGreaterThan(0);
    await page.close();
  }, 300_000);
});
