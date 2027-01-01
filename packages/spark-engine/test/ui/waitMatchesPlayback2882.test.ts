import { describe, expect, it } from "vitest";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { seconds, wire } from "./harness/wireMessages";
import { partsOf } from "../harness/markedParts";
import { withTravels } from "./harness/pictureTravels";

const DECLARATIONS = `override animation {
  declare show = { timing = { delay = 0.5 } }
  declare hide = { timing = { delay = 1.25 } }
}
define animation.slow_in {
  keyframes { { opacity = "0" }, { opacity = "1" } }
  timing { duration = "4s" }
}
define animation.late_out {
  keyframes { { opacity = "1" }, { opacity = "0" } }
  timing { duration = "1s", delay = "5s" }
}
define transition.mixed {
  on_show = animation.slow_in
  on_hide = animation.late_out
}
define transition.only_in {
  on_show = animation.slow_in
}
define transition.only_out {
  on_hide = animation.late_out
}
replace layout stage {
  backdrop { image }
}
replace layout main {
  talkbox { content #kind=dialogue #clear { text } }
}
layout menu {
  slot { inventory | other }
}
layout inventory { bag { text "Bag" } }
layout other { text "Other" }
scene start
  Hi.
end
`;

const PRESENCE_STYLE = `define style.inventory {
  (>> bag) {
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "280ms" }
    (@hide) { opacity = 0 }
  }
}
`;

const ART: File = { uri: "inmemory:///bg.png", type: "image", name: "bg", ext: "png", src: "/file:/proj/bg.png?v=1" };

const held = (beat: any): number =>
  (Object.values(beat.text ?? {}).flat()[0] as { after?: number } | undefined)?.after ?? 0;

const span = (played: any[]): number =>
  Math.max(0, ...played.map((a) => seconds(a.timing.delay) + seconds(a.timing.duration)));

type Line = "open menu" | "close menu" | "open menu to inventory";

