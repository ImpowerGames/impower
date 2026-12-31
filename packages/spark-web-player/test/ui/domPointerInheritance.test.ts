// @vitest-environment node
import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Application } from "../../src/app/Application";
import { getEventData } from "../../src/app/utils/getEventData";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const PLAYER_CSS = readFileSync(
  resolve(__dirname, "../../src/spark-web-player.css"),
  "utf8",
);

function ruleBlock(css: string, selector: string): string | undefined {
  const prefix = `spark-web-player #game ${selector} {\n`;
  const start = css.indexOf(prefix);
  if (start < 0) return undefined;
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  return undefined;
}

async function renderHarness(
  source: string,
  opts?: { autoOpenAll?: boolean; flow?: string },
) {
  const h = createDOMHarness(source, 0, {
    reactive: true,
    autoOpenAll: opts?.autoOpenAll ?? true,
  });
  await h.ready;
  if (opts?.flow) {
    h.jumpTo(opts.flow);
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      const coordinator = new Coordinator(h.game, beat);
      for (let i = 0; i < 5; i += 1) {
        coordinator.onUpdate({ deltaMS: 0 } as any);
        await flushMicrotasks(20);
      }
    }
  }
  await flushMicrotasks(20);
  const css = [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
  return { h, css };
}

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

async function mountInChromium(overlayHtml: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await context.newPage();
  await page.setContent(
    `<!doctype html><html><head><style>${PLAYER_CSS}
spark-web-player { display: block; width: 640px; height: 480px; }
spark-web-player #viewport, spark-web-player #game { position: relative; width: 640px; height: 480px; }
</style></head><body style="margin:0"><spark-web-player><div id="viewport"><div id="game"><div id="game-view"><canvas style="pointer-events:auto"></canvas></div><div id="game-ui">${overlayHtml}</div></div></div></spark-web-player></body></html>`,
  );
  return page;
}

