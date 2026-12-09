import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";

type Harness = ReturnType<typeof createHarness>;

const shown = (h: Harness): string => Object.entries(coordinator(h)?._instructions?.text ?? {})
  .filter(([target]) => target === "dialogue")
  .flatMap(([, events]: [string, any]) => events.map((event: any) => event.text)).join("");

describe("audio carried through a finished run on channels named after Object.prototype properties (I-2743)", () => {
  test.each(["constructor", "__proto__"])("a loop on a channel named %s, written on a skipped line, plays when a click finishes the run", async (channel) => {
    const h = createHarness(`define RAFFLES as character with
  name = "RAFFLES"
end
define beep as audio with
  src = "https://example.com/beep.wav"
end
layout phone {
  thread { stream { template.dialogue { text } } }
}
stream phone { advance = auto; pause = 0.6s }
scene start
  [[open phone]]
  RAFFLES: one
  ((play ${channel} beep loop))
  RAFFLES: two
  RAFFLES: three >
end
`, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(10);
    for (let i = 0; i < 10 && !shown(h); i += 1) await tick(h, 0);
    expect(shown(h)).toBe("one");
    await press(h);
    h.releaseAssets();
    for (let i = 0; i < 5; i += 1) await tick(h, 0);
    expect(shown(h)).toBe("three");
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect([...h.game.module.audio.loopsPlaying()].map(([name, sounds]) => [name, [...sounds.keys()]]))
      .toEqual([[channel, ["audio.beep"]]]);
  });
});
