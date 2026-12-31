import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const PRESENCE = "data-presence";

const story = (line: string) => `override config.ui {
  layouts_initial = { }
}

define image.SPRITE {
  src = "https://example.com/hero.png"
}

override style.stage {
  (>> portrait) {
    opacity = 1
    (@initial) { opacity = 0 }
  }
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  content #kind=action #clear {
    text
  }
}

scene start
  They slip out.
  ${line}
  Nobody sees.
end
`;

const live = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const sent = (h: UIHarness, method: string) => wire(h.messages).filter((m: any) => m?.method === method);

const marks = (h: UIHarness, id: string) =>
  sent(h, "ui/update")
    .filter((m: any) => m.params.element === id && PRESENCE in (m.params.attributes ?? {}))
    .map((m: any) => m.params.attributes[PRESENCE]);

const effects = (h: UIHarness, id: string) =>
  sent(h, "ui/presence")
    .flatMap((m: any) => m.params.effects)
    .filter((effect: any) => effect.element === id);

const arrivals = (h: UIHarness) =>
  sent(h, "ui/write-image")
    .filter((m: any) => m.params.target === "portrait")
    .flatMap((m: any) => m.params.instructions)
    .flatMap((instruction: any) => instruction.arrivals ?? []);

const words = (h: UIHarness) =>
  sent(h, "ui/write-text").filter(
    (m: any) => m.params.target === "action" && m.params.instructions.length > 0 && !m.params.held,
  );

async function tick(coordinator: Coordinator<Game>, times = 10) {
  for (let i = 0; i < times; i += 1) {
    await flushMicrotasks(20);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(30);
}

async function shown(line: string) {
  const h = createHarness(story(line), 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    beforeConnect: live,
  });
  await h.ready;
  h.jumpToFlow("start");
  await tick(new Coordinator(h.game, h.nextBeat()!));
  h.reset();
  const [portrait] = h.game.module.ui.findIds("portrait");
  const coordinator = new Coordinator(h.game, h.nextBeat()!);
  await tick(coordinator);
  return { h, coordinator, portrait: portrait! };
}

describe("a picture shown later in its line arrives when its show starts (I-3854)", () => {
  test.each([
    "[[show portrait SPRITE after 0.4s]] Quietly.",
    "Quietly now. [[show portrait SPRITE]]",
  ])("`%s` keeps the portrait waiting, names its arrival on the show, and starts the words", async (line) => {
    const { h, portrait } = await shown(line);
    expect(marks(h, portrait)).toEqual(["waiting"]);
    const [arrival, ...others] = arrivals(h);
    expect(others).toEqual([]);
    expect(arrival).toMatchObject({ element: portrait, id: expect.any(Number) });
    expect(effects(h, portrait)).toEqual([{ element: portrait, presence: "show", arrival: arrival.id }]);
    expect(words(h)).toHaveLength(1);
  });

  test("a show at the start of its line arrives with the line, and so do the words", async () => {
    const { h, portrait } = await shown("[[show portrait SPRITE]] Quietly.");
    expect(marks(h, portrait)).toEqual(["initial"]);
    expect(effects(h, portrait)).toEqual([{ element: portrait, presence: "show" }]);
    expect(arrivals(h)).toEqual([]);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    expect(words(h)).toHaveLength(1);
    h.releasePresence();
    await flushMicrotasks(40);
    expect(words(h)).toHaveLength(1);
  });

  test("a click that settles the line takes the mark off before the show starts", async () => {
    const { h, coordinator, portrait } = await shown("[[show portrait SPRITE after 0.4s]] Quietly.");
    (coordinator as any).showWhole();
    await flushMicrotasks(40);
    expect(marks(h, portrait)).toEqual(["waiting", null]);
  });

  test("a line that hides a showing portrait and shows it again later leaves it showing until its hide", async () => {
    const { h, portrait } = await shown("[[show portrait SPRITE]] Quietly.");
    h.releasePresence();
    await flushMicrotasks(40);
    h.reset();
    const ui = h.game.module.ui;
    ui.setMotion(true);
    void ui.image.write(
      "portrait",
      [
        { control: "hide", startsWithLine: true },
        { control: "show", assets: ["SPRITE"], after: 0.4, startsWithLine: true },
      ] as any,
      false,
    );
    await flushMicrotasks(40);
    expect(marks(h, portrait)).toEqual([]);
    expect(arrivals(h)).toEqual([{ element: portrait, id: expect.any(Number) }]);
  });
});