describe("builtin pointer-events inheritance", () => {
  test("display primitives, cutscenevideo, option, stroke, screen, and fileinput drop obsolete pointer-events rules", async () => {
    const { h, css } = await renderHarness(`replace layout main {
  text "Plain"
  stroke "Outline"
  image
  mask
  select #disabled=true {
    option "A"
  }
  fileinput #disabled=true
}
`);
    const styles = (h.game.context as any)?.style;
    expect(styles?.option).toBeDefined();
    expect(styles?.option?.pointer_events).toBeUndefined();
    expect(styles?.text?.pointer_events).toBeUndefined();
    expect(styles?.image?.pointer_events).toBeUndefined();
    expect(styles?.mask?.pointer_events).toBeUndefined();
    const cutscene = styles?.layouts?.[":has(> * > &) > cutscene"];
    expect(cutscene?.["> cutscenevideo"]).toBeDefined();
    expect(cutscene?.["> cutscenevideo"]?.pointer_events).toBeUndefined();
    expect(cutscene?.pointer_events).toBe("auto");
    expect(styles?.curtain?.[">> screen"]).toBeDefined();
    expect(styles?.curtain?.[">> screen"]?.pointer_events).toBeUndefined();

    for (const sel of [".text", ".image", ".mask", ".stroke", ".fileinput"]) {
      const block = ruleBlock(css, sel);
      expect(block, sel).toBeDefined();
      expect(block, sel).not.toMatch(/pointer-events:/);
    }
    const optionBlock = ruleBlock(css, ".option");
    if (optionBlock !== undefined) {
      expect(optionBlock).not.toMatch(/pointer-events:/);
    }
  });

  test("labelled-input widget styles declare pointer-events: auto once at the root and rely on inheritance", async () => {
    const { css } = await renderHarness(`replace layout main {
  column {
    checkbox "C"
    input "I"
    radio "R"
    switch "S"
    slider "V"
  }
}
`);
    for (const name of ["checkbox", "input", "radio", "switch", "slider"]) {
      const block = ruleBlock(css, `.${name}`);
      expect(block, name).toBeDefined();
      const autoMatches = block!.match(/pointer-events:\s*auto;/g) ?? [];
      expect(autoMatches, `${name}:\n${block}`).toHaveLength(1);
      expect(block, name).toMatch(
        new RegExp(`spark-web-player #game \\.${name} \\{\\n  pointer-events: auto;`),
      );
      expect(block, name).not.toMatch(/pointer-events:\s*inherit;/);
      expect(block, name).not.toContain("data-widget-control");
      const noneMatches = block!.match(/pointer-events:\s*none;/g) ?? [];
      expect(noneMatches, `${name}:\n${block}`).toHaveLength(1);
    }
  });

  test("in Chromium, unhandled display layers and disabled options compute none and pass clicks to #game-view / canvas while handled, tooltipped, and cutscene elements compute auto", async () => {
    const source = `store n = 0
define style.hud {
  (>> hud_panel) {
    position = "absolute"
    top = "8px"
    right = "8px"
    width = "220px"
  }
}
layout hud {
  column.hud_panel {
    text.plain_text "Plain"
    text.handled_text "Click" @click={ n = n + 1 }
    text.tipped_text "Tip" #tooltip="Info"
    image.plain_image
    image.handled_image @click={ n = n + 1 }
    mask.plain_mask
    mask.tipped_mask #tooltip="Mask"
    stroke.plain_stroke "S"
    stroke.handled_stroke "S" @click={ n = n + 1 }
    screen.handled_screen @click={ n = n + 1 }
    select.disabled_dropdown #disabled=true {
      option "Disabled opt"
    }
    select.enabled_dropdown {
      option "Enabled opt"
    }
  }
}
scene start
  [[open main]] [[open textbox to dialogue]] [[open hud]] ALICE: Hello.
end
`;
    const { h } = await renderHarness(source, { autoOpenAll: false, flow: "start" });
    const page = await mountInChromium(h.overlay.innerHTML);
    try {
      const result = await page.evaluate(() => {
        const pe = (sel: string) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el).pointerEvents : null;
        };
        const hitUpper = document.elementFromPoint(50, 75);
        const hitLower = document.elementFromPoint(50, 380);
        const canvasRect = document.querySelector("#game-view canvas")!.getBoundingClientRect();

        const cutscene = document.createElement("div");
        cutscene.className = "cutscene";
        const video = document.createElement("video");
        video.className = "object cutscenevideo";
        cutscene.appendChild(video);
        document.querySelector("#game-ui")!.appendChild(cutscene);

        return {
          canvasHeight: Math.round(canvasRect.height),
          hitUpper: { tag: hitUpper?.tagName.toLowerCase(), id: hitUpper?.id || null },
          hitLower: { tag: hitLower?.tagName.toLowerCase(), id: hitLower?.id || null },
          noneSelectors: Object.fromEntries(
            [
              ".backdrop > .image",
              ".portrait > .image",
              ".curtain > .screen",
              ".dialogue > .content > .text",
              ".dialogue > .content > .stroke",
              ".plain_text",
              ".plain_image",
              ".plain_mask",
              ".plain_stroke",
              ".disabled_dropdown",
              ".disabled_dropdown option",
            ].map((s) => [s, pe(s)]),
          ),
          autoSelectors: Object.fromEntries(
            [
              ".handled_text",
              ".tipped_text",
              ".handled_image",
              ".tipped_mask",
              ".handled_stroke",
              ".handled_screen",
              ".enabled_dropdown",
              ".enabled_dropdown option",
              ".cutscene",
              ".cutscene > .cutscenevideo",
            ].map((s) => [s, pe(s)]),
          ),
        };
      });

      for (const [sel, value] of Object.entries(result.noneSelectors)) {
        expect(value, sel).toBe("none");
      }
      for (const [sel, value] of Object.entries(result.autoSelectors)) {
        expect(value, sel).toBe("auto");
      }
      expect(result.canvasHeight).toBeLessThan(380);
      expect(result.hitUpper.tag).toBe("canvas");
      expect(result.hitLower).toEqual({ tag: "div", id: "game-view" });
    } finally {
      await page.context().close();
    }
  });

  test("in Chromium, all five labelled-input widgets cascade pointer-events across locks, tooltips, handlers, disabled states, and author .control children", async () => {
    const { h } = await renderHarness(`store v = false
store s = "x"
store n = 50
override style.main {
  (>> locked) {
    interactable = false
  }
}
replace layout main {
  column {
    checkbox.prop_lock_checkbox "PL" #interactable=false #tooltip="Tip" @change={ v = event.checked }
    checkbox.class_lock_checkbox.locked "CL" #tooltip="Tip" @change={ v = event.checked }
    checkbox.open_checkbox "Open" @change={ v = event.checked }
    checkbox.bare_checkbox @change={ v = event.checked }
    checkbox.disabled_labelled_checkbox "Dis" #disabled=true
    checkbox.disabled_bare_checkbox #disabled=true

    input.prop_lock_input "PL" #interactable=false #tooltip="Tip" @change={ s = event.value }
    input.class_lock_input.locked "CL" #tooltip="Tip" @change={ s = event.value }
    input.open_input "Open" @change={ s = event.value }
    input.bare_input @change={ s = event.value }
    input.disabled_bare_input #disabled=true
    fileinput.disabled_file_input #disabled=true

    radio.prop_lock_radio "PL" #interactable=false #tooltip="Tip" @change={ v = event.checked }
    radio.class_lock_radio.locked "CL" #tooltip="Tip" @change={ v = event.checked }
    radio.open_radio "Open" @change={ v = event.checked }
    radio.bare_radio @change={ v = event.checked }
    radio.disabled_bare_radio #disabled=true

    switch.prop_lock_switch "PL" #interactable=false #tooltip="Tip" @change={ v = event.checked }
    switch.class_lock_switch.locked "CL" #tooltip="Tip" @change={ v = event.checked }
    switch.open_switch "Open" @change={ v = event.checked }
    switch.bare_switch @change={ v = event.checked }
    switch.disabled_bare_switch #disabled=true

    slider.prop_lock_slider "PL" #interactable=false #tooltip="Tip" @input={ n = event.value }
    slider.class_lock_slider.locked "CL" #tooltip="Tip" @input={ n = event.value }
    slider.open_slider "Open" @input={ n = event.value }
    slider.bare_slider @input={ n = event.value }
    slider.disabled_bare_slider #disabled=true

    label.checkbox.locked {
      box.control.widget_author_tipped "Tipped" #tooltip="Help"
      box.control.widget_author_plain "Plain"
    }
  }
}
`);
    const page = await mountInChromium(h.overlay.innerHTML);
    try {
      const result = await page.evaluate(() => {
        const pe = (sel: string) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el).pointerEvents : null;
        };
        const widgets: Record<string, string | null> = {};
        for (const kind of ["checkbox", "input", "radio", "switch", "slider"]) {
          for (const prefix of ["prop_lock", "class_lock"]) {
            widgets[`${prefix}_${kind} label`] = pe(`label.${prefix}_${kind}`);
            widgets[`${prefix}_${kind} control`] = pe(`label.${prefix}_${kind} input[data-widget-control]`);
          }
          widgets[`open_${kind} label`] = pe(`label.open_${kind}`);
          widgets[`open_${kind} control`] = pe(`label.open_${kind} input[data-widget-control]`);
          widgets[`bare_${kind}`] = pe(`input.bare_${kind}`);
          widgets[`disabled_bare_${kind}`] = pe(`input.disabled_bare_${kind}`);
        }
        widgets["disabled_labelled_checkbox control"] = pe(
          "label.disabled_labelled_checkbox input[data-widget-control]",
        );
        widgets["disabled_file_input"] = pe("input.disabled_file_input");
        widgets["widget_author_tipped"] = pe(".widget_author_tipped");
        widgets["widget_author_plain"] = pe(".widget_author_plain");
        return widgets;
      });

      for (const kind of ["checkbox", "input", "radio", "switch", "slider"]) {
        expect(result[`prop_lock_${kind} label`], `prop_lock_${kind} label`).toBe("none");
        expect(result[`prop_lock_${kind} control`], `prop_lock_${kind} control`).toBe("none");
        expect(result[`class_lock_${kind} label`], `class_lock_${kind} label`).toBe("none");
        expect(result[`class_lock_${kind} control`], `class_lock_${kind} control`).toBe("none");
        expect(result[`open_${kind} label`], `open_${kind} label`).toBe("auto");
        expect(result[`open_${kind} control`], `open_${kind} control`).toBe("auto");
        expect(result[`bare_${kind}`], `bare_${kind}`).toBe("auto");
        expect(result[`disabled_bare_${kind}`], `disabled_bare_${kind}`).toBe("none");
      }
      expect(result["disabled_labelled_checkbox control"]).toBe("none");
      expect(result["disabled_file_input"]).toBe("none");
      expect(result["widget_author_tipped"]).toBe("auto");
      expect(result["widget_author_plain"]).toBe("none");
    } finally {
      await page.context().close();
    }
  });
});

