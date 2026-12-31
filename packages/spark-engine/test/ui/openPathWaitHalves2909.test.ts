import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { seconds, wire } from "./harness/wireMessages";

const SOURCE = `replace layout stage {
  backdrop {
    image
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
layout menu {
  slot { pause | settings }
}
layout pause {
  text "Paused"
}
layout settings {
  text "Settings"
}
layout panel {
  text "Panel"
}
define image.BG {
  src = "https://example.com/bg.png"
}
`;

const lasts = (value: unknown): number => {
  if (!value || typeof value !== "object") {
    return 0;
  }
  const own = (value as any).timing ? seconds((value as any).timing.delay) + seconds((value as any).timing.duration) : 0;
  return Math.max(own, ...Object.values(value).map(lasts));
};

const STEP = 100;

async function play(line: string, shown: string[], ticks = 120, transitions = true, runAll = false, source = SOURCE) {
  const h = createHarness(`${source}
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
  for (const layout of shown) {
    await ui.openLayout(layout, undefined, true);
  }
  if (line.includes("backdrop")) {
    await ui.image.write("backdrop", [{ control: "show", assets: ["BG"] }], true);
  }
  ui.setMotion(true);
  h.game.context.system.transitions = transitions;
  h.jumpToFlow("start");
  const beat = h.nextBeat()!;
  expect(h.errors).toEqual([]);
  h.reset();
  const coordinator: any = new Coordinator(h.game, beat as any);
  const due = new Map<number, number>();
  const answered = new Set<number>();
  const played: { names: string[]; sentAt: number; answeredAt?: number }[] = [];
  const records = new Map<number, (typeof played)[number]>();
  let continuedAt: number | null = null;
  let motionEndedAt = 0;
  for (let step = 0; step < ticks && (runAll || continuedAt == null); step += 1) {
    for (const [m, start] of h.messages.flatMap((sent) => wire([sent]).map((inner): [any, number] => [inner, sent?.params?.time ?? clock.now]))) {
      const held = m?.method === "ui/animate" || (m?.method === "ui/write-image" && m.params?.reportsExit);
      if (held && "id" in m && !due.has(m.id)) {
        due.set(m.id, start + lasts(m.params) * 1000);
        const record = {
          names: (m.params?.effects ?? []).flatMap((e: any) => (e.animations ?? []).map((a: any) => a.$name)),
          sentAt: start,
        };
        records.set(m.id, record);
        played.push(record);
      }
    }
    for (const [id, at] of due) {
      if (!answered.has(id) && clock.now >= at) {
        answered.add(id);
        records.get(id)!.answeredAt = at;
        motionEndedAt = Math.max(motionEndedAt, at);
        h.game.connection.receive({ jsonrpc: "2.0", id, result: [0] } as any);
      }
    }
    await flushMicrotasks(10);
    clock.now += STEP;
    coordinator._onTick?.(STEP);
    coordinator._elapsedMS += STEP;
    if (continuedAt == null && coordinator.shouldContinue() === 1) {
      continuedAt = clock.now;
    }
  }
  const typed = wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && !m.params?.held && m.params?.instructions?.some((i: any) => i.text),
  );
  const firstLetterAt = typed.length
    ? Math.min(
        ...typed.map((m: any) => m.params.time + 1000 * (m.params.instructions.find((i: any) => i.text)?.after ?? 0)),
      )
    : null;
  ui.setMotion(false);
  return { requested: due.size, played, motionEndedAt, continuedAt, firstLetterAt };
}

describe("in play, a layout line's `wait` holds until the motion it plays has ended (I-2909)", () => {
  test.each([
    ["[[open menu to settings using fade over 2s wait]]", ["pause"], 2000],
    ["[[open menu to settings using fade over 2s wait]]", [], 2000],
    ["[[open panel using fade over 2s wait]]", ["pause"], 2000],
    ["[[close menu using fade over 2s wait]]", ["pause"], 2000],
    ["[[open panel using fade over 2s]] [[show backdrop BG using fade over 2s wait]]", [], 2000],
    ["[[show backdrop BG using fade over 2s wait]]", [], 2000],
  ] as const)("`%s` with %j showing continues at %ims", async (line, shown, at) => {
    const { requested, continuedAt } = await play(line, [...shown]);
    expect(requested > 0 || line.startsWith("[[show")).toBe(true);
    expect(continuedAt).not.toBeNull();
    expect(continuedAt!).toBeGreaterThanOrEqual(at);
    expect(continuedAt!).toBeLessThanOrEqual(at + 4 * STEP);
  });

  test.each([
    ["an `open … to …` whose layout is already showing", "[[open menu to settings using fade over 2s wait]]", ["settings"], true],
    ["an `open` of a layout already open", "[[open menu using fade over 2s wait]]", ["pause"], true],
  ] as const)("%s plays nothing and continues at once", async (_, line, shown, transitions) => {
    const { requested, continuedAt } = await play(line, [...shown], 30, transitions, true);
    expect(requested).toBe(0);
    expect(continuedAt).not.toBeNull();
    expect(continuedAt!).toBeLessThanOrEqual(300);
  });

  test("when the line does not own its motion, an `open … to … wait` holds for its halves playing together", async () => {
    const { played, continuedAt } = await play(
      "[[open menu to settings using fade over 2s wait]]",
      ["pause"],
      30,
      false,
      true,
    );
    expect(played.map((p) => p.names).sort()).toEqual([["fadein"], ["fadeout"]]);
    const [first, second] = played;
    expect(second!.sentAt).toBe(first!.sentAt);
    expect(second!.sentAt).toBeLessThan(first!.answeredAt!);
    const ended = Math.max(...played.map((p) => p.answeredAt!));
    expect(ended - first!.sentAt).toBeGreaterThanOrEqual(2000);
    expect(continuedAt).not.toBeNull();
    expect(continuedAt!).toBeGreaterThanOrEqual(ended - STEP);
    expect(continuedAt!).toBeLessThanOrEqual(ended + 300);
  });

  test.each([
    ["in play", true, "#swap=wait", 4000],
    ["in a game that plays no transitions", false, "#swap=wait", 4000],
    ["in a game that plays no transitions, where a live value counts as `together`", false, "#swap={mode}", 2000],
  ])("with `#swap` on the element around the slot, %s, a `wait` holds: %s %s %i (#3802)", async (_, transitions, swap, at) => {
    const source = `store mode = "wait"
${SOURCE.replace("  slot { pause | settings }", `  page ${swap} { slot { pause | settings } }`)}`;
    const { continuedAt } = await play("[[open menu to settings using fade over 2s wait]]", ["pause"], 120, transitions, false, source);
    expect(continuedAt).not.toBeNull();
    expect(continuedAt!).toBeGreaterThanOrEqual(at);
    expect(continuedAt!).toBeLessThanOrEqual(at + 4 * STEP);
  });

  test("the departing half and the arriving half start together", async () => {
    const { played } = await play("[[open menu to settings using fade over 2s wait]]", ["pause"], 30, true, true);
    expect(played.map((p) => p.names)).toEqual([["fadeout"], ["fadein"]]);
    const [departing, arriving] = played;
    expect(arriving!.sentAt).toBe(departing!.sentAt);
    expect(arriving!.answeredAt).toBe(departing!.answeredAt);
    expect(arriving!.answeredAt).toBeGreaterThanOrEqual(arriving!.sentAt + 2000);
  });

  test("a textless layout line with `wait` closes a text box that opened by itself", async () => {
    const h = createHarness(`layout note {
  paper {
    content {
      text
    }
  }
}
layout panel {
  text "Panel"
}

scene start
  @note: Before.
  [[open panel using fade over 2s wait]]
  @note: After.
end
`, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    new Coordinator(h.game, h.nextBeat()! as any);
    await flushMicrotasks(40);
    expect(ui.findIds("note")).toHaveLength(1);
    const line = h.nextBeat()!;
    expect(line.text).toBeUndefined();
    h.reset();
    new Coordinator(h.game, line as any);
    await flushMicrotasks(40);
    for (const m of wire(h.messages).filter((m: any) => m?.method === "ui/animate")) {
      h.game.connection.receive({ jsonrpc: "2.0", id: m.id, result: [0] } as any);
    }
    await flushMicrotasks(40);
    expect(ui.findIds("note")).toEqual([]);
  });

  test.each([
    ["[[close menu using fade over 2s wait]] Hello.", ["pause"]],
    ["[[open panel using fade over 0.5s wait]] [[close menu using fade over 2s]] Hello.", ["pause"]],
  ] as const)("the words of `%s` start when the layout that closes has left", async (line, shown) => {
    const { motionEndedAt, firstLetterAt } = await play(line, [...shown], 70);
    expect(motionEndedAt).toBeGreaterThanOrEqual(2000);
    expect(firstLetterAt).not.toBeNull();
    expect(firstLetterAt!).toBeGreaterThanOrEqual(motionEndedAt);
    expect(firstLetterAt!).toBeLessThanOrEqual(motionEndedAt + 300);
  });

  test("without `wait`, words beside a layout that closes start at once", async () => {
    const { motionEndedAt, firstLetterAt } = await play("[[close menu using fade over 2s]] Hello.", ["pause"], 70, true, true);
    expect(motionEndedAt).toBeGreaterThanOrEqual(2000);
    expect(firstLetterAt).not.toBeNull();
    expect(firstLetterAt!).toBeLessThanOrEqual(300);
  });

  test("text after an `open … to … wait` starts typing when the switch has ended", async () => {
    const { motionEndedAt, firstLetterAt } = await play(
      "[[open menu to settings using fade over 2s wait]] Hello.",
      ["pause"],
      70,
    );
    expect(motionEndedAt).toBeGreaterThanOrEqual(2000);
    expect(motionEndedAt).toBeLessThanOrEqual(2000 + 4 * STEP);
    expect(firstLetterAt).not.toBeNull();
    expect(firstLetterAt!).toBeGreaterThanOrEqual(motionEndedAt);
    expect(firstLetterAt!).toBeLessThanOrEqual(motionEndedAt + 300);
  });
});
