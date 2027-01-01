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
    const h = await start(`replace layout main {\n  ${name} {\n    text "Hi"\n  }\n}\n\nscene start\n  Hello.\nend\n`, true);
    const element = created(h, name);
    expect(element).toBeDefined();
    expect(element.type ?? "div").toBe("div");
    expect(JSON.stringify(wire(h.messages))).toContain('"Hi"');
  });

  test("mounts the component defined under that name", async () => {
    const h = await start(
      `component ${name} {\n  inside {\n    text "Hi"\n  }\n}\n\nreplace layout main {\n  ${name}\n}\n\nscene start\n  Hello.\nend\n`,
      true,
    );
    expect(created(h, `inside ${name}`)).toBeDefined();
  });
});

describe.each(NAMES)("a layout named %s (I-2834)", (name) => {
  const OPEN = `scene start\n  [[open ${name}]] The wind blows.\nend\n`;

  test("opens when it is defined, and @showing marks it", async () => {
    const h = await start(
      `override config.ui {\n  layouts_initial = { }\n}\n\nlayout ${name} {\n  frame {\n    text "HUD"\n  }\n}\n\ndefine style.span {\n  (@showing(${name})) {\n    opacity = 1\n  }\n}\n\n${OPEN}`,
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
    ui.applyLayoutInstructions([{ control: "open", name }], true);
    await flushMicrotasks(10);
    expect((ui.state.layout ?? []).map((open: any) => open.path.at(-1))).not.toContain(name);
  });
});

describe.each(NAMES)("the saved state of an element named %s (I-2834)", (name) => {
  const SOURCE = `replace layout main {\n  ${name} {\n    text\n    image\n  }\n}\n\nscene start\n  Hello.\nend\n`;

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

replace layout stage {
  cast {
    template.actor {
      portrait { image }
      ${name} { image }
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

describe.each(NAMES)("a style's picture on an element named %s (I-4138)", (name) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  const assets = ["resting", "raised", "scripted", "forest"].map((picture) => ({
    uri: `inmemory:///${picture}.svg`,
    type: "image",
    name: picture,
    ext: "svg",
    data: svg,
  })) as any[];

  const story = (condition: string, scene: string) => `define character.HERO {
  name = "HERO"
}

replace layout stage {
  backdrop { image }
  ${name} #clear { image }
}

override style.stage {
  (>> backdrop) {
    image = "forest"
  }
}

override style.stage {
  (>> ${name}) { image = "resting" }
  (${condition}) {
    (>> ${name}) { image = "raised" }
  }
}

scene start
${scene}
end
`;

  const open = async (source: string) => {
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, assets });
    await h.ready;
    await flushMicrotasks(25);
    h.jumpToFlow("start");
    return h;
  };

  const next = async (h: UIHarness) => {
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(25);
  };

  const idOf = (h: UIHarness, target: string): string =>
    wire(h.messages).findLast((m: any) => m?.method === "ui/create" && m.params.name === target).params.element;

  const report = async (h: UIHarness, element: string, image: string) => {
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as any);
    await flushMicrotasks(25);
  };

  const drawnOn = (h: UIHarness, element: string): string | undefined =>
    wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-image" && (m.params.elements ?? [element]).includes(element) && m.params.target === name)
      .map((m: any) => m.params.instructions.findLast((each: any) => each.content?.imageNames)?.content.imageNames ?? "")
      .at(-1);

  const saved = (h: UIHarness): any => JSON.parse(h.game.save()).modules.ui;

  test.each(["@showing(backdrop)", "@variant(happy)", "@speaker(HERO)"])(
    "is drawn under %s while only another element holds a script picture",
    async (condition) => {
      const h = await open(story(condition, "  [[show backdrop scripted]] The wind blows."));
      await next(h);
      const element = idOf(h, name);
      await report(h, element, "raised");
      expect(drawnOn(h, element)).toBe("raised");
    },
  );

  test("adds no record for an element no script picture was written to when the page connects again", async () => {
    const h = await open(story("@speaker(HERO)", "  [[show backdrop scripted]] The wind blows."));
    await next(h);
    expect(Object.keys(saved(h).styleImage)).toEqual([idOf(h, "backdrop")]);
    await h.reconnect();
    await flushMicrotasks(30);
    expect(Object.keys(saved(h).styleImage)).toEqual([idOf(h, "backdrop")]);
  });

  test("waits behind a script picture, which the saved state keeps under that name", async () => {
    const h = await open(story("@speaker(HERO)", `  [[show ${name} scripted]] The wind blows.`));
    const element = idOf(h, name);
    await report(h, element, "resting");
    await next(h);
    await report(h, element, "resting");
    expect(drawnOn(h, element)).toBe("scripted");
    expect(Object.entries(saved(h).styleImageNames)).toEqual([[name, { holds: { "*": [] } }]]);
  });

  test("is drawn when the page connects again after its script picture was cleared", async () => {
    const h = await open(
      story("@speaker(HERO)", `  [[show backdrop scripted]] [[show ${name} scripted]] The wind blows.`),
    );
    await report(h, idOf(h, name), "resting");
    await next(h);
    expect(drawnOn(h, idOf(h, name))).toBe("scripted");
    h.reset();
    await h.reconnect();
    await flushMicrotasks(30);
    const element = idOf(h, name);
    await report(h, element, "resting");
    expect(drawnOn(h, element)).toBe("resting");
  });
});
