import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { coordinator } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const SOURCE = ({ first = "SAM: One.", held = "[[show portrait HERO]]", next = "", after = "SAM: After.", style = "" }) => `override config.ui {
  layouts_initial = { }
}

define image.HERO {
  src = "https://example.com/hero.png"
}

define image.OLD {
  src = "https://example.com/old.png"
}

define image.BOB {
  src = "https://example.com/bob.png"
}

define style.box {
  transition = "layout 2s"
}
${style}
layout page {
  margin {
    slot { main }
  }
}

replace layout stage {
  portrait { image }
}
replace layout main {
  box {
    speakername #clear { text }
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }
  choice.0 #clear { text }
}

scene start
  ${first}
  choose
    SAM: Never shown. ${held}
    + [Yes]
      ${next}
  end
  ${after}
end
`;

interface Story {
  h: UIHarness;
  clock: { now: number };
}

const step = async ({ h, clock }: Story, ms = 100) => {
  clock.now += ms;
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(20);
};

const finish = async (story: Story) => {
  for (let i = 0; i < 100 && !coordinator(story.h)?._finishedExecution; i += 1) {
    story.h.releaseWords();
    story.h.releasePresence();
    await step(story);
  }
  expect(coordinator(story.h)?._finishedExecution).toBe(true);
};

const chooseYes = async (story: Story) => {
  story.h.reset();
  await story.h.game.onReceive(EventMessage.type.notification({ type: "keydown", key: "1" } as never));
  await step(story, 16);
};

const playUntil = async (story: Story, event: string, act = () => {}) => {
  for (let i = 0; i < 40 && !events(story.h).includes(event); i += 1) {
    act();
    await step(story, 16);
  }
  expect(events(story.h)).toContain(event);
};

const typeUntil = (story: Story, event: string) =>
  playUntil(story, event, () => {
    story.h.releasePresence();
    story.h.releaseWords();
  });

const leaveLine = async (source: string, before: (story: Story) => Promise<void>, after: (story: Story) => Promise<void> = async () => {}): Promise<Story> => {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdWords: true,
    holdPresence: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  const story = { h, clock };
  h.game.start();
  await flushMicrotasks(20);
  await finish(story);
  h.game.clickedToContinue();
  await flushMicrotasks(20);
  await step(story, 0);
  expect(h.heldWords()).toHaveLength(1);
  await before(story);
  await chooseYes(story);
  await after(story);
  await finish(story);
  return story;
};

const leaveHeldLine = (source: string, _target?: string) => leaveLine(source, async () => {});

const leaveTypingLine = (source: string, target = "portrait") =>
  leaveLine(source, async (story) => {
    story.h.releaseWords();
    await step(story, 50);
    expect(events(story.h, target)).toContain("show HERO");
  });

const pictureWrites = (h: UIHarness, target = "portrait"): string[] =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-image" && m.params.target === target)
    .map((m: any) => m.params.instructions.map(({ control, content }: any) => [control, content?.imageNames].filter(Boolean).join(" ")).join() || "none");

const events = (h: UIHarness, target = "portrait"): string[] =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-image" && m.params.target === target)
    .flatMap((m: any) => m.params.instructions.map(({ control, content }: any) => [control, content?.imageNames].filter(Boolean).join(" ")));

const once = (names: string[]) => names.filter((name, i) => name !== names[i - 1]);

const nextLine = async (story: Story) => {
  await finish(story);
  story.h.reset();
  story.h.game.clickedToContinue();
  await flushMicrotasks(20);
  await finish(story);
};

const HIDES = "[[hide portrait using fade]]\n      They walk away.";

