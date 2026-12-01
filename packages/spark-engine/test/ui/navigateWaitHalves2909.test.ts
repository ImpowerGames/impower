import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SCREENS = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
}
screen menu {
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
animation slow_in {
  keyframes { { opacity = "0" } { opacity = "1" } }
  timing { duration = "4s" }
}
animation late_out {
  keyframes { { opacity = "1" } { opacity = "0" } }
  timing { duration = "1s"; delay = "5s" }
}
define mixed as transition with
  on_show = animation.slow_in
  on_hide = animation.late_out
end
`;

const end = async (line: string): Promise<number> => {
  const h = createHarness(`${SCREENS}
scene start
  [[open pause]]
  Hi.
  ${line}
end
`, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  h.jumpToFlow("start");
  expect(h.errors).toEqual([]);
  h.nextBeat();
  h.nextBeat();
  return h.nextBeat()!.end;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const requested = (h: ReturnType<typeof createHarness>): { id: number; name: string; duration: string }[] =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/animate")
    .flatMap((m: any) =>
      (m.params?.effects ?? []).flatMap((e: any) =>
        e.animations.map((a: any) => ({ id: m.id, name: a.$name, duration: a.timing?.duration })),
      ),
    );

describe("a `navigate` line's `wait` holds for its departing half and then its arriving half (I-2909)", () => {
  test("`[[navigate menu to settings using fade over 2s wait]]` waits 4s", async () => {
    expect(await end("[[navigate menu to settings using fade over 2s wait]]")).toBeCloseTo(4);
  });

  test("each half counts its longest animation, and the halves add", async () => {
    expect(await end("[[navigate menu to settings using mixed wait]]")).toBeCloseTo(10);
  });

  test("a `with` plays beside each half, so it counts in both", async () => {
    expect(await end("[[navigate menu to settings using fade over 1s with shake over 3s wait]]")).toBeCloseTo(6);
    expect(await end("[[navigate menu to settings using fade over 1s with shake after 1s over 0.5s wait]]")).toBeCloseTo(3);
  });

  test("`open` and `close` still hold for their one half", async () => {
    expect(await end("[[close pause using fade over 2s wait]]")).toBeCloseTo(2);
    expect(await end("[[open settings using fade over 2s wait]]")).toBeCloseTo(2);
  });

  test("the line plays its arriving half after its departing half, for as long as its `wait` holds", async () => {
    const h = createHarness(SCREENS, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    ui.setMotion(true);
    h.reset();
    let lineEnded = false;
    void ui.beginLine(0)!.then(() => {
      lineEnded = true;
    });
    ui.beginCompose();
    await ui.applyLayoutInstructions([{ control: "navigate", name: "settings", screen: "menu", using: "fade", over: 2 }], false);
    await ui.endCompose();
    ui.closeLine();
    await flushMicrotasks(40);
    const answer = (name: string) => {
      for (const id of new Set(requested(h).filter((a) => a.name === name).map((a) => a.id))) {
        h.game.connection.receive({ jsonrpc: "2.0", id, result: [0] } as any);
      }
    };
    expect(requested(h).map(({ name, duration }) => ({ name, duration }))).toEqual([{ name: "fadeout", duration: "2s" }]);
    answer("fadeout");
    await flushMicrotasks(40);
    expect(requested(h).map(({ name, duration }) => ({ name, duration }))).toEqual([
      { name: "fadeout", duration: "2s" },
      { name: "fadein", duration: "2s" },
    ]);
    expect(lineEnded).toBe(false);
    answer("fadein");
    await flushMicrotasks(40);
    expect(lineEnded).toBe(true);
    ui.setMotion(false);
    expect(await end("[[navigate menu to settings using fade over 2s wait]]")).toBeCloseTo(2 + 2);
  });
});

const PLAYED = `layout main {
  backdrop {
    image
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}
screen menu {
}
layout pause in menu {
  text "Paused"
}
layout settings in menu {
  text "Settings"
}
layout panel {
  text "Panel"
}
define BG as image with
  src = "https://example.com/bg.png"
end
`;

const seconds = (value: unknown): number =>
  typeof value === "number" ? value : parseFloat(String(value ?? "0")) / (String(value).endsWith("ms") ? 1000 : 1);

const lasts = (value: unknown): number => {
  if (!value || typeof value !== "object") {
    return 0;
  }
  const own = (value as any).timing ? seconds((value as any).timing.delay) + seconds((value as any).timing.duration) : 0;
  return Math.max(own, ...Object.values(value).map(lasts));
};

const motionLines = [
  ["[[navigate menu to settings using fade over 2s wait]]", 4000, true],
  ["[[open panel using fade over 2s wait]]", 2000, true],
  ["[[close pause using fade over 2s wait]]", 2000, true],
  ["[[show backdrop BG using fade over 2s wait]]", 2000, false],
] as const;

describe("a played line with `wait` and no text continues when its motion ends (I-2909)", () => {
  test.each(motionLines)("`%s` continues at %ims (the line waits for its motion: %s)", async (line, motionEnd, owned) => {
    const h = createHarness(`${PLAYED}
scene start
  ${line}
end
`, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      holdExits: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    const clock = { now: 0 };
    h.game.context.system.now = () => clock.now;
    const ui: any = h.game.module.ui;
    await ui.openLayout("pause", undefined, true);
    if (line.includes("backdrop")) {
      await ui.image.write("backdrop", [{ control: "show", assets: ["BG"] }], true);
    }
    ui.setMotion(true);
    h.jumpToFlow("start");
    const beat = h.nextBeat()!;
    expect(h.errors).toEqual([]);
    h.reset();
    const coordinator: any = new Coordinator(h.game, beat as any);
    const sent = new Map<number, number>();
    const answered = new Set<number>();
    let continuedAt: number | null = null;
    let motionEndedAt = 0;
    for (let step = 0; step < 120 && continuedAt == null; step += 1) {
      for (const m of wire(h.messages)) {
        const held = m?.method === "ui/animate" || (m?.method === "ui/write-image" && m.params?.reportsExit);
        if (held && "id" in m && !sent.has(m.id)) {
          sent.set(m.id, clock.now + lasts(m.params) * 1000);
        }
      }
      for (const [id, due] of sent) {
        if (!answered.has(id) && clock.now >= due) {
          answered.add(id);
          motionEndedAt = Math.max(motionEndedAt, clock.now);
          h.game.connection.receive({ jsonrpc: "2.0", id, result: [0] } as any);
        }
      }
      await flushMicrotasks(10);
      clock.now += 100;
      coordinator._onTick?.(100);
      coordinator._elapsedMS += 100;
      if (coordinator.shouldContinue() === 1) {
        continuedAt = clock.now;
      }
    }
    ui.setMotion(false);
    expect(sent.size > 0).toBe(owned);
    if (owned) {
      expect(motionEndedAt).toBeGreaterThanOrEqual(motionEnd);
    }
    expect(continuedAt).not.toBeNull();
    expect(continuedAt!).toBeGreaterThanOrEqual(motionEnd);
    expect(continuedAt!).toBeLessThanOrEqual(motionEnd + 300);
  });
});
