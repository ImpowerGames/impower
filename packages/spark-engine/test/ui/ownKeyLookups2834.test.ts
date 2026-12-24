import { afterEach, describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { layoutAnimation, pictureLineAnimations } from "../../src/game/modules/ui/utils/lineAnimations";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const NAMES = ["constructor", "toString", "valueOf", "__proto__"];

const objectMembers = Object.getOwnPropertyNames(Object).sort();
const prototypeMembers = Object.getOwnPropertyNames(Object.prototype).sort();

afterEach(() => {
  expect(Object.getOwnPropertyNames(Object).sort()).toEqual(objectMembers);
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(prototypeMembers);
});

const table = <T>(name: string, value: T): Record<string, T> => Object.fromEntries([[name, value]]);

const animation = (name: string) => ({
  $type: "animation",
  $name: name,
  keyframes: [{ opacity: "0" }, { opacity: "1" }],
  timing: { duration: "3s" },
});

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const live = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function start(source: string, autoOpenAll = false) {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll, beforeConnect: live });
  await h.ready;
  await flushMicrotasks(10);
  return h;
}

async function displayLive(h: UIHarness, beat: any) {
  const coordinator = new Coordinator(h.game, beat);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
  }
  await flushMicrotasks(30);
}

const created = (h: UIHarness, name: string): any =>
  wire(h.messages).find((m: any) => m?.method === "ui/create" && m.params?.name === name)?.params;

describe.each(NAMES)("an effect named %s (I-2834)", (name) => {
  test("plays the animation defined under that name when no transition has it", () => {
    const context: any = { transition: {}, ease: {}, animation: { ...table(name, animation(name)), show: animation("show") } };
    expect(layoutAnimation(context, "enter", { using: name }, false)).toMatchObject({ $name: "show" });
    expect(layoutAnimation(context, "enter", { with: name }, false)?.$name).toBe(name);
    const { enterAnimations } = pictureLineAnimations(
      context,
      { control: "show", assets: ["rain"], using: name } as any,
      false,
    );
    expect(enterAnimations.map((each) => each.$name)).toContain(name);
  });

  test("is no animation when nothing is defined under it", () => {
    const context: any = { transition: {}, animation: {}, ease: {} };
    expect(layoutAnimation(context, "enter", { with: name }, false)).toBeUndefined();
    const { enterAnimations } = pictureLineAnimations(
      context,
      { control: "show", assets: ["rain"], using: name } as any,
      false,
    );
    expect(enterAnimations).toEqual([]);
  });

  test("plays the arms of the transition defined under that name", () => {
    const context: any = {
      ease: {},
      transition: table(name, { on_show: "sweep" }),
      animation: { sweep: animation("sweep"), show: animation("show") },
    };
    expect(layoutAnimation(context, "enter", { using: name }, false)?.$name).toBe("sweep");
  });

  test("reads an ease of that name only when one is defined", () => {
    const context: any = { animation: { show: animation("show") }, ease: {} };
    const eased = (ease: any) => layoutAnimation({ ...context, ease }, "enter", { ease: name }, false)?.timing.easing;
    expect(eased({})).toBe(eased(undefined));
    expect(eased(table(name, { method: "steps", parameters: [4] }))).toBe("steps(4)");
  });
});

describe.each(NAMES)("a layout element written %s (I-2834)", (name) => {
  test("mounts as a plain div that shows its text", async () => {
    const h = await start(`layout main {\n  ${name} {\n    text "Hi"\n  }\n}\n\nscene start\n  Hello.\nend\n`, true);
    const element = created(h, name);
    expect(element).toBeDefined();
    expect(element.type ?? "div").toBe("div");
    expect(JSON.stringify(wire(h.messages))).toContain('"Hi"');
  });

  test("mounts the component defined under that name", async () => {
    const h = await start(
      `component ${name} {\n  inside {\n    text "Hi"\n  }\n}\n\nlayout main {\n  ${name}\n}\n\nscene start\n  Hello.\nend\n`,
      true,
    );
    expect(created(h, "inside")).toBeDefined();
  });
});

