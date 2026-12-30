import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks, settle } from "./harness/uiTestHarness";
import { clickToContinue } from "./harness/reactiveDrivers";

const DEFS = `define character.MARA {
  name = "MARA"
}

define image.sky {
  src = "https://example.com/sky.png"
}
`;

type Harness = ReturnType<typeof createHarness>;

interface TreeElement {
  id: string;
  name: string;
  parent: TreeElement | null;
  children: TreeElement[];
}

const ui = (h: Harness): any => h.game.module.ui;

const findAll = (h: Harness, name: string): TreeElement[] => {
  const out: TreeElement[] = [];
  const walk = (el: TreeElement | undefined) => {
    if (!el) {
      return;
    }
    if (el.name.split(" ").includes(name)) {
      out.push(el);
    }
    el.children.forEach(walk);
  };
  walk(ui(h)._root);
  return out;
};

const ids = (h: Harness, name: string): string[] =>
  findAll(h, name).map((el) => el.id);

const mounted = (h: Harness): string[] =>
  [...ui(h)._mountedLayouts.values()].map(({ name }) => name).filter(
    (name: string) => !["stage", "main", "curtain", "loading", "ending"].includes(name),
  );

const shownText = (h: Harness, target: string): string =>
  (ui(h)._state.text?.[target] ?? []).map((e: any) => e.text ?? "").join("");

const beat = (h: Harness): any => (h.game as any)._coordinator?._instructions;

