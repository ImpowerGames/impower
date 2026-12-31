import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { coordinator } from "./harness/reactiveDrivers";
import { TimedPage } from "./harness/timedPage";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const source = (lines: string) => `override config.ui {
  layouts_initial = { "main" }
}

override typewriter.dialogue {
  letter_pause = 0
}

override typewriter.action {
  letter_pause = 0.02
}

replace layout stage {
}

replace layout main {
  sign { text }
  content.said #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
}

scene start
${lines}
end
`;

const LINES = source("  SAM: One.\n  SAM: Two.\n  SAM: Three.");

const opened = async (script = LINES, options: Parameters<typeof TimedPage.open>[1] = {}) => {
  const page = await TimedPage.open(script, { holdWordsPainted: true, ...options });
  await page.run(200);
  return page;
};

const pointer = (page: TimedPage) => coordinator(page.h).onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));

const answer = async (page: TimedPage) => {
  const answered = page.h.releaseWordsPainted();
  await flushMicrotasks(20);
  return answered;
};

const asked = (page: TimedPage) => wire(page.h.messages).filter((each: any) => each?.method === "ui/words-painted").length;

describe("a line is over once the page has painted its words (I-4961)", () => {
  test("a line whose time is over waits for the page, which is asked once", async () => {
    const page = await opened();
    expect([page.line, page.finished, asked(page)]).toEqual(["One.", false, 1]);
    await answer(page);
    await page.run(10);
    expect([page.line, page.finished, asked(page)]).toEqual(["One.", true, 1]);
  });

  test("a click before the answer shows the line at once, the next one moves on, and a late answer changes nothing", async () => {
    const page = await opened();
    await page.click();
    expect([page.line, page.finished]).toEqual(["One.", true]);
    await page.click();
    expect(page.line).toBe("Two.");
    expect(page.h.releaseWordsPainted()).toBe(1);
    await page.run(200);
    expect([page.line, page.finished]).toEqual(["Two.", false]);
  });

  test("a click that comes before the answer shows the line, though both come between two updates", async () => {
    const page = await opened();
    pointer(page);
    await answer(page);
    await page.run(10);
    expect([page.line, page.finished]).toEqual(["One.", true]);
    await page.click();
    expect(page.line).toBe("Two.");
  });

  test("a click that comes after the answer moves on, though both come between two updates", async () => {
    const page = await opened();
    await answer(page);
    pointer(page);
    await page.run(10);
    expect(page.line).toBe("Two.");
  });

  test("a page that cannot answer holds nothing", async () => {
    const page = await opened();
    page.h.releaseWordsPainted({ code: -32601, message: "nothing on the page handles it" });
    await page.run(10);
    expect(page.finished).toBe(true);
  });

  test("a host that does not draw beats together is not asked", async () => {
    const page = await opened(LINES, { composeBeats: false });
    expect([page.finished, asked(page)]).toEqual([true, 0]);
  });

  test("a line without words is not asked about, and moves on by itself", async () => {
    const page = await opened(source("  [[open main]]\n  SAM: Two."));
    expect([page.line, asked(page)]).toEqual(["Two.", 1]);
  });

  test("a line that types and is shown whole by a click is not asked about", async () => {
    const page = await opened(source("  A line that takes a second or more to type out in full, letter by letter."));
    await page.click();
    expect(page.finished).toBe(true);
    await page.run(3000);
    expect(asked(page)).toBe(0);
  });

  test("a line that types is asked about just before its last letter", async () => {
    const page = await opened(source("  A line that takes a second or more to type out in full, letter by letter."));
    expect(asked(page)).toBe(0);
    await page.run(3000);
    expect([page.finished, asked(page)]).toEqual([false, 1]);
    await answer(page);
    await page.run(10);
    expect(page.finished).toBe(true);
  });

  const turnOf = async (pause: string, paint: number | undefined) => {
    const script = LINES.replace("  content.said #kind=dialogue #clear { text }", `  stream.thread #advance=auto #pause=${pause} { template.bubble #kind=dialogue { text } }`);
    const page = await TimedPage.open(script, { holdWordsPainted: paint !== undefined });
    for (let ms = 0; ms < 700; ms += 10) {
      if (paint !== undefined && page.line === "One." && page.now - page.at("One.") >= paint) {
        await answer(page);
      }
      await page.run(10);
    }
    return page.at("Two.") - page.at("One.");
  };

  test("a line that moves on by itself counts its pause from the end of its words, and never leaves before they are painted", async () => {
    const answeredAtOnce = await turnOf("0.4s", undefined);
    expect(await turnOf("0.4s", 100)).toBe(answeredAtOnce);
    expect(await turnOf("0.05s", 300)).toBeGreaterThanOrEqual(300);
    expect(await turnOf("0.05s", 300)).toBeLessThanOrEqual(320);
  });
});
