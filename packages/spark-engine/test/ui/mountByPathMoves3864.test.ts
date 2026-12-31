import { describe, expect, test, vi } from "vitest";
import type { LayoutInstruction } from "../../src/game/core/types/Instruction";
import { besideStage } from "./harness/besideStage";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

type Harness = ReturnType<typeof createHarness>;

const ui = (h: Harness): any => h.game.module.ui;

const INTERFACE = `override config.ui {
  layouts_initial = { }
}

override style.chat {
  (>> headed) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

replace layout stage {
  backdrop { image }
}

layout phone {
  handset { slot { chat | map } }
}

layout desk {
  drawer { slot { chat } }
}

replace layout chat {
  content.headed #kind=heading { text "Chat" }
  body { slot { room } }
}

layout map {
  text "Map"
}

layout room {
  text "Room"
}

layout menu {
  panel { slot { pause | settings } }
}

layout pause {
  text "Paused"
}

layout settings {
  tabs { slot { sound | keys } }
}

layout sound {
  text "Sound"
}

layout keys {
  text "Keys"
}
`;

const open = (name: string, ...to: string[]): LayoutInstruction => ({
  control: "open",
  name,
  ...(to.length > 0 ? { to } : {}),
});

const close = (name: string): LayoutInstruction => ({ control: "close", name });

