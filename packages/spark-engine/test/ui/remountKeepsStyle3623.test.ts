import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flushMicrotasks,
  type UIHarness,
} from "./harness/uiTestHarness";

const SOURCE = `define config.ui {
  layouts_initial = { main }
}

store flag = true

layout main {
  title {
    text
  }
  if flag then
    badge {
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
  (h.game.story as any).variablesState.$("flag", value);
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
    await ui.style.update("badge", { color: "red" });
    await ui.attributes.update("badge", { "data-x": "1" });
    const savedStyle = structuredClone(ui._state.style);
    const savedAttributes = structuredClone(ui._state.attributes);
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const [rebuilt] = ui.findIds("badge");
    const afterRebuild = written(h, rebuilt);
    expect(afterRebuild.style).toMatchObject({ color: "red" });
    expect(afterRebuild.attributes).toMatchObject({ "data-x": "1" });
    expect(ui._state.style).toEqual(savedStyle);
    expect(ui._state.attributes).toEqual(savedAttributes);
    h.reset();
    await h.reconnect();
    const [reconnected] = ui.findIds("badge");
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
    await ui.style.update("badge", { color: "red" });
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const [title] = ui.findIds("title");
    expect(updates(h, title)).toEqual([]);
  });
});

const ENTRY_IF_SOURCE = `define config.ui {
  layouts_initial = { main }
}

define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

store flag = true

layout main {
  thread {
    stream {
      template.dialogue.bubble {
        text
        if flag then
          continue_indicator { text }
          badge { text }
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

const STREAM_IF_SOURCE = `define config.ui {
  layouts_initial = { main }
}

define character.RAFFLES {
  name = "RAFFLES"
}

define character.BUNNY {
  name = "BUNNY"
}

store flag = true

layout main {
  thread {
    if flag then
      stream {
        template.dialogue.bubble {
          text
          badge { text }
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

const styleOf = (h: UIHarness, ui: any, target: string) =>
  ui.findElements(target).map((el: any) => written(h, el.id).style);

describe("an element rebuilt by an if change inside stream entries in Play (#3623)", () => {
  test("gets back each entry's saved style, as a reconnect does", async () => {
    const h = createHarness(ENTRY_IF_SOURCE, 0, { reactive: true, beforeConnect: playing });
    await h.ready;
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    await playNextDialogue(h);
    await ui.style.updateWaiting("continue_indicator", { display: "inline-block" });
    await ui.style.updateWaiting("badge", { color: "green", opacity: "0.5" });
    await ui.style.update("continue_indicator", { display: "none" });
    await playNextDialogue(h);
    await ui.style.updateWaiting("continue_indicator", { display: "inline-block" });
    await ui.style.updateWaiting("badge", { color: "red" });
    expect(ui.streams.entries("main")).toHaveLength(2);
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const rebuiltIndicators = styleOf(h, ui, "continue_indicator");
    const rebuiltBadges = styleOf(h, ui, "badge");
    expect(rebuiltIndicators).toHaveLength(2);
    expect(rebuiltBadges).toHaveLength(2);
    h.reset();
    await h.reconnect();
    const reconnectedIndicators = styleOf(h, ui, "continue_indicator");
    const reconnectedBadges = styleOf(h, ui, "badge");
    expect(rebuiltIndicators[0]["display"]).toBe("none");
    expect(rebuiltIndicators[0]["display"]).toBe(reconnectedIndicators[0]["display"]);
    expect(rebuiltIndicators[1]["display"]).toBe(reconnectedIndicators[1]["display"]);
    expect(rebuiltBadges).toEqual(reconnectedBadges);
  });

  test("a whole stream inside the if block comes back as a reconnect draws it", async () => {
    const h = createHarness(STREAM_IF_SOURCE, 0, { reactive: true, beforeConnect: playing });
    await h.ready;
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    await playNextDialogue(h);
    await ui.style.updateWaiting("badge", { color: "green", opacity: "0.5" });
    await playNextDialogue(h);
    await ui.style.updateWaiting("badge", { color: "red" });
    expect(ui.streams.entries("main")).toHaveLength(2);
    await setFlag(h, false);
    h.reset();
    await setFlag(h, true);
    const rebuiltBadges = styleOf(h, ui, "badge");
    expect(rebuiltBadges).toHaveLength(2);
    h.reset();
    await h.reconnect();
    expect(rebuiltBadges).toEqual(styleOf(h, ui, "badge"));
  });
});
