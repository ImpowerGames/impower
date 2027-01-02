import { describe, expect, test } from "vitest";
import { VisualNovelPresenter } from "../../src/game/core/classes/presenters/VisualNovelPresenter";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const sourceOf = (hide: string) => `override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { text "▼" }
  }
}

replace layout dialogue {
  content #clear { text }
}

override style.textbox {
  (>> continuemark) {
    (@initial) { opacity = 0 }
    (@show) { transition = "opacity 0.2s linear" }
    (@hide) {
      ${hide}
    }
  }
}

scene start
  First line.
  Second line.
end
`;

const FADES = sourceOf(`opacity = 0
      transition = "opacity 8s linear"`);

const STILL = sourceOf(`opacity = 0
      transition = "none"`);

async function playing(source: string): Promise<UIHarness> {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    beforeConnect: (game: any) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.module.ui.setMotion(true);
  return h;
}

interface Line {
  auto?: boolean;
  instant?: boolean;
}

async function start(h: UIHarness, beat: number, { auto, instant = false }: Line = {}) {
  const line = new VisualNovelPresenter(
    h.game,
    {
      end: beat,
      ...(auto ? { auto } : {}),
      text: { dialogue: [{ text: `Line ${beat}.` }] },
      ...(beat === 1 ? { layout: [{ control: "open", name: "dialogue" }] } : {}),
    } as any,
    { beat, instant, stage: true, choose: () => {} },
  );
  line.present(0);
  await flushMicrotasks(30);
  return line;
}

async function waitingLine(h: UIHarness) {
  const line = await start(h, 1);
  line.finish();
  await flushMicrotasks(20);
  h.releasePresence();
  await flushMicrotasks(20);
  h.reset();
}

async function endMotion(h: UIHarness) {
  h.releasePresence();
  await flushMicrotasks(30);
}

function marks(h: UIHarness) {
  const ids = new Set(h.game.module.ui.findIds("continuemark"));
  const sent = wire(h.messages) as any[];
  const played = sent
    .filter((m) => m?.method === "ui/presence")
    .flatMap((m) => m.params.effects)
    .filter((effect: any) => ids.has(effect.element))
    .map((effect: any) => effect.presence);
  const updates = sent.filter((m) => m?.method === "ui/update" && ids.has(m.params?.element));
  const last = (kind: "style" | "attributes", name: string) =>
    updates.map((m) => m.params[kind]).filter((patch) => patch && name in patch).at(-1)?.[name];
  return { played, display: last("style", "display") ?? null, presence: last("attributes", "data-presence") };
}

describe("the continue indicator when the next line goes on by itself (#5152)", () => {
  test("plays @hide with the line, and leaves the layout once that has ended", async () => {
    const h = await playing(FADES);
    await waitingLine(h);
    await start(h, 2, { auto: true });
    expect(marks(h)).toEqual({ played: ["hide"], display: null, presence: undefined });
    await endMotion(h);
    expect(marks(h)).toEqual({ played: ["hide"], display: "none", presence: "initial" });
  });

  test("the line that goes on by itself never shows an indicator of its own", async () => {
    const h = await playing(FADES);
    const line = await start(h, 1, { auto: true });
    line.finish();
    await endMotion(h);
    expect(marks(h)).toEqual({ played: [], display: "none", presence: "initial" });
  });

  test("keeps fading when another line that goes on by itself starts before it is gone", async () => {
    const h = await playing(FADES);
    await waitingLine(h);
    await start(h, 2, { auto: true });
    await start(h, 3, { auto: true });
    expect(marks(h)).toEqual({ played: ["hide"], display: null, presence: undefined });
    await endMotion(h);
    expect(marks(h)).toEqual({ played: ["hide"], display: "none", presence: "initial" });
  });

  test("keeps its room when the line that follows waits, and shows again when that line ends", async () => {
    const h = await playing(FADES);
    await waitingLine(h);
    await start(h, 2, { auto: true });
    const third = await start(h, 3);
    await endMotion(h);
    expect(marks(h)).toEqual({ played: ["hide"], display: null, presence: "initial" });
    third.finish();
    await flushMicrotasks(20);
    expect(marks(h)).toMatchObject({ played: ["hide", "show"], display: null });
  });

  test("goes at once when its style gives @hide no motion", async () => {
    const h = await playing(STILL);
    await waitingLine(h);
    await start(h, 2, { auto: true });
    expect(marks(h)).toEqual({ played: [], display: "none", presence: "initial" });
  });

  test("goes at once when the screen does not move, also part way through @hide", async () => {
    const h = await playing(FADES);
    await waitingLine(h);
    await start(h, 2, { auto: true });
    h.game.module.ui.setMotion(false);
    await start(h, 3, { auto: true, instant: true });
    expect(marks(h)).toEqual({ played: ["hide"], display: "none", presence: "initial" });
    await endMotion(h);
    expect(marks(h)).toEqual({ played: ["hide"], display: "none", presence: "initial" });
  });

  test("is saved as hidden from the moment the line starts", async () => {
    const h = await playing(FADES);
    await waitingLine(h);
    await start(h, 2, { auto: true });
    const { style, attributes } = h.game.module.ui.state as any;
    expect(style.continuemark.display).toBe("none");
    expect(attributes.continuemark["data-presence"]).toBe("initial");
  });
});
