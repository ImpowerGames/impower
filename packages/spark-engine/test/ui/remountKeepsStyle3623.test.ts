import { describe, expect, test } from "vitest";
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