describe.each(NAMES)("a layout named %s (I-2834)", (name) => {
  const OPEN = `scene start\n  [[open ${name}]] The wind blows.\nend\n`;

  test("opens when it is defined, and @showing marks it", async () => {
    const h = await start(
      `define config.ui {\n  layouts_initial = { "textbox" }\n}\n\nlayout ${name} {\n  frame {\n    text "HUD"\n  }\n}\n\ndefine style.frame {\n  (@showing(${name})) {\n    opacity = 1\n  }\n}\n\n${OPEN}`,
    );
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());
    const ui: any = h.game.module.ui;
    expect(ui._mountedLayouts.has(name)).toBe(true);
    const marks = wire(h.messages).filter((m: any) => m?.method === "ui/showing");
    expect(marks.flatMap((m: any) => Object.entries(m.params.changes))).toContainEqual([name, 1]);
  });

  test("opens nothing when it is not defined", async () => {
    const h = await start(OPEN);
    const ui: any = h.game.module.ui;
    await ui.openLayout(name);
    await flushMicrotasks(10);
    expect(ui._mountedLayouts.has(name)).toBe(false);
    expect(ui.isScreen(name)).toBe(false);
    ui.applyLayoutInstructions([{ control: "open", name }], true);
    await flushMicrotasks(10);
    expect((ui.state.layout ?? []).map((open: any) => open.path.at(-1))).not.toContain(name);
  });
});

describe.each(NAMES)("the saved state of an element named %s (I-2834)", (name) => {
  const SOURCE = `layout main {\n  ${name} {\n    text\n    image\n  }\n}\n\nscene start\n  Hello.\nend\n`;

  test("keeps the style, attributes, words and picture written to it", async () => {
    const h = await start(SOURCE, true);
    const ui: any = h.game.module.ui;
    expect(ui.state.style?.[name] === undefined || !Object.hasOwn(ui.state.style, name)).toBe(true);
    await ui.style.update(name, { opacity: "0.5" });
    await ui.attributes.update(name, { title: "Hi" });
    ui.text.change("text write", name, [{ control: "show", text: "Hi" }], true);
    await ui.image.write(name, [{ control: "show", assets: ["rain"] }], true);
    await flushMicrotasks(10);
    const saved = JSON.parse(JSON.stringify(ui.state));
    const held = (bucket: string) => Object.getOwnPropertyDescriptor(saved[bucket] ?? {}, name)?.value;
    expect(held("style")).toEqual({ opacity: "0.5" });
    expect(held("attributes")).toEqual({ title: "Hi" });
    expect(held("text")).toMatchObject([{ text: "Hi" }]);
    expect(held("writtenTexts")).toBe(true);
    expect(held("image")).toMatchObject([{ assets: ["rain"] }]);
    expect(ui.image.shown(name)?.assets).toEqual(["rain"]);
  });

  test("holds no picture before one is shown", async () => {
    const h = await start(SOURCE, true);
    const ui: any = h.game.module.ui;
    expect(ui.image.shown(name)).toBeUndefined();
  });
});

describe.each(NAMES)("a cast template's element named %s (I-2834)", (name) => {
  test("holds no picture while the character's entry has one only in another element", async () => {
    const picture = {
      uri: "file:///mia@happy.png",
      type: "image",
      name: "mia@happy",
      ext: "png",
      src: "https://example.com/mia@happy.png",
    };
    const h = createHarness(
      `define character.mia {
  name = "MIA"
}

layout main {
  stage {
    cast {
      template.actor {
        portrait { image }
        ${name} { image }
      }
    }
  }
}

scene start
  [[show portrait mia@happy]]
  MIA: One.
end
`,
      0,
      { reactive: true, autoOpenAll: true, beforeConnect: live, assets: [picture] as any },
    );
    await h.ready;
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());
    const { casts } = h.game.module.ui as any;
    const shownIn = (target: string) => casts.standing(target, "mia@happy").map(({ owner, shown }: any) => [owner, shown?.assets]);
    expect(shownIn("portrait")).toContainEqual(["mia", ["mia@happy"]]);
    expect(shownIn(name)).toContainEqual(["mia", undefined]);
  });
});
