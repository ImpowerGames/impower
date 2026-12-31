import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { coordinator } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const source = (second: string) => `override config.ui {
  layouts_initial = { }
}

define image.OLD {
  src = "https://example.com/old.png"
}

define image.NEW {
  src = "https://example.com/new.png"
}

layout page {
  margin {
    slot { main }
  }
}

replace layout stage {
  portrait { image }
  backdrop { image }
}
replace layout main {
  box {
    speakername #clear { text }
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }
  choice.0 #clear { text }
  choice.1 #clear { text }
}

scene start
  [[show portrait OLD]] SAM: One.
  choose
    SAM: First question.
    + [Yes]
      choose
        ${second} SAM: Second question.
        + [Stay]
          They stay.
        + [Go]
          They go.
      end
    + [No]
      Nothing.
  end
end
`;

const HIDE = "[[hide portrait using fade]]";

const HIDE_AND_LOAD = `[[show backdrop NEW]] ${HIDE}`;

interface Story {
  h: UIHarness;
  clock: { now: number };
}

const step = async ({ h, clock }: Story, ms = 16) => {
  clock.now += ms;
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(20);
};

const release = ({ h }: Story) => {
  h.releaseAssets();
  h.releasePresence();
  h.releaseWords();
};

const finish = async (story: Story) => {
  for (let i = 0; i < 100 && !coordinator(story.h)?._finishedExecution; i += 1) {
    release(story);
    await step(story, 100);
  }
  expect(coordinator(story.h)?._finishedExecution).toBe(true);
};

const press = async (story: Story, key: string) => {
  await story.h.game.onReceive(EventMessage.type.notification({ type: "keydown", key } as never));
  await step(story);
};

const hides = ({ h }: Story): number =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-image" && m.params.target === "portrait")
    .flatMap((m: any) => m.params.instructions)
    .filter((event: any) => event.control === "hide").length;

const picks = ({ h }: Story): number =>
  wire(h.messages).filter((m: any) => m?.method === "game/chosePathToContinue").length;

const words = ({ h }: Story): string => {
  const { dialogue, action } = coordinator(h)?._instructions.text ?? {};
  return (dialogue ?? action ?? []).map((event: any) => event.text ?? "").join("");
};

const seen = (story: Story) => ({
  line: words(story),
  hides: hides(story),
  picks: picks(story),
});

const atFirstQuestion = async (second: string, typed = true): Promise<Story> => {
  const h = createHarness(source(second), 0, {
    reactive: true,
    autoOpenAll: false,
    holdAssets: true,
    holdPresence: true,
    holdWords: true,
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
  if (typed) {
    await finish(story);
  } else {
    await step(story);
    expect(coordinator(h)._startedExecution).toBe(true);
    expect(coordinator(h)._finishedExecution).toBe(false);
  }
  h.reset();
  return story;
};

describe("a choice key pressed before its line is written (I-4854)", () => {
  test.each([
    ["at once", HIDE, true],
    ["at once, after a line that was left while it typed", HIDE, false],
    ["while the line waits for its picture to load", HIDE_AND_LOAD, true],
  ])("does not pick, so the line still hides the portrait: %s", async (_, second, typed) => {
    const story = await atFirstQuestion(second, typed);
    const { game } = story.h;
    const key = EventMessage.type.notification({ type: "keydown", key: "1" } as never);
    await game.onReceive(key);
    await game.onReceive(key);
    await step(story);
    await finish(story);
    expect(seen(story)).toEqual({ line: "Second question.", hides: 1, picks: 1 });
  });

  test("picks once the line is written", async () => {
    const story = await atFirstQuestion(HIDE_AND_LOAD);
    await press(story, "1");
    await press(story, "2");
    await finish(story);
    await press(story, "2");
    await finish(story);
    expect(seen(story)).toEqual({ line: "They go.", hides: 1, picks: 2 });
  });

  test("an arrow key pressed before the line is written focuses nothing for Enter to pick", async () => {
    const story = await atFirstQuestion(HIDE_AND_LOAD);
    await press(story, "1");
    await press(story, "ArrowDown");
    await press(story, "Enter");
    await finish(story);
    await press(story, "Enter");
    expect(seen(story)).toEqual({ line: "Second question.", hides: 1, picks: 1 });
    await press(story, "ArrowDown");
    await press(story, "Enter");
    await finish(story);
    expect(seen(story)).toEqual({ line: "They stay.", hides: 1, picks: 2 });
  });
});
