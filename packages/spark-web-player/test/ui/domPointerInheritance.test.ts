import { describe, expect, test } from "vitest";
import { Application } from "../../src/app/Application";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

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

async function render(source: string) {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  await flushMicrotasks(20);
  const css = [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
  return { h, css };
}

describe("builtin pointer-events inheritance", () => {
  test("display primitives, cutscene_video, option, stroke, screen, and file_input drop obsolete pointer-events rules", async () => {
    const { h, css } = await render(`layout main {
  text "Plain"
  stroke "Outline"
  image
  mask
  dropdown #disabled=true {
    option "A"
  }
  input.file_input #type="file" #disabled=true
}
`);
    const styles = (h.game.context as any)?.style;
    expect(styles?.option).toBeDefined();
    expect(styles?.option?.pointer_events).toBeUndefined();
    expect(styles?.text?.pointer_events).toBeUndefined();
    expect(styles?.image?.pointer_events).toBeUndefined();
    expect(styles?.mask?.pointer_events).toBeUndefined();
    expect(styles?.cutscene_video?.pointer_events).toBeUndefined();
    expect(styles?.cutscene?.pointer_events).toBe("auto");

    for (const sel of [".text", ".image", ".mask", ".cutscene_video", ".stroke", ".screen", ".file_input"]) {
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
    const { css } = await render(`layout main {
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

  test("unhandled display elements stay click-through while handled or tooltipped ones opt in via layouts", async () => {
    const { h, css } = await render(`store n = 0
layout main {
  column {
    text.plain_text "Plain"
    text.handled_text "Click" @click={ n = n + 1 }
    text.tipped_text "Tip" #tooltip="Info"
    image.plain_image
    image.handled_image @click={ n = n + 1 }
    mask.plain_mask
    mask.tipped_mask #tooltip="Mask"
    stroke.plain_stroke "S"
    stroke.handled_stroke "S" @click={ n = n + 1 }
  }
}
`);
    const layouts = ruleBlock(css, ".layouts");
    expect(layouts).toBeDefined();

    const handlerOuter = layouts!.match(/& :where\(([^\n]+)\) \{\n\s+&:where\(:not\(([^()]+)\)\) \{\s*pointer-events: auto;/);
    const tooltipOuter = layouts!.match(/& \[data-tooltip\] \{[\s\S]*?&:where\(:not\(([^()]+)\)\) \{\s*pointer-events: auto;/);
    expect(handlerOuter).not.toBeNull();
    expect(tooltipOuter).not.toBeNull();

    const optedIn = (el: Element) =>
      (el.matches(handlerOuter![1]!) && !el.matches(handlerOuter![2]!)) ||
      (el.matches("[data-tooltip]") && !el.matches(tooltipOuter![1]!));

    for (const sel of [".plain_text", ".plain_image", ".plain_mask", ".plain_stroke"]) {
      const el = h.overlay.querySelector(sel);
      expect(el, sel).not.toBeNull();
      expect(optedIn(el!), sel).toBe(false);
    }
    for (const sel of [".handled_text", ".tipped_text", ".handled_image", ".tipped_mask", ".handled_stroke"]) {
      const el = h.overlay.querySelector(sel);
      expect(el, sel).not.toBeNull();
      expect(optedIn(el!), sel).toBe(true);
    }
  });
});

describe("Application view pointer binding", () => {
  test("binds view pointer and click listeners to _view so clicks outside an unsized _canvas still emit events", () => {
    const { win } = installJSDOM();
    const view = win.document.createElement("div");
    view.id = "game-view";
    const canvas = win.document.createElement("canvas");
    view.appendChild(canvas);
    const overlay = win.document.createElement("div");
    overlay.id = "game-ui";
    win.document.body.append(view, overlay);

    const emitted: Array<{ type: string; targetId: string | null }> = [];
    const app = Object.create(Application.prototype) as Application;
    Object.assign(app, {
      _view: view,
      _canvas: canvas,
      _overlay: overlay,
      _game: {
        connect: async () => {},
        receive: (msg: any) => {
          emitted.push({
            type: msg?.params?.type,
            targetId: msg?.params?.targetId,
          });
        },
      },
      onPointerDownView: (event: PointerEvent) => {
        emitted.push({
          type: event.type,
          targetId: (event.target as HTMLElement)?.id || null,
        });
      },
      onPointerUpView: (event: PointerEvent) => {
        emitted.push({
          type: event.type,
          targetId: (event.target as HTMLElement)?.id || null,
        });
      },
      onClickView: (event: MouseEvent) => {
        emitted.push({
          type: event.type,
          targetId: (event.target as HTMLElement)?.id || null,
        });
      },
      onPointerDownOverlay: () => {},
      onPointerUpOverlay: () => {},
      onClickOverlay: () => {},
      onKeyDown: () => {},
    });

    app.bind();

    for (const type of ["pointerdown", "pointerup", "click"]) {
      view.dispatchEvent(new win.MouseEvent(type, { bubbles: true, button: 0 }));
    }
    expect(emitted).toEqual([
      { type: "pointerdown", targetId: "game-view" },
      { type: "pointerup", targetId: "game-view" },
      { type: "click", targetId: "game-view" },
    ]);

    emitted.length = 0;
    canvas.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(emitted).toEqual([{ type: "pointerdown", targetId: null }]);

    emitted.length = 0;
    app.unbind();
    view.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    canvas.dispatchEvent(new win.MouseEvent("click", { bubbles: true, button: 0 }));
    expect(emitted).toEqual([]);
  });
});
