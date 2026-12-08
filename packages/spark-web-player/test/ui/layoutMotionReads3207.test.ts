// @vitest-environment node
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Reads {
  entries: number;
  inside: number;
  typewriterGeometry: number;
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
  test("reads about as much inside the entries at 44 settled messages as at 20, and a few reads per added entry", async () => {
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
    ).toBeLessThanOrEqual((more.settled - fewer.settled) * 6);
    expect(more.typewriterGeometry, `letter geometry reads: ${more.typewriterGeometry} at 44 against ${fewer.typewriterGeometry} at 20`).toBeLessThanOrEqual(
      fewer.typewriterGeometry * 1.15,
    );
    await page.close();
  }, 300_000);

  test("measures the letters near view while a page rule's transition may name layout", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    const read = await call<Reads>(page, "measureReads");
    expect(read.letters, "the bubbles' layout rule is a page rule naming layout: letters near view are measured").toBeGreaterThan(0);
    await page.close();
  }, 300_000);
});
