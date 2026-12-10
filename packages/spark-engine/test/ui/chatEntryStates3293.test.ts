import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { presenceStyled } from "../../src/game/core/utils/presenceStyleBlocks";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const STORY = `define RAFFLES as character with
  name = "Raffles"
end

define BUNNY as character with
  name = "Bunny"
end

scene start
  [[open chat]]
  RAFFLES: slight problem
  RAFFLES: the doors are locked and the lights are out
  The lights flicker.
  RAFFLES: any ideas
  BUNNY [send]: Anything you can do about it? >
  RAFFLES: maybe
end
`;

type Harness = ReturnType<typeof createHarness>;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? beat?.text?.["action"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const entryIds = (h: Harness): string[] =>
  wire(h.messages)
    .filter(
      (m: any) =>
        m?.method === "ui/create" && /^template (dialogue chat_message|action chat_note)$/.test(m.params?.name ?? ""),
    )
    .map((m: any) => m.params.element);

const markOf = (h: Harness, id: string, attribute: string): unknown =>
  wire(h.messages)
    .filter(
      (m: any) =>
        (m?.method === "ui/create" || m?.method === "ui/update") &&
        m.params?.element === id &&
        m.params.attributes &&
        attribute in m.params.attributes,
    )
    .at(-1)?.params.attributes[attribute] ?? null;

const typingEntries = (h: Harness) => entryIds(h).filter((id) => markOf(h, id, "data-typing") === "");

async function until(h: Harness, done: () => boolean, what: string, limit = 20000, step = 10) {
  for (let elapsed = 0; elapsed < limit && !done(); elapsed += step) {
    await tick(h, step);
  }
  expect(done(), what).toBe(true);
}

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  return h;
}

describe("an arrival or leave look under `@showing(NAME)` counts only while NAME can show (I-3293)", () => {
  const gated = { bubble: { "@showing(chat)": { "@initial": { opacity: "0" }, "@hide": { opacity: "0" } } } };
  const open = { bubble: { "@initial": { opacity: "0" } } };

  test("a look gated on a name counts only when the gate holds", () => {
    for (const motion of ["show", "hide"] as const) {
      expect(presenceStyled(gated, motion, () => false), motion).toBe(false);
      expect(presenceStyled(gated, motion, (name) => name === "chat"), motion).toBe(true);
    }
  });

  test("an ungated look counts whatever the gates say", () => {
    expect(presenceStyled(open, "show", () => false)).toBe(true);
    expect(presenceStyled(open, "hide", () => false)).toBe(false);
  });

  test("a game that never opens the chat plays a layout's built-in entrance, as it does with no arrival looks at all", async () => {
    const h = createHarness(
      `layout card {
  dialogue { text }
}

scene start
  [[open card]]
  Hello.
end
`,
      0,
      { autoOpenAll: false },
    );
    await h.ready;
    const ui = h.game.module.ui as any;
    expect(ui.styled("show")).toBe(false);
    expect(ui.styled("hide")).toBe(false);
  });
});

describe("the entry states the built-in chat uses (I-3293)", () => {
  test("an entry is @typing from its line's start until the line has typed", async () => {
    const h = await play(STORY);
    await until(h, () => typingEntries(h).length > 0, "the first message types");
    expect(typingEntries(h)).toEqual([entryIds(h)[0]]);
    await until(h, () => typingEntries(h).length === 0, "the first message finishes typing");
    expect(shown(h)).toBe("slight problem");
    expect(coordinator(h)?._finishedExecution).toBe(true);
    await until(
      h,
      () => shown(h) === "the doors are locked and the lights are out" && typingEntries(h).length > 0,
      "the second message types",
    );
    expect(typingEntries(h)).toEqual([entryIds(h)[1]]);
    await until(h, () => typingEntries(h).length === 0, "the second message finishes typing");
    expect(coordinator(h)?._finishedExecution).toBe(true);
  });

  test("a click during a line's typing ends its @typing", async () => {
    const h = await play(STORY);
    await until(
      h,
      () => shown(h) === "the doors are locked and the lights are out" && typingEntries(h).length > 0,
      "the second message types",
    );
    expect(coordinator(h)?._finishedExecution).toBeFalsy();
    await press(h);
    expect(typingEntries(h)).toEqual([]);
  });

  test("an entry is @speaker_repeated only when the entry just before it has the same speaker", async () => {
    const h = await play(STORY);
    await until(h, () => entryIds(h).length === 5, "five entries");
    expect(entryIds(h).map((id) => markOf(h, id, "data-speaker-repeated") === "")).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });
});
