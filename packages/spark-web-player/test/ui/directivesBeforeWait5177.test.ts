import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { cloneMessage } from "@impower/spark-engine/test/harness/cloneMessage";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";
import { MessageRouter } from "../../src/app/MessageRouter";
import AssetManager from "../../src/app/managers/AssetManager";
import UIManager from "../../src/app/managers/UIManager";
import { compile, createStubApp, flushMicrotasks, installJSDOM, SilentPageManager } from "./domTestHarness";

const cleanups: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
  vi.useRealTimers();
});

const story = (lines: string[]) => `layout phone {
  handset { text "Phone" }
}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

async function play(lines: string[]) {
  const program = compile(story(lines));
  const { win, overlay, restore } = installJSDOM();
  let now = 1000;
  Object.defineProperty(win.document, "timeline", { configurable: true, value: { get currentTime() { return now; } } });
  const game: any = gameUnderTest({ program, composeBeats: true, transitions: true, now: () => now, setTimeout: (work: () => void, ms?: number) => setTimeout(work, ms) } as never);
  game.context.system.previewing = undefined;
  const app = createStubApp(overlay, (message) => game.connection.receive(cloneMessage(message)));
  const managers = [new UIManager(app), new AssetManager(app), new SilentPageManager(app)];
  const router = new MessageRouter(
    () => managers,
    (message) => game.connection.receive(cloneMessage(message)),
  );
  app.answer = (message: any, work: Promise<any>) => router.answer(message, work);
  const [ui, assets] = managers as [UIManager, AssetManager, SilentPageManager];
  await ui.onInit();
  await assets.onInit();
  const batches: any[] = [];
  await game.connect((message: any) => {
    if (message.method === "ui/batch" && message.params.beat !== undefined) {
      batches.push(cloneMessage(message));
    }
    router.receive(cloneMessage(message));
  });
  game.module.audio.isReady = () => true;
  cleanups.push(() => {
    ui.onDispose();
    assets.onDispose();
    game.destroy();
    restore();
    win.close();
  });
  const run = async (ms: number) => {
    for (const until = now + ms; now < until; ) {
      now += 10;
      vi.advanceTimersByTime(10);
      game.update({ deltaMS: 10 });
      await flushMicrotasks(30);
    }
  };
  await flushMicrotasks(30);
  game.start();
  await run(1000);
  return {
    batches,
    run,
    click: async () => {
      batches.length = 0;
      await game.onReceive(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
      await run(10);
    },
    shows: (text: string) => (overlay.textContent ?? "").includes(text),
  };
}

const PHONE = "[[open phone using fade over 1s]]";

describe("a line with only directives before a line whose words come after a pause, on the page (#5177)", () => {
  test.each([
    ["the speaker who spoke before", ["ALICE:", "  First.", PHONE, "ALICE:", "  <wait=3> Second."]],
    ["another speaker", ["First.", PHONE, "ALICE:", "  <wait=3> Second."]],
    ["no speaker", ["First.", PHONE, "<wait=3> Second."]],
  ])("the directives are on screen at once when the words have %s", async (_, lines) => {
    const page = await play(lines);
    expect(page.shows("Phone")).toBe(false);
    await page.click();
    await page.run(100);
    expect(page.shows("Phone")).toBe(true);
  });

  test("the directives and words without a pause reach the screen together", async () => {
    const page = await play(["ALICE:", "  First.", PHONE, "ALICE:", "  Second."]);
    await page.click();
    await page.run(100);
    expect(page.shows("Phone")).toBe(true);
    expect(page.shows("Second.")).toBe(true);
    expect(page.batches).toHaveLength(1);
  });
});
