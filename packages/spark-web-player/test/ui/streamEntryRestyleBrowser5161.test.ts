// @vitest-environment node
import type { Page } from "playwright";
import { describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

const LINES = [
  "Somewhere with a better view of the river, if the gate is still open.",
  "Is it far from here? I only ask because the rain is about to start.",
  "Not if you keep up with me and leave the umbrella where it is.",
  "Then lead on, and tell me about the gate while we walk.",
];

const STORY = `layout phone {
  thread #height=240px {
    stream.messages #advance=auto #stack=bottom {
      template.bubble #kind=dialogue { text }
    }
  }
}

define style.phone {
  (>> thread) { overflow_y = "auto", pointer_events = "auto" }
}

scene start
  [[open phone]]
${LINES.map((line, i) => `  IRIS: ${line}${i === LINES.length - 1 ? " >" : ""}`).join("\n")}
end
`;

const { open } = streamStackBrowser();

const restyledByAnotherEntry = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  const counts: number[] = [];
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value as unknown as { name: string; args: { elementCount?: number } }[]) {
      if (event.name === "UpdateLayoutTree") {
        counts.push(event.args.elementCount ?? 0);
      }
    }
  });
  await cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline"], excludedCategories: ["*"] },
  });
  const added = await page.evaluate(() => {
    const stream = document.querySelector<HTMLElement>("#game-ui .stream")!;
    const entry = stream.lastElementChild!.cloneNode(true) as HTMLElement;
    stream.append(entry);
    getComputedStyle(entry).opacity;
    return entry.querySelectorAll("*").length + 1;
  });
  const complete = new Promise((done) => cdp.once("Tracing.tracingComplete", done));
  await cdp.send("Tracing.end");
  await complete;
  await cdp.detach();
  expect(counts.length).toBeGreaterThan(0);
  return { added, restyled: counts.reduce((sum, count) => sum + count, 0) };
};

const touchActions = (page: Page) =>
  page.evaluate(() => {
    const thread = document.querySelector<HTMLElement>("#game-ui .thread")!;
    const actions = (els: Iterable<Element>) =>
      [...new Set(Array.from(els, (el) => getComputedStyle(el).touchAction))];
    return {
      follows: thread.matches("[data-follow='end']"),
      inside: actions([thread, ...thread.querySelectorAll("*")]),
      outside: actions([thread.parentElement!, document.querySelector("#game-ui")!]),
    };
  });

describe("in Chromium, a scrolling stream that follows its newest entry (#5161)", () => {
  test("adding an entry styles that entry and not the letters already there", async () => {
    const page = await open(STORY);
    await call(page, "finish");
    const before = await page.evaluate(() => document.querySelectorAll("#game-ui .stream .textletter").length);
    expect(before).toBe(LINES.join("").length);
    const { added, restyled } = await restyledByAnotherEntry(page);
    expect(restyled).toBeGreaterThanOrEqual(added);
    expect(restyled - added).toBeLessThan(before / 4);
  }, 60_000);

  test("lets a finger pan it from any part inside, and nothing outside it", async () => {
    const page = await open(STORY);
    await call(page, "finish");
    expect(await touchActions(page)).toEqual({ follows: true, inside: ["pan-y"], outside: ["none"] });
  }, 60_000);
});
