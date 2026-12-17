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

const script = (template: string) => `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  stream.thread.messages #height=240px {
    ${template}
  }
}

define stream.phone {
  advance = "auto"
  pause = "0.6s"
  stack = "bottom"
}

define style.thread {
  overflow_y = "auto"
  pointer_events = "auto"
}

define style.messages {
  gap = "6px"
}

define style.bubble {
  min_height = "50px"
  transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  transition_timing_function = "linear"
  (@initial) { opacity = 0, translate = "0 12px" }
}

scene start
  [[open phone]]
${Array.from({ length: 30 }, (_, i) => `  RAFFLES: ${message(i + 1)}${i === 29 ? " >" : ""}`).join("\n")}
end
`;

const browser = streamStackBrowser();

describe("a beat in a long stream fires only prepared motion (I-3292)", () => {
  test.each([
    ["its text directly in the template", "template.dialogue.bubble { text }"],
    ["its text in a classed line element below the template (I-3367)", "template.dialogue.bubble { dialogue.chat_text { text } }"],
    ["its text in a classed line element nested in a class (I-3367)", "template.dialogue.bubble { chat_text { dialogue.inner { text } } }"],
  ])("with %s, no layout is read or measured from a beat's fired mark to the end of that task, and the thread still slides", async (_form, template) => {
    const page = await browser.open(script(template));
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