const start = async (source = INTERFACE) => {
  const h = createHarness(`${source}
scene start
  Hi.
end
`, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

const apply = async (h: Harness, instant: boolean, ...instructions: LayoutInstruction[]) => {
  await ui(h).applyLayoutInstructions(instructions, instant);
  await flushMicrotasks(10);
};

const keys = (h: Harness): string[] => besideStage(ui(h)._mountedLayouts.keys()).filter((key) => key !== "main").sort();

const elementOf = (h: Harness, key: string): any => ui(h)._mountedLayouts.get(key)?.element;

const motions = (h: Harness): [string, string][] =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects.map(({ element, presence }: any) => [element, presence]));

const destroyed = (h: Harness): string[] =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/destroy")
    .flatMap((m: any) => m.params.elements ?? [m.params.element]);

const release = async (h: Harness) => {
  h.releasePresence();
  await flushMicrotasks(30);
};

describe("a layout that leaves a slot with a motion of its own (I-3864)", () => {
  test("is not found by its place while it leaves, and what opens there is another showing", async () => {
    const h = await start();
    await apply(h, true, open("phone"));
    const leaving = elementOf(h, "phone/chat");
    ui(h).setMotion(true);
    h.reset();
    await apply(h, false, open("phone", "map"));
    expect(keys(h)).toEqual(["phone", "phone/map"]);
    expect(motions(h)).toContainEqual([leaving.id, "hide"]);
    expect(destroyed(h)).toEqual([]);
    await apply(h, false, open("phone", "chat"));
    const arriving = elementOf(h, "phone/chat");
    expect(arriving).toBeDefined();
    expect(arriving).not.toBe(leaving);
    expect(destroyed(h)).toContain(leaving.id);
    expect(ui(h)._mountedLayouts.around(leaving)).toBeUndefined();
    expect(ui(h).findElements("heading")).toEqual([arriving.children[0]]);
    await release(h);
    expect(destroyed(h)).toContain(leaving.id);
    expect(elementOf(h, "phone").children[0].children).toEqual([arriving]);
    expect(elementOf(h, "phone/chat")).toBe(arriving);
    expect(keys(h)).toEqual(["phone", "phone/chat", "phone/chat/room"]);
  });

  test("takes everything in it along when the layout around it closes", async () => {
    const h = await start();
    await apply(h, true, open("phone"));
    const phone = elementOf(h, "phone");
    ui(h).setMotion(true);
    h.reset();
    await apply(h, false, close("phone"));
    expect(keys(h)).toEqual([]);
    expect(motions(h)).toEqual([[phone.id, "hide"]]);
    await release(h);
    expect(destroyed(h)).toEqual([phone.id]);
  });
});

describe("what a turned slot holds (I-3864)", () => {
  test("the fonts of a showing are let go when that showing closes, and not before", async () => {
    const h = await start();
    const assets = h.game.module.assets!;
    const prepared = vi.spyOn(assets, "prepareLayout");
    const released = vi.spyOn(assets, "releaseLayout");
    await apply(h, true, open("phone"), open("desk"));
    expect(prepared.mock.calls.map(([name, showing]) => [name, showing])).toEqual([
      ["phone", "phone"],
      ["chat", "phone/chat"],
      ["room", "phone/chat/room"],
      ["desk", "desk"],
      ["chat", "desk/chat"],
      ["room", "desk/chat/room"],
    ]);
    await apply(h, true, open("phone", "map"));
    expect(released.mock.calls).toEqual([["phone/chat"], ["phone/chat/room"]]);
    expect(keys(h)).toEqual(["desk", "desk/chat", "desk/chat/room", "phone", "phone/map"]);
  });

  test("a layout that a slot lists opens and closes by its path, and a close by its own name leaves it", async () => {
    const h = await start();
    await apply(h, true, open("phone"));
    await apply(h, true, close("chat"));
    expect(keys(h)).toEqual(["phone", "phone/chat", "phone/chat/room"]);
  });
});

const PICTURES = ["mia@happy", "sam@calm"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const SEATS = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

layout left {
  frame { slot { seat } }
}

layout right {
  frame { slot { empty | seat } }
}

layout empty {
  text "Empty"
}

layout seat {
  cast {
    template.actor {
      portrait { image }
    }
  }
}

scene start
  [[open left]] [[mia@happy]] MIA: One.
  [[open right to seat]] [[sam@calm]] SAM: Two.
  [[open right to empty]] MIA: Three.
  [[open right to seat]] MIA: Four.
end
`;

describe("a cast that shows in two places (I-3864)", () => {
  const casts = (h: Harness) =>
    Object.fromEntries(
      Object.entries<any>(ui(h).state.casts ?? {}).map(([key, { entries }]) => [key, entries.map(({ speaker }: any) => speaker)]),
    );

  test("keeps the characters of each place apart, and a place that closes starts empty", async () => {
    const h = createHarness(SEATS, 0, {
      reactive: true,
      autoOpenAll: false,
      assets: PICTURES as never,
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(20);
    await typed(h);
    expect(casts(h)).toEqual({ "left/seat/0": ["mia"] });
    await clickToContinue(h);
    await typed(h);
    expect(casts(h)).toEqual({ "left/seat/0": ["mia", "sam"], "right/seat/0": ["sam"] });
    const seat = elementOf(h, "left/seat");
    await clickToContinue(h);
    await typed(h);
    expect(casts(h)).toEqual({ "left/seat/0": ["mia", "sam"] });
    await clickToContinue(h);
    await typed(h);
    expect(casts(h)).toEqual({ "left/seat/0": ["mia", "sam"], "right/seat/0": [] });
    expect(elementOf(h, "left/seat")).toBe(seat);
  });
});

const TURNS = `${INTERFACE.replace("slot { chat | map }", "slot { map | log }")}
layout log {
  stream {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  [[open phone to log]] MIA: One.
  MIA: Two.
  [[open phone to map]] MIA: Three.
  MIA: Four.
end
`;

describe("rolling back over a turned slot (I-3864)", () => {
  test("shows what the slot held, with its lines, and rolling forward turns it again", async () => {
    const h = createHarness(TURNS, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await typed(h);
    const lines = () => (ui(h).state.streams?.["phone/log/0"]?.entries ?? []).map((entry: any) => entry.text.dialogue.map(({ text }: any) => text).join(""));
    await clickToContinue(h);
    await typed(h);
    expect(lines()).toEqual(["One.", "Two."]);
    const phone = elementOf(h, "phone");
    await clickToContinue(h);
    await typed(h);
    expect(keys(h).filter((key) => key.startsWith("phone"))).toEqual(["phone", "phone/map"]);
    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(30);
    expect(keys(h).filter((key) => key.startsWith("phone"))).toEqual(["phone", "phone/log"]);
    expect(lines()).toEqual(["One.", "Two."]);
    expect(elementOf(h, "phone")).toBe(phone);
    expect(await h.game.rollForward("beat")).toMatchObject({ moved: true });
    await flushMicrotasks(30);
    expect(keys(h).filter((key) => key.startsWith("phone"))).toEqual(["phone", "phone/map"]);
    expect(lines()).toEqual([]);
    expect(elementOf(h, "phone")).toBe(phone);
  });
});
