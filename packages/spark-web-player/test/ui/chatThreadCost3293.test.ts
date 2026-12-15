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

const line = (n: number) => {
  const speaker = n % 3 === 0 ? "BUNNY [send]" : "RAFFLES";
  return `  ${speaker}: ${message(n)}${n === 300 ? " >" : ""}`;
};

const SCRIPT = `define RAFFLES as character with
  name = "Raffles"
end

define BUNNY as character with
  name = "Bunny"
end

scene start
  [[open chat]]
${Array.from({ length: 300 }, (_, i) => line(i + 1)).join("\n")}
end
`;

const browser = streamStackBrowser();

describe("a 300-message built-in chat fires only prepared motion (I-3293)", () => {
  test("from message 280 to 300, no layout is read or measured after a beat's fired mark, and the thread still slides", async () => {
    const page = await browser.open(SCRIPT);
    await call(page, "hurry", message(280));
    await call(page, "follow", message(281));
    const result = await call<FireReads>(page, "readsAfterFire", message(300));
    expect(result.fires, "beats fired while the thread grew").toBeGreaterThanOrEqual(15);
    expect(result.moved, "beats whose thread slid").toBeGreaterThanOrEqual(15);
    expect(result.deferred, "beats that fired after the task that prepared them").toBeGreaterThanOrEqual(result.moved);
    expect(result.reads, "layout reads and measures after a fired mark").toEqual({});
    expect(Object.keys(result.scrollEventReads), "reads by scroll listeners after a fired mark").toEqual(
      Object.keys(result.scrollEventReads).length > 0 ? ["scrollTop"] : [],
    );
    await page.close();
  }, 600_000);
});