async function layoutLine(line: Line, effect: string, styled = false) {
  const h = createHarness(`${styled ? PRESENCE_STYLE : ""}${DECLARATIONS}`, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  h.jumpToFlow("start");
  expect(h.errors).toEqual([]);
  const ui = h.game.module.ui;
  if (line === "close menu") await ui.applyLayoutInstructions([{ control: "open", name: "menu" }], true);
  if (line === "open menu to inventory") await ui.applyLayoutInstructions([{ control: "open", name: "menu", to: ["other"] }], true);
  ui.setMotion(true);
  const beat = h.game.module.interpreter.parse(
    partsOf(`[[${line} ${effect} wait]] Hello`),
    "main",
    {} as any,
  );
  h.reset();
  await ui.applyLayoutInstructions(beat.layout!, false);
  await flushMicrotasks(50);
  const played = wire(h.messages)
    .filter((m) => m.method === "ui/animate")
    .flatMap((m) => m.params?.effects ?? [])
    .flatMap((e: any) => e.animations ?? []);
  return { beat, played };
}

const FADING_LAYER = `define typewriter.backdrop {
  fade_duration = 5
}
`;

async function picture(directive: string, prefix = "") {
  const h = createHarness(`${prefix}${DECLARATIONS}`, 0, { assets: [ART] });
  await h.ready;
  h.jumpToFlow("start");
  expect(h.errors).toEqual([]);
  const ui = h.game.module.ui;
  await ui.image.write("backdrop", [{ control: "show", assets: ["bg"] }], true);
  const beat = h.game.module.interpreter.parse(partsOf(`[[${directive} wait]] Hello`), "main", {} as any);
  h.reset();
  await ui.image.write("backdrop", beat.image!["backdrop"]!, false);
  await flushMicrotasks(50);
  const played = wire(h.messages)
    .filter((m) => m.method === "ui/write-image")
    .flatMap((m) => withTravels(m.params ?? {}).instructions)
    .flatMap((e: any) => [
      ...(e.travel ? [{ $name: "travel", timing: e.travel.timing }] : []),
      ...(e.targetAnimations ?? []),
      ...(e.content?.enterAnimations ?? []),
      ...(e.content?.previousHideAnimations ?? []),
      ...(e.content?.exitAnimations ?? []),
    ]);
  return { beat, played };
}

describe("`wait` holds exactly as long as what a layout line plays (I-2882)", () => {
  it.each<[Line, string]>([
    ["close menu", "using mixed over 2s"],
    ["open menu to inventory", "using mixed over 2s"],
    ["open menu to inventory", "using only_in"],
    ["open menu", "with late_out"],
    ["close menu", "with late_out after 0s over 2s"],
    ["open menu", "with nonexistent"],
    ["open menu", "with nonexistent over 2s"],
    ["open menu", ""],
    ["close menu", ""],
  ])("`[[%s %s wait]]`", async (line, effect) => {
    const { beat, played } = await layoutLine(line, effect);
    expect(held(beat)).toBe(span(played));
  });

  it.each([
    ["open menu", "using mixed over 2s", 5.5],
    ["open menu", "using only_out", 6],
    ["close menu", "using only_in", 4],
  ] as const)("`[[%s %s wait]]` holds for both halves of the transition (I-2885)", async (line, effect, whole) => {
    const { beat } = await layoutLine(line, effect);
    expect(held(beat)).toBe(whole);
  });

  it.each(["open menu", "close menu"] as const)(
    "`[[%s wait]]` with presence styles plays no default animation and holds for none",
    async (line) => {
      const { beat, played } = await layoutLine(line, "", true);
      expect(played.map((a) => a.$name)).not.toContain("show");
      expect(played.map((a) => a.$name)).not.toContain("hide");
      expect(held(beat)).toBe(0);
      expect(held(beat)).toBe(span(played));
    },
  );

  it("`[[open menu to inventory wait]]` arrives by inventory's presence styles, and the layout it leaves, which has none, by the built-in hide", async () => {
    const { beat, played } = await layoutLine("open menu to inventory", "", true);
    expect(played.map((a) => a.$name)).not.toContain("show");
    expect(played.map((a) => a.$name)).toContain("hide");
    expect(held(beat)).toBe(1.25);
    expect(held(beat)).toBe(span(played));
  });

  it.each(["using mixed over 2s", "using only_in", "with late_out"])(
    "`[[open menu to inventory %s wait]]` with presence styles holds for what it plays",
    async (effect) => {
      const { beat, played } = await layoutLine("open menu to inventory", effect, true);
      expect(played.length).toBeGreaterThan(0);
      expect(held(beat)).toBe(span(played));
    },
  );
});

describe("`wait` holds exactly as long as what a picture line plays (I-2882)", () => {
  it.each([
    "hide backdrop using mixed over 2s",
    "show backdrop bg using only_out",
    "show backdrop bg using mixed over 2s",
    "show backdrop bg with nonexistent over 2s",
    "show backdrop bg",
    "hide backdrop",
    "animate backdrop bg using mixed over 2s",
    "animate backdrop bg using only_in",
    "animate backdrop bg using only_out",
    "animate backdrop bg using mixed over 2s with shake",
    "animate backdrop bg after 1s using mixed",
    "animate backdrop to left over 2s with slow_in",
  ])("`[[%s wait]]`", async (directive) => {
    const { beat, played } = await picture(directive);
    expect(held(beat)).toBe(span(played));
  });

  it.each([
    ["hide backdrop using only_in", 4],
    ["show backdrop using mixed", 6],
  ] as const)("`[[%s wait]]` holds for both halves of the transition (I-3061)", async (directive, whole) => {
    const { beat } = await picture(directive);
    expect(held(beat)).toBe(whole);
  });

  it("`[[animate backdrop to left over 2s with slow_in wait]]` travels for two seconds beside the animation", async () => {
    const { played } = await picture("animate backdrop to left over 2s with slow_in");
    expect(played.filter((a) => a.$name === "travel").map((a) => seconds(a.timing.duration))).toEqual([2]);
  });

  it.each([
    "hide backdrop",
    "show backdrop bg",
    "animate backdrop to left",
    "animate backdrop bg",
    "hide backdrop using mixed",
    "hide backdrop over 1s",
  ])("`[[%s wait]]` on a layer whose typewriter fades holds for what it plays", async (directive) => {
    const { beat, played } = await picture(directive, FADING_LAYER);
    expect(held(beat)).toBe(span(played));
  });

  it("a transition missing its `on_hide` hides with the declared `hide`, and `wait` holds for the whole transition (I-3061)", async () => {
    const { beat, played } = await picture("hide backdrop using only_in");
    expect(played).toEqual(
      expect.arrayContaining([expect.objectContaining({ $name: "hide", timing: expect.objectContaining({ delay: "1.25s" }) })]),
    );
    expect(played.map((a) => a.$name)).not.toContain("slow_in");
    expect(held(beat)).toBe(4);
  });
});
