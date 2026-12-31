import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flushMicrotasks,
  type UIHarness,
} from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";

const SOURCE = `override config.ui {
  layouts_initial = { main }
}

store flag = true

replace layout main {
  content #kind=title {
    text
  }
  if flag then
    ribbon {
      image
    }
    note {
      text
    }
  end
}
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") &&
    Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const written = (h: UIHarness, id: string) => {
  const style: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const m of wire(h.messages)) {
    if ((m?.method === "ui/create" || m?.method === "ui/update") && m.params?.element === id) {
      Object.assign(style, m.params.style ?? {});
      Object.assign(attributes, m.params.attributes ?? {});
    }
  }
  return { style, attributes };
};

const updates = (h: UIHarness, id: string) =>
  wire(h.messages).filter((m: any) => m?.method === "ui/update" && m.params?.element === id);

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function setFlag(h: UIHarness, value: boolean) {
  setGlobal(h.game.vm, "flag", value);
  h.game.module.ui.refreshLayouts();
  await flushMicrotasks(20);
}

describe("an element rebuilt by an if change in Play (#3623)", () => {
  test("gets back the style and attributes the script wrote to it, as a reconnect does", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: playing,
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.style.update("ribbon", { color: "red" });
    await ui.attributes.update("ribbon", { "data-x": "1" });
    const savedStyle = structuredClone(ui._state.style);
    const savedAttributes = structuredClone(ui._state.attributes);
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const [rebuilt] = ui.findIds("ribbon");
    const afterRebuild = written(h, rebuilt);
    expect(afterRebuild.style).toMatchObject({ color: "red" });
    expect(afterRebuild.attributes).toMatchObject({ "data-x": "1" });
    expect(ui._state.style).toEqual(savedStyle);
    expect(ui._state.attributes).toEqual(savedAttributes);
    h.reset();
    await h.reconnect();
    const [reconnected] = ui.findIds("ribbon");
    const afterReconnect = written(h, reconnected);
    expect(afterRebuild.style["color"]).toBe(afterReconnect.style["color"]);
    expect(afterRebuild.attributes["data-x"]).toBe(afterReconnect.attributes["data-x"]);
  });

  test("leaves the elements the rebuild did not replace alone", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: playing,
    });
    await h.ready;
    const ui: any = h.game.module.ui;
    await ui.style.update("title", { color: "blue" });
    await ui.attributes.update("title", { "data-y": "2" });
    await ui.style.update("ribbon", { color: "red" });
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const [title] = ui.findIds("title");
    expect(updates(h, title)).toEqual([]);
  });
});

const ENTRY_IF_SOURCE = `override config.ui {
  layouts_initial = { main }
}

define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

store flag = true

replace layout main {
  thread {
    stream {
      template.bubble #kind=dialogue {
        text
        if flag then
          continue_indicator { text }
          ribbon { text }
        end
      }
    }
  }
}

scene start
  RAFFLES: first line
  BUNNY: second line
end
`;

const STREAM_IF_SOURCE = `override config.ui {
  layouts_initial = { main }
}

define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

store flag = true

replace layout main {
  thread {
    if flag then
      stream {
        template.bubble #kind=dialogue {
          text
          ribbon { text }
        }
      }
    end
  }
}

scene start
  RAFFLES: first line
  BUNNY: second line
