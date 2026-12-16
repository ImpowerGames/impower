import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define ui as config with
  layouts_initial = { }
end

define SPRITE as image with
  src = "https://example.com/hero.png"
end

define OTHER as image with
  src = "https://example.com/other.png"
end

style dialogue {
  opacity = 1
  @initial { opacity = 0 }
  @hide { opacity = 0 }
}

style action {
  opacity = 1
  @initial { opacity = 0 }
  @hide { opacity = 0 }
}

layout main {
  portrait {
    image
  }
  dialogue #clear {
    text
  }
  action #clear {
    text
  }
}

scene start
  [[show portrait SPRITE]]
end
`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const beats = (h: UIHarness) => h.messages.filter((m: any) => m?.method === "ui/beat");

const imageWrites = (messages: any[], target: string) =>
  wire(messages).filter((m: any) => m?.method === "ui/write-image" && m.params?.target === target);

const typed = (text: string, pause = 0.05) => [...text].map((letter, i) => ({ text: letter, after: i * pause }));

async function tick(coordinator: Coordinator<Game>, times = 10) {
  for (let i = 0; i < times; i += 1) {
    await flushMicrotasks(10);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(20);
}

async function scene() {
  const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, holdPresence: true, beforeConnect: playing });
  await h.ready;
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  const ui = h.game.module.ui;
  h.jumpToFlow("start");
  ui.setMotion(true);
  await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
  h.releasePresence();
  await flushMicrotasks(30);
  const action = new Coordinator(h.game, { end: 0, text: { action: typed("The doors shut.") } } as any);
  await tick(action);
  clock.now = 300;
  h.releasePresence();
  await flushMicrotasks(40);
  await tick(action, 1);
  h.reset();
  return { h, clock };
}

const newPicture = { portrait: [{ control: "show", assets: ["OTHER"] }] };

const POSES = ["mia@happy", "mia@sad"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const SAME_BOX = `define mia as character with
  name = "MIA"
end

layout main {
  stage {
    cast {
      template.actor {
        portrait #clear { image }
      }
    }
  }
}

screen textbox {
  frame {
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
}

style frame {
  transition-property = layout
  transition-duration = 0.2s
}

scene start
  [[mia@happy]]
  MIA: What?
  [[mia@sad]]
  MIA: Go?
end
`;

const heldTextWrites = (messages: any[], target: string) =>
  wire(messages).filter((m: any) => m?.method === "ui/write-text" && m.params?.target === target && m.params.held);

describe("a line whose pictures wait for its motion tells the player about them in its first beat (#3546)", () => {
  test("the beat that changes the box carries the line's held picture writes, and the beat that shows them later sends the same writes", async () => {
    const { h, clock } = await scene();
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Come on.") }, image: newPicture } as any);
    await tick(coordinator);

    const [first, ...rest] = beats(h);
    expect(rest).toEqual([]);
    expect(imageWrites([first], "portrait")).toEqual([]);
    const waits = (first.params.waitsForPictures ?? []) as any[];
    expect(waits.map((m: any) => [m.method, m.params.target])).toEqual([["ui/write-image", "portrait"]]);
    expect(typeof first.params.line).toBe("number");
    expect(waits[0].params.instructions.find((i: any) => i.control === "show")?.content).toBeDefined();

    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);
    clock.now = 900;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(coordinator, 1);

    const later = beats(h).slice(1);
    const [shown] = imageWrites(later, "portrait");
    expect(shown?.id).toBe(waits[0].id);
    expect(shown?.params.instructions).toEqual(waits[0].params.instructions.map((i: any) => expect.objectContaining({ control: i.control })));
    expect(later.every((beat: any) => beat.params.waitsForPictures === undefined)).toBe(true);
    expect(later.map((beat: any) => beat.params.line)).toEqual(later.map(() => first.params.line));
  });

  test("a line that causes no motion sends its pictures in its one beat and names none to wait for", async () => {
    const { h, clock } = await scene();
    const first = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Hi.") } } as any);
    await tick(first);
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(first, 1);
    const earlier = beats(h).map((beat: any) => beat.params.line);
    h.reset();

    clock.now = 900;
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Again.") }, image: newPicture } as any);
    await tick(coordinator);
    const sent = beats(h);
    expect(imageWrites(sent, "portrait")).toHaveLength(1);
    expect(sent.every((beat: any) => beat.params.waitsForPictures === undefined)).toBe(true);
    expect(sent.every((beat: any) => typeof beat.params.line === "number" && !earlier.includes(beat.params.line))).toBe(true);
  });

  test("the first beat after a restore carries a line number no earlier beat carried", async () => {
    const { h, clock } = await scene();
    const first = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Hi.") } } as any);
    await tick(first);
    clock.now = 600;
    h.releasePresence();
    await flushMicrotasks(40);
    await tick(first, 1);
    const earlier = beats(h).map((beat: any) => beat.params.line);
    expect(earlier.every((line: unknown) => typeof line === "number")).toBe(true);
    h.reset();
    await h.game.module.ui.onRestore();
    await flushMicrotasks(40);
    clock.now = 900;
    const coordinator = new Coordinator(h.game, { end: 0, text: { dialogue: typed("Again.") } } as any);
    await tick(coordinator);
    const after = beats(h).map((beat: any) => beat.params.line);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((line: unknown) => typeof line === "number" && !earlier.includes(line))).toBe(true);
  });

  test("a line that keeps its box, whose frame animates layout, and replaces a shown portrait holds back its new words and names the new pose in its first beat", async () => {
    const h = createHarness(SAME_BOX, 0, { reactive: true, autoOpenAll: false, holdPresence: true, beforeConnect: playing, assets: POSES as never });
    await h.ready;
    expect(h.errors).toEqual([]);
    const clock = { now: 0 };
    h.game.context.system.now = () => clock.now;
    h.game.module.ui.setMotion(true);
    h.jumpToFlow("start");
    const play = async (expected: string) => {
      const beat = h.nextBeat()!;
      expect(beat.text?.["dialogue"]?.map((e: any) => e.text).join("")).toBe(expected);
      const coordinator = new Coordinator(h.game, beat as any);
      await tick(coordinator);
      return coordinator;
    };
    const first = await play("What?");
    for (let i = 0; i < 3; i += 1) {
      clock.now += 300;
      h.releasePresence();
      await flushMicrotasks(40);
      await tick(first, 1);
    }
    h.reset();

    await play("Go?");
    const [opening] = beats(h);
    expect(heldTextWrites([opening], "dialogue")).toHaveLength(1);
    expect(imageWrites([opening], "portrait").filter((m: any) => m.params.instructions.some((i: any) => i.control === "show"))).toEqual([]);
    const waits = (opening.params.waitsForPictures ?? []) as any[];
    expect(typeof opening.params.line).toBe("number");
    expect(waits.map((m: any) => [m.method, m.params.target, m.params.instructions.find((i: any) => i.control === "show")?.content?.imageNames])).toEqual([
      ["ui/write-image", "portrait", "mia@sad"],
    ]);
  });
});
