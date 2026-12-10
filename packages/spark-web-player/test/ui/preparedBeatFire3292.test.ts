// @vitest-environment node
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface FireReads {
  fires: number;
  deferred: number;
  moved: number;
  reads: Record<string, number>;
  scrollEventReads: Record<string, number>;
}

const message = (n: number) => `message ${n}`;

const SCRIPT = `define RAFFLES as character with
  name = "RAFFLES"
end

layout phone {
  stream.thread.messages #height=240px {
    template.dialogue.bubble { text }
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
${Array.from({ length: 30 }, (_, i) => `  RAFFLES: ${message(i + 1)}${i === 29 ? " >" : ""}`).join("\n")}
end
`;

const browser = streamStackBrowser();

describe("a beat in a long stream fires only prepared motion (I-3292)", () => {
  test("no layout is read or measured from a beat's fired mark to the end of that task, and the thread still slides", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "follow", message(12));
    const result = await call<FireReads>(page, "readsAfterFire", message(20));
    expect(result.fires, "beats fired while the thread grew").toBeGreaterThanOrEqual(6);
    expect(result.moved, "beats whose thread slid").toBeGreaterThanOrEqual(6);
    expect(result.deferred, "beats that fired after the task that prepared them").toBeGreaterThanOrEqual(result.moved);
    expect(result.reads, "layout reads and measures after a fired mark").toEqual({});
    expect(Object.keys(result.scrollEventReads), "reads by scroll listeners after a fired mark").toEqual(
      Object.keys(result.scrollEventReads).length > 0 ? ["scrollTop"] : [],
    );
    await page.close();
  }, 300_000);
});