describe("a picture that a line was left before showing (I-4566)", () => {
  test.each([
    ["with no picture before it", "SAM: One."],
    ["over an earlier picture", "[[show portrait OLD]] SAM: One."],
  ])("is not drawn where the next line fades its place out: %s", async (_, first) => {
    const { h } = await leaveHeldLine(SOURCE({ first, next: HIDES }));
    expect(once(events(h))).toEqual(["hide"]);
  });

  test("is not drawn where the next line hides its place by its style", async () => {
    const style = `
override style.stage {
  (>> portrait) {
    opacity = 1
    transition = "opacity 0.5s"
    (@hide) { opacity = 0 }
  }
}
`;
    const { h } = await leaveHeldLine(SOURCE({ first: "[[show portrait OLD]] SAM: One.", style, next: "[[hide portrait]]\n      They walk away." }));
    expect(events(h)).toContain("hide");
    expect(events(h)).not.toContain("show HERO");
  });

  test("is what the place holds when a later line shows it again without naming a picture", async () => {
    const story = await leaveHeldLine(SOURCE({ first: "[[show portrait OLD]] SAM: One.", next: HIDES, after: "SAM: After. [[show portrait]]" }));
    await nextLine(story);
    expect(once(events(story.h)).slice(0, 2)).toEqual(["show HERO", "show"]);
  });

  test("comes with the place where the same line shows it again", async () => {
    const story = await leaveHeldLine(SOURCE({ next: "[[hide portrait using fade]] They walk away. [[show portrait]]" }));
    expect(once(events(story.h)).slice(0, 3)).toEqual(["hide", "show HERO", "show"]);
  });

  test("is not drawn again once another picture took its place", async () => {
    const story = await leaveHeldLine(SOURCE({ next: HIDES, after: "[[show portrait BOB]] SAM: After.\n  [[show portrait]] SAM: Last." }));
    await nextLine(story);
    expect(once(events(story.h))).toEqual(["show BOB"]);
    await nextLine(story);
    expect(once(events(story.h))).toEqual(["show"]);
  });

  test.each([
    ["held", leaveHeldLine],
    ["typing", leaveTypingLine],
  ])("is not drawn in a layout that the next line closes, when the line was left %s", async (_, leave) => {
    const source = SOURCE({
      first: "[[open album]] SAM: One.",
      held: "[[show photo HERO]]",
      next: "[[close album using fade]]\n      They walk away.",
    }).replace("layout page {", "layout album {\n  photo { image }\n}\n\nlayout page {");
    const { h } = await leave(source, "photo");
    expect(h.game.module.ui.findIds("photo")).toEqual([]);
    expect(pictureWrites(h, "photo")).not.toContain("show HERO");
  });

  test.each([
    ["held", leaveHeldLine],
    ["typing", leaveTypingLine],
  ])("is not drawn in a place that the next line clears, when the line was left %s", async (_, leave) => {
    const { h } = await leave(SOURCE({ next: "They walk away." }).replace("portrait { image }", "portrait #clear { image }"));
    expect(pictureWrites(h)).not.toContain("show HERO");
  });

  test.each([
    ["the earlier picture", "[[show portrait OLD]] SAM: One.", "show OLD"],
    ["nothing, where none was there", "SAM: One.", "none"],
  ])("is taken back, once the words are typing, for %s before the next line fades its place out", async (_, first, back) => {
    const { h } = await leaveTypingLine(SOURCE({ first, next: HIDES }));
    expect(once(pictureWrites(h))).toEqual([back, "hide"]);
  });

  test("comes back with its place after it was taken back", async () => {
    const story = await leaveTypingLine(SOURCE({ first: "[[show portrait OLD]] SAM: One.", next: HIDES, after: "SAM: After. [[show portrait]]" }));
    await nextLine(story);
    expect(once(events(story.h)).slice(0, 2)).toEqual(["show HERO", "show"]);
  });

  test("is not what a later left line goes back to, once it was kept out of a fade", async () => {
    const next = `choose
        [[hide portrait using fade]] SAM: Gone.
        + [Yes]
          choose
            SAM: Never shown. [[show portrait BOB]]
            + [Yes]
              [[hide portrait using fade]]
              They stay away.
          end
      end`;
    const seen: string[] = [];
    const story = await leaveLine(SOURCE({ first: "[[show portrait OLD]] SAM: One.", next }), async () => {}, async (left) => {
      await playUntil(left, "hide");
      seen.push(...events(left.h));
      await chooseYes(left);
      await typeUntil(left, "show BOB");
      seen.push(...events(left.h));
      await chooseYes(left);
    });
    seen.push(...events(story.h));
    expect(once(pictureWrites(story.h))).toEqual(["none", "hide"]);
    expect(once(seen)).toEqual(["hide", "show BOB", "hide"]);
  });

  test("is taken back with the picture of a second line left the same way", async () => {
    const next = `choose
        SAM: Never shown. [[show portrait BOB]]
        + [Yes]
          [[hide portrait using fade]]
          They walk away.
      end`;
    const story = await leaveLine(
      SOURCE({ first: "[[show portrait OLD]] SAM: One.", next }),
      async (left) => {
        left.h.releaseWords();
        await step(left, 10);
        expect(events(left.h)).toContain("show HERO");
      },
      async (left) => {
        await typeUntil(left, "show BOB");
        await chooseYes(left);
      },
    );
    expect(once(pictureWrites(story.h))).toEqual(["show OLD", "hide"]);
  });

  test("stays in the fade once it has shown", async () => {
    const story = await leaveLine(SOURCE({ first: "[[show portrait OLD]] SAM: One.", next: HIDES }), finish);
    expect(once(events(story.h))).toEqual(["hide"]);
  });

  test("stays in the fade once a click has shown the whole line", async () => {
    const after = "SAM: After. [[show portrait HERO]]\n  [[hide portrait using fade]]\n  They walk away.";
    const story = await leaveHeldLine(SOURCE({ first: "[[show portrait OLD]] SAM: One.", held: "", next: "SAM: Go on.", after }));
    const { h } = story;
    h.reset();
    h.game.clickedToContinue();
    await flushMicrotasks(20);
    await step(story, 0);
    h.releaseWords();
    await step(story, 50);
    expect(events(h)).toContain("show HERO");
    await h.game.onReceive(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
    await step(story, 16);
    expect(coordinator(h)?._finishedExecution).toBe(true);
    await nextLine(story);
    expect(once(events(h))).toEqual(["hide"]);
  });

  test("still shows until a next line that hides its place later on", async () => {
    const { h } = await leaveHeldLine(SOURCE({ next: "They walk away for a long while, and do not look back. [[hide portrait using fade]]" }));
    expect(once(events(h))).toEqual(["show HERO", "hide"]);
  });

  test("still shows beside a next line that leaves its place alone", async () => {
    const { h } = await leaveHeldLine(SOURCE({ next: "They walk away." }));
    expect(once(events(h))).toEqual(["show HERO"]);
  });
});