describe("Application view pointer binding", () => {
  test("binds view listeners to _view so clicks outside an unsized _canvas emit EventMessage and settle a preview replay", async () => {
    const h = createDOMHarness(
      `scene start
  ALICE: First line.
  BOB: Second line.
end
`,
      0,
      { compose: true },
    );
    await h.ready;
    const doc = h.overlay.ownerDocument;
    const win = doc.defaultView as any;
    const view = doc.createElement("div");
    view.id = "game-view";
    const canvas = doc.createElement("canvas");
    view.appendChild(canvas);
    doc.body.appendChild(view);

    const received: any[] = [];
    let replaySettled = false;
    h.jumpTo("start");
    const beat = h.nextBeat()!;
    const coordinator = new Coordinator(h.game, beat, {
      played: () => {
        replaySettled = true;
      },
    });

    const app = Object.create(Application.prototype) as Application;
    const forward = (event: Event) => {
      app.emit(EventMessage.type.notification(getEventData(event)));
    };
    Object.assign(app, {
      _view: view,
      _canvas: canvas,
      _overlay: h.overlay,
      _game: {
        connect: async () => {},
        receive: (msg: any) => {
          received.push(msg);
          coordinator.onMessage(msg);
        },
      },
      onPointerDownView: forward,
      onPointerUpView: forward,
      onClickView: forward,
      onPointerDownOverlay: forward,
      onPointerUpOverlay: forward,
      onClickOverlay: forward,
      onKeyDown: () => {},
    });

    app.bind();
    try {
      expect(replaySettled).toBe(false);
      for (const type of ["pointerdown", "pointerup", "click"]) {
        view.dispatchEvent(new win.MouseEvent(type, { bubbles: true, button: 0 }));
      }
      expect(received.map((m) => [m.params?.type, m.params?.targetId, m.params?.currentTargetId])).toEqual([
        ["pointerdown", "game-view", "game-view"],
        ["pointerup", "game-view", "game-view"],
        ["click", "game-view", "game-view"],
      ]);
      expect(replaySettled).toBe(true);

      received.length = 0;
      canvas.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      expect(received.map((m) => [m.params?.type, m.params?.currentTargetId])).toEqual([
        ["pointerdown", "game-view"],
      ]);

      received.length = 0;
      app.unbind();
      view.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      canvas.dispatchEvent(new win.MouseEvent("click", { bubbles: true, button: 0 }));
      expect(received).toEqual([]);
    } finally {
      app.unbind();
    }
  });
});