async function play(source: string, opts?: Parameters<typeof createHarness>[2]) {
  const h = createHarness(`${DEFS}\n${source}`, 0, {
    autoOpenAll: false,
    ...opts,
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await settle(h);
  return h;
}

describe("a layout opens for each kind of text as lines arrive (I-2740)", () => {
  test("a dialogue line opens dialogue in the text box, and an action line turns the box to action and keeps its other elements", async () => {
    const h = await play(`scene start
  MARA: Hello.
  A plain action line.
end
`);
    expect(beat(h).kind).toBe("dialogue");
    expect(mounted(h)).toEqual(["textbox", "dialogue"]);
    expect(shownText(h, "dialogue")).toBe("Hello.");
    const frame = {
      textbox: ids(h, "textbox"),
      background: ids(h, "background"),
      indicator: ids(h, "continuemark"),
    };
    expect(frame.textbox).toHaveLength(1);
    expect(frame.background).toHaveLength(1);
    expect(frame.indicator).toHaveLength(1);
    expect(findAll(h, "dialogue").length).toBeGreaterThan(0);

    await clickToContinue(h);
    expect(beat(h).kind).toBe("action");
    expect(mounted(h)).toEqual(["textbox", "action"]);
    expect(shownText(h, "action")).toBe("A plain action line.");
    expect(findAll(h, "speakername")).toEqual([]);
    expect({
      textbox: ids(h, "textbox"),
      background: ids(h, "background"),
      indicator: ids(h, "continuemark"),
    }).toEqual(frame);
  });

  test("a line goes to an open layout the author opened that holds its kind, and nothing opens beside it", async () => {
    const h = await play(`layout talk {
  panel {
    speakername #clear { text }
    content #kind=dialogue #clear { text }
  }
}

scene start
  [[open talk]]
  MARA: Hello.
end
`);
    expect(beat(h).kind).toBe("dialogue");
    expect(mounted(h)).toEqual(["talk"]);
    expect(findAll(h, "textbox")).toEqual([]);
    expect(shownText(h, "dialogue")).toBe("Hello.");
    const dialogue = findAll(h, "content");
    expect(dialogue).toHaveLength(1);
    expect(dialogue[0]!.parent?.name).toBe("panel");
  });

  test("@note: opens layout note, and the next dialogue line closes it", async () => {
    const h = await play(`layout note {
  paper {
    content #clear { text }
  }
}

scene start
  @note: Buy milk
  MARA: Hello.
end
`);
    expect(Object.keys(beat(h).text)).toEqual(["note"]);
    expect(mounted(h)).toEqual(["note"]);
    expect(findAll(h, "textbox")).toEqual([]);
    expect(findAll(h, "note").map(({ parent }) => parent?.name)).toEqual(["layouts", "paper"]);

    await clickToContinue(h);
    expect(beat(h).kind).toBe("dialogue");
    expect(mounted(h)).toEqual(["textbox", "dialogue"]);
    expect(findAll(h, "note")).toEqual([]);
    expect(findAll(h, "paper")).toEqual([]);
  });

  test("a beat with no text closes the box that opened by itself, and the next line opens it again", async () => {
    const h = await play(`scene start
  MARA: Hello.
  [[show backdrop sky]]
  >
  MARA: Again.
end
`);
    expect(mounted(h)).toEqual(["textbox", "dialogue"]);
    const frame = ids(h, "textbox");

    await clickToContinue(h);
    expect(Object.keys(beat(h).image ?? {})).toEqual(["backdrop"]);
    expect(Object.values(beat(h).text ?? {}).flat()).toEqual([]);
    expect(mounted(h)).toEqual([]);
    expect(findAll(h, "textbox")).toEqual([]);

    await clickToContinue(h);
    expect(beat(h).kind).toBe("dialogue");
    expect(mounted(h)).toEqual(["textbox", "dialogue"]);
    expect(findAll(h, "textbox")).toHaveLength(1);
    expect(ids(h, "textbox")).not.toEqual(frame);
    expect(shownText(h, "dialogue")).toBe("Again.");
  });

  test("a beat that only runs a directive and lasts no time keeps the box", async () => {
    const h = await play(`layout hud {
  meter { text "HUD" }
}

scene start
  MARA: Hello.
  [[open hud]]
  MARA: Again.
end
`);
    const frame = ids(h, "textbox");
    await clickToContinue(h);
    expect(shownText(h, "dialogue")).toBe("Again.");
    expect(mounted(h)).toEqual(["textbox", "dialogue", "hud"]);
    expect(ids(h, "textbox")).toEqual(frame);
  });

  test("a menu with no line of its own opens choices, and a project's own choice slots keep it closed", async () => {
    const MENU = `scene start
  choose
    + [Stay.]
      Stayed.
    + [Go.]
      Gone.
  end
end
`;
    const built = await play(MENU);
    expect(beat(built).choices).toHaveLength(2);
    expect(mounted(built)).toEqual(["choices"]);
    expect(findAll(built, "textbox")).toEqual([]);
    expect(built.game.module.ui.findIds("choice")).toHaveLength(6);

    const own = await play(`replace layout main {
  choice.0 #clear { text }
  choice.1 #clear { text }
}

${MENU}`);
    expect(beat(own).choices).toHaveLength(2);
    expect(mounted(own)).toEqual([]);
    expect(findAll(own, "textbox")).toEqual([]);
    expect(own.game.module.ui.findIds("choice")).toHaveLength(2);
  });

  test("a project whose own main holds dialogue keeps its own textbox layout closed at the start, so a line shows once", async () => {
    const h = await play(`replace layout main {
  talkbox {
    content #kind=dialogue #clear { text }
  }
}

replace layout textbox {
  talkbox {
    content #kind=dialogue #clear { text }
  }
}

scene start
  MARA: Only in main.
end
`);
    expect(beat(h).kind).toBe("dialogue");
    expect(mounted(h)).toEqual([]);
    expect(h.game.module.ui.findIds("dialogue")).toHaveLength(1);
    expect(shownText(h, "dialogue")).toBe("Only in main.");
  });

  test("no box opens while textstream is open", async () => {
    const h = await play(`scene start
  [[open textstream]]
  MARA: Hello.
  A plain action line.
end
`);
    expect(beat(h).kind).toBe("dialogue");
    expect(mounted(h)).toEqual(["textstream"]);
    await clickToContinue(h);
    expect(beat(h).kind).toBe("action");
    expect(mounted(h)).toEqual(["textstream"]);
    expect(findAll(h, "textbox")).toEqual([]);
  });
});

const CLOSED = `scene start
  MARA: Before.
  [[close textbox]]
  The box opens again for this.
  [[open textbox]]
  MARA: The story holds it up now.
  [[show backdrop sky]]
  >
  Still the same box.
end
`;

const boxes = (h: Harness) => (ui(h)._state.layout ?? []).map(({ path, auto }: any) => `${path.join("/")}${auto ? " auto" : ""}`);

describe("[[close textbox]] and [[open textbox]] act on the text box (I-2740)", () => {
  test("a close lasts until the next line opens the box again, and an open keeps it up over a beat with no text", async () => {
    const h = await play(CLOSED);
    expect(boxes(h)).toEqual(["textbox/dialogue auto"]);
    const first = ids(h, "textbox");

    await clickToContinue(h);
    expect(beat(h).kind).toBe("action");
    expect(boxes(h)).toEqual(["textbox/action auto"]);
    expect(shownText(h, "action")).toBe("The box opens again for this.");
    const second = ids(h, "textbox");
    expect(second).toHaveLength(1);
    expect(second).not.toEqual(first);

    await clickToContinue(h);
    expect(boxes(h)).toEqual(["textbox/dialogue"]);
    expect(ids(h, "textbox")).toEqual(second);

    await clickToContinue(h);
    expect(Object.values(beat(h).text ?? {}).flat()).toEqual([]);
    expect(boxes(h)).toEqual(["textbox/dialogue"]);
    expect(ids(h, "textbox")).toEqual(second);

    await clickToContinue(h);
    expect(boxes(h)).toEqual(["textbox/action"]);
    expect(ids(h, "textbox")).toEqual(second);
    expect(shownText(h, "action")).toBe("Still the same box.");
  });

  test("a save keeps who opened the box, and the story goes on as it would have", async () => {
    const original = await play(CLOSED);
    await clickToContinue(original);
    const saved = original.game.saveHere()!.data;

    const h = createHarness(`${DEFS}\n${CLOSED}`, 0, {
      autoOpenAll: false,
      beforeConnect: (game) => expect(game.loadToResume(saved)).toBe(true),
    });
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    expect(boxes(h)).toEqual(["textbox/action auto"]);
    await clickToContinue(h);
    expect(boxes(h)).toEqual(["textbox/dialogue"]);
    await clickToContinue(h);
    expect(mounted(h)).toEqual(["textbox", "dialogue"]);
  });

  test("a checkpoint keeps the box the story holds up", async () => {
    const original = await play(CLOSED);
    await clickToContinue(original);
    await clickToContinue(original);
    await clickToContinue(original);
    const held = original.game.save();

    const h = createHarness(`${DEFS}\n${CLOSED}`, 0, {
      autoOpenAll: false,
      loadCheckpoint: held,
    });
    await h.ready;
    await flushMicrotasks(10);
    expect(boxes(h)).toEqual(["textbox/dialogue"]);
    expect(mounted(h)).toEqual(["textbox", "dialogue"]);
    expect(findAll(h, "textbox")).toHaveLength(1);
  });
});
