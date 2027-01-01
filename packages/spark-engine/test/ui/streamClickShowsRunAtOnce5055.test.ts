import { describe, expect, test, vi } from "vitest";
import { click, coordinator, updateGame } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

type Harness = ReturnType<typeof createHarness>;

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `tick${i + 1}`);

const source = ({ lines = numbered(5), first = "", last = "" } = {}) => `define character.RAFFLES {
  name = "RAFFLES"
}

define audio.bell {
  src = "https://example.com/bell.wav"
}

define image.painting {
  src = "https://example.com/painting.png"
}

layout phone {
  thread {
    stream #advance=auto #pause=20s {
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
  [[open phone]]
  RAFFLES: line1
${first ? `  ${first}\n` : ""}${lines.map((line, i) => `${i === lines.length - 1 && last ? `  ${last}\n` : ""}  RAFFLES: <speed=0>${line}`).join("\n")}
  -> DONE
end
`;

async function startPhone(options?: Parameters<typeof source>[0], holdAssets = false) {
  let gathered = 0;
  const delivery: any[] = [];
  const h = createHarness(source(options), 0, {
    reactive: true,
    autoOpenAll: false,
    holdAssets,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
    together: (work) => {
      gathered += 1;
      work();
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  await flushMicrotasks(20);
  for (let count = 0; count < 80 && !(showsLine(h, "line1") && coordinator(h)?._finishedExecution); count++) {
    h.releaseAssets();
    await updateGame(h, 100);
  }
  expect(showsLine(h, "line1")).toBe(true);
  expect(coordinator(h)?._finishedExecution).toBe(true);
  h.reset();
  const finishRun = async () => {
    await click(h);
    delivery.push(...h.messages);
  };
  return { h, delivery, finishRun, deliveries: () => gathered };
}

const showsLine = (h: Harness, line: string) =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("") === line;

const batchWriting = (messages: any[], line: string) =>
  messages.find(
    (message) =>
      message?.method === "ui/batch" &&
      wire([message]).some(
        (inner: any) =>
          inner?.method === "ui/write-text" &&
          !inner.params.held &&
          /template_bubble/.test(inner.params.target) &&
          inner.params.instructions.map((i: any) => i.text).join("") === line,
      ),
  );

describe("one click that finishes a gathered stream run shows its remaining lines at once (#5055)", () => {
  test("shows the last line with the others when it has no sound and no picture to load", async () => {
    const { h, delivery, finishRun, deliveries } = await startPhone();
    await finishRun();
    for (const line of numbered(5)) {
      const batch = batchWriting(delivery, line);
      expect(batch, line).toBeDefined();
      expect(batch.params.time, line).toBeUndefined();
      expect(batch.params.settled, line).toBe(true);
    }
    expect(showsLine(h, "tick5")).toBe(true);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(coordinator(h).shouldContinue()).toBe(0);
    expect(deliveries()).toBe(1);
  });

  test("starts the last line's words with its sound", async () => {
    const { h, delivery, finishRun } = await startPhone({ last: "((play sound bell))" });
    await finishRun();
    for (let count = 0; count < 12; count++) {
      await updateGame(h, 10);
    }
    for (const line of numbered(4)) {
      expect(batchWriting(delivery, line)?.params.time, line).toBeUndefined();
      expect(batchWriting(delivery, line)?.params.settled, line).toBe(true);
    }
    const sound = h.messages.find(
      (message) =>
        message?.method === "audio/batch" &&
        message.params.channel === "sound" &&
        message.params.updates.some((update: any) => update.control === "start"),
    );
    expect(sound?.params.time).toBeGreaterThan(0);
    expect(batchWriting(h.messages, "tick5")?.params.time).toBe(sound.params.time);
  });

  test("starts the last line's words with the music a passed line started", async () => {
    const { h, delivery, finishRun } = await startPhone({ first: "((play music bell loop))" });
    await finishRun();
    for (let count = 0; count < 12; count++) {
      await updateGame(h, 10);
    }
    expect(batchWriting(delivery, "tick4")?.params.time).toBeUndefined();
    const music = h.messages.find(
      (message) => message?.method === "audio/batch" && message.params.channel === "music",
    );
    expect(music?.params.time).toBeGreaterThan(0);
    expect(batchWriting(h.messages, "tick5")?.params.time).toBe(music.params.time);
  });

  test("holds only the last line while its picture loads, then shows both and lets the picture fade in", async () => {
    const { h, delivery, finishRun } = await startPhone({ last: "[[show backdrop painting using fade over 2s]]" }, true);
    await finishRun();
    for (const line of numbered(4)) {
      expect(batchWriting(delivery, line), line).toBeDefined();
    }
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(batchWriting(h.messages, "tick5")).toBeUndefined();
    expect(h.game.module.ui.image.shown("backdrop")).toBeUndefined();
    for (let count = 0; count < 12; count++) {
      h.releaseAssets();
      await updateGame(h, 10);
    }
    expect(batchWriting(h.messages, "tick5")).toBeDefined();
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
    const picture = wire(h.messages).find(
      (message: any) => message?.method === "ui/write-image" && JSON.stringify(message.params.instructions).includes("painting"),
    );
    expect(picture?.params.instant).toBeFalsy();
  });

  test("looks for the rooms of the lines still to come once, not once for each line it shows", async () => {
    const lookups = async (count: number) => {
      const { h, finishRun } = await startPhone({ lines: numbered(count) });
      const spy = vi.spyOn((h.game.module.ui as any).elementTree, "lineTargets");
      await finishRun();
      expect(showsLine(h, `tick${count}`)).toBe(true);
      return spy.mock.calls.length / count;
    };
    const short = await lookups(10);
    const long = await lookups(40);
    expect(long).toBeLessThanOrEqual(short * 1.5);
  });
});
