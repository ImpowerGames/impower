import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { sentIn } from "./harness/stylePicturePage";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const ART = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="rim default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
</svg>`;

const ASSETS = ["ui_box", "ui_box_lit"].map((name) => ({
  uri: `inmemory:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  data: ART,
})) as any[];

const story = (box = "box") => `store look = "none"

override config.ui {
  layouts_initial = { "textbox" }
}

replace layout textbox {
  frame {
    ${box} { image }
    slot { action }
  }
}

replace layout action {
  content #clear { text }
}

define style.box {
  image = "ui_box"
}

scene start
  The doors shut.
  & look = "block"
  The doors open.
end
`;

async function play(h: UIHarness): Promise<void> {
  const coordinator = new Coordinator(h.game, h.nextBeat()!);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
  }
  await flushMicrotasks(30);
}

async function start(source = story()) {
  const h = createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    assets: ASSETS,
    beforeConnect: (game: any) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  expect(h.errors).toEqual([]);
  await h.ready;
  h.jumpToFlow("start");
  await play(h);
  return { h, ui: h.game.module.ui, box: h.game.module.ui.findIds("box")[0]! };
}

async function hideBox(ui: any): Promise<void> {
  ui.hide("box");
  await flushMicrotasks(20);
}

async function readBack(h: UIHarness, element: string, image: string): Promise<void> {
  h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as any);
  await flushMicrotasks(40);
}

const displays = (h: UIHarness, element: string): unknown[] =>
  sentIn(h.messages).flatMap((m: any) =>
    m?.method === "ui/update" && m.params.element === element && m.params.style
      ? ["display", "displayed"].filter((key) => key in m.params.style).map((key) => m.params.style[key])
      : [],
  );

const pictures = (h: UIHarness, element: string): unknown[] =>
  sentIn(h.messages).flatMap((m: any) =>
    m?.method === "ui/write-image" && (m.params.elements?.includes(element) ?? m.params.target === "box")
      ? m.params.instructions.map((each: any) => each.content?.imageNames)
      : [],
  );

const HIDES: Record<string, (ui: any) => unknown> = {
  "ui.hide": (ui) => ui.hide("box"),
  "display: none": (ui) => ui.style.update("box", { display: "none" }),
  "displayed: false": (ui) => ui.style.update("box", { displayed: "false" }),
};

describe("a style picture read back for an element the script hid (#3816)", () => {
  for (const [route, hide] of Object.entries(HIDES)) {
    test(`is drawn without showing the element after ${route}`, async () => {
      const { h, ui, box } = await start();
      await hide(ui);
      await flushMicrotasks(20);
      h.reset();

      await readBack(h, box, "ui_box");

      expect(pictures(h, box)).toEqual(["ui_box"]);
      expect(displays(h, box)).toEqual([]);
    });
  }

  for (const prop of ["display", "displayed"]) {
    test(`is drawn without showing an element its layout hides with #${prop}, until the story shows it`, async () => {
      const source = story(`box #${prop}={look}`);
      const { h, box } = await start(prop === "display" ? source : source.replace('"none"', "false").replace('"block"', "true"));
      h.reset();

      await readBack(h, box, "ui_box");
      expect(pictures(h, box)).toEqual(["ui_box"]);
      expect(displays(h, box)).toEqual([]);

      await play(h);
      expect(displays(h, box)).toEqual([prop === "display" ? "block" : "true"]);
    });
  }

  test("stays hidden through a later change of its picture, and through a style with no picture", async () => {
    const { h, ui, box } = await start();
    await readBack(h, box, "ui_box");
    await hideBox(ui);
    h.reset();

    await readBack(h, box, "ui_box_lit");
    await readBack(h, box, "");
    await readBack(h, box, "ui_box");

    expect(displays(h, box)).not.toContain(null);
    expect(pictures(h, box).at(-1)).toBe("ui_box");
  });

  test("is on the element once the script shows it, and later pictures leave it showing", async () => {
    const { h, ui, box } = await start();
    await hideBox(ui);
    await readBack(h, box, "ui_box");
    h.reset();

    ui.show("box");
    await flushMicrotasks(20);
    expect(displays(h, box)).toEqual(["flex"]);
    expect(pictures(h, box)).toEqual([]);

    await readBack(h, box, "ui_box_lit");
    expect(pictures(h, box)).toEqual(["ui_box_lit"]);
    expect(displays(h, box)).not.toContain("none");
  });

  test("shows the element again after a style update lifts the hide", async () => {
    const { h, ui, box } = await start();
    await ui.style.update("box", { display: "none" });
    await ui.style.update("box", { display: null });
    h.reset();

    await readBack(h, box, "ui_box");

    expect(pictures(h, box)).toEqual(["ui_box"]);
    expect(displays(h, box)).toEqual([null]);
  });

  test("shows an element that only lost its picture, not one the script hid", async () => {
    const { h, box } = await start();
    await readBack(h, box, "ui_box");
    await readBack(h, box, "");
    expect(displays(h, box).at(-1)).toBe("none");
    h.reset();

    await readBack(h, box, "ui_box");

    expect(displays(h, box)).toEqual([null]);
  });

  test("a picture the script writes still shows the element it hid", async () => {
    const { h, ui, box } = await start();
    await hideBox(ui);
    h.reset();

    await ui.image.write("box", [{ control: "show", assets: ["ui_box_lit"] }] as any, true);
    await flushMicrotasks(20);

    expect(displays(h, box)).toEqual([null]);
  });
});