end
`;

async function playNextDialogue(h: UIHarness) {
  let beat = h.nextBeat();
  while (beat && !beat.text?.["dialogue"]) {
    beat = h.nextBeat();
  }
  const coordinator = new Coordinator(h.game, beat!);
  for (let i = 0; i < 10; i += 1) {
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
    await flushMicrotasks(10);
  }
  await flushMicrotasks(20);
}

const styleOf = (h: UIHarness, target: string) =>
  (h.game.module.ui as any).findElements(target).map((el: any) => written(h, el.id).style);

type EntryStyles = [Record<string, string> | null, Record<string, string> | null];

async function rebuildStream(source: string, ribbons: EntryStyles) {
  const h = createHarness(source, 0, { reactive: true, beforeConnect: playing });
  await h.ready;
  const ui: any = h.game.module.ui;
  h.jumpToFlow("start");
  for (const ribbon of ribbons) {
    await playNextDialogue(h);
    if (ribbon) {
      await ui.style.updateWaiting("ribbon", ribbon);
    }
  }
  expect(ui.streams.entries("main")).toHaveLength(2);
  const played = styleOf(h, "ribbon");
  const fresh = createHarness(source, 0, {
    reactive: true,
    beforeConnect: playing,
    loadCheckpoint: h.game.save(),
  });
  await fresh.ready;
  const loaded = styleOf(fresh, "ribbon");
  await setFlag(h, false);
  h.reset();
  await setFlag(h, true);
  return { played, loaded, rebuilt: styleOf(h, "ribbon") };
}

describe("an element rebuilt by an if change inside stream entries in Play (#3623)", () => {
  test.each([
    ["both entries styled", [{ color: "green", opacity: "0.5" }, { color: "red" }]],
    ["only the newer entry styled", [null, { color: "red" }]],
    ["only the older entry styled", [{ color: "green" }, null]],
  ] as [string, EntryStyles][])(
    "gets back only its own entry's saved style, as Play showed it (%s)",
    async (_, ribbons) => {
      const { played, rebuilt } = await rebuildStream(ENTRY_IF_SOURCE, ribbons);
      const expected = ribbons.map((ribbon) => ribbon ?? {});
      expect(played).toEqual(expected);
      expect(rebuilt).toEqual(expected);
    },
  );

  test("a whole stream inside the if block comes back as Play showed it and a load draws it", async () => {
    const ribbons: EntryStyles = [{ color: "green", opacity: "0.5" }, { color: "red" }];
    const { played, loaded, rebuilt } = await rebuildStream(STREAM_IF_SOURCE, ribbons);
    expect(played).toEqual(ribbons);
    expect(loaded).toEqual(ribbons);
    expect(rebuilt).toEqual(ribbons);
  });

  test("gets back the attributes written to every entry", async () => {
    const h = createHarness(ENTRY_IF_SOURCE, 0, { reactive: true, beforeConnect: playing });
    await h.ready;
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    await playNextDialogue(h);
    await playNextDialogue(h);
    await ui.attributes.update("ribbon", { "data-x": "1" });
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const ribbons = ui.findElements("ribbon");
    expect(ribbons).toHaveLength(2);
    expect(ribbons.map((el: any) => written(h, el.id).attributes["data-x"])).toEqual(["1", "1"]);
  });

  test.each([
    ["an if inside the entry, both entries marked", ENTRY_IF_SOURCE, ["settled", "hidden"], [null, "initial"]],
    ["an if inside the entry, only the newer entry marked", ENTRY_IF_SOURCE, [null, "hidden"], [null, "initial"]],
    ["an if inside the entry, only the older entry marked", ENTRY_IF_SOURCE, ["hidden", null], ["initial", null]],
    ["the whole stream inside the if, both entries marked", STREAM_IF_SOURCE, ["settled", "hidden"], [null, "initial"]],
    ["the whole stream inside the if, only the newer entry marked", STREAM_IF_SOURCE, [null, "hidden"], [null, "initial"]],
    ["the whole stream inside the if, only the older entry marked", STREAM_IF_SOURCE, ["hidden", null], ["initial", null]],
  ] as [string, string, ("settled" | "hidden" | null)[], (string | null)[]][])(
    "gets back each entry's own waiting presence, as Play showed it (%s)",
    async (_, source, marks, expected) => {
      const h = createHarness(source, 0, { reactive: true, beforeConnect: playing });
      await h.ready;
      const ui: any = h.game.module.ui;
      h.jumpToFlow("start");
      for (const mark of marks) {
        await playNextDialogue(h);
        if (mark) {
          ui.setWaitingIndicator("ribbon", mark);
        }
      }
      await flushMicrotasks(20);
      const presence = (harness: UIHarness) =>
        ui.findElements("ribbon").map((el: any) => written(harness, el.id).attributes["data-presence"] ?? null);
      expect(presence(h)).toEqual(expected);
      await setFlag(h, false);
      h.reset();
      await setFlag(h, true);
      expect(presence(h)).toEqual(expected);
    },
  );

  test("keeps a style written to every entry where the entry already saved a style for that element", async () => {
    const h = createHarness(ENTRY_IF_SOURCE, 0, { reactive: true, beforeConnect: playing });
    await h.ready;
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    await playNextDialogue(h);
    await ui.style.updateWaiting("continue_indicator", { display: "inline-block" });
    await ui.style.update("continue_indicator", { display: "none" });
    await playNextDialogue(h);
    await ui.style.updateWaiting("continue_indicator", { display: "inline-block" });
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    expect(styleOf(h, "continue_indicator").map((style: any) => style["display"])).toEqual([
      "none",
      "inline-block",
    ]);
  });

  test("loses a style written to every entry where no entry saved a style for that element, until I-3689 saves it per entry", async () => {
    const h = createHarness(ENTRY_IF_SOURCE, 0, { reactive: true, beforeConnect: playing });
    await h.ready;
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    await playNextDialogue(h);
    await playNextDialogue(h);
    await ui.style.update("ribbon", { color: "purple" });
    expect(styleOf(h, "ribbon")).toEqual([{ color: "purple" }, { color: "purple" }]);
    const saved = Object.values(ui._state.streams ?? {}).flatMap((stream: any) => Object.values(stream.styles ?? {}));
    expect(saved.filter((styles: any) => styles["ribbon"])).toEqual([]);
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    expect(styleOf(h, "ribbon")).toEqual([{}, {}]);
  });
});
