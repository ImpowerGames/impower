import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

function ruleAt(css: string, selector: string, scope = "#game"): { at: number; body: string } {
  const at = css.indexOf(`spark-web-player ${scope} ${selector} {\n`);
  const end = css.indexOf("\n}", at);
  return { at, body: at < 0 ? "" : css.slice(at, end) };
}

const SOURCE = `store n = 0
override style.main {
  (>> locked) {
    interactable = false
  }
}
replace layout main {
  column {
    button.locked "Class lock" @click={ n = n + 1 }
    button "Prop lock" #interactable=false @click={ n = n + 1 }
    button "Open" @click={ n = n + 1 }
    checkbox "Labelled" @change={ n = n + 1 }
    box "No handler"
  }
}
`;

async function render(source: string) {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  await flushMicrotasks(20);
  const css = [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
  return { h, css };
}

describe("handler pointer opt-in in the page", () => {
  test("handler elements carry the marker and no inline pointer", async () => {
    const { h } = await render(SOURCE);
    const buttons = [...h.overlay.querySelectorAll<HTMLElement>("button")];
    expect(buttons, h.overlay.innerHTML).toHaveLength(3);
    for (const button of buttons) {
      expect(button.hasAttribute("data-ui-handler"), button.outerHTML).toBe(true);
    }
    expect(buttons[0]!.style.pointerEvents).toBe("");
    expect(buttons[1]!.style.pointerEvents).toBe("none");
    expect(buttons[2]!.style.pointerEvents).toBe("");
    const box = h.overlay.querySelector<HTMLElement>(".box");
    expect(box?.hasAttribute("data-ui-handler")).toBe(false);
  });

  test("the opt-in reaches handler elements, not a labelled control, and precedes author styles", async () => {
    const { h, css } = await render(SOURCE);
    const layouts = ruleAt(css, ".layouts");
    expect(layouts.at, css.slice(0, 400)).toBeGreaterThanOrEqual(0);
    const outer = layouts.body.match(/\n  & :where\(([^\n]+)\) \{\n/);
    expect(outer, layouts.body.slice(0, 600)).not.toBeNull();
    const rest = layouts.body.slice(outer!.index!);
    const inner = rest.match(
      /&:where\(:not\(([^()]+)\)\) \{\s*pointer-events: auto;/,
    );
    expect(inner, rest.slice(0, 400)).not.toBeNull();
    const reaches = (el: Element) =>
      el.matches(outer![1]!) && !el.matches(inner![1]!);

    const buttons = [...h.overlay.querySelectorAll<HTMLElement>("button")];
    for (const button of buttons) {
      expect(reaches(button), button.outerHTML).toBe(true);
    }
    const control = h.overlay.querySelector<HTMLElement>("label input");
    expect(control, h.overlay.innerHTML).not.toBeNull();
    expect(control!.hasAttribute("data-ui-handler")).toBe(true);
    expect(reaches(control!)).toBe(false);

    const main = ruleAt(css, ".main", "#game#game");
    expect(main.at).toBeGreaterThan(layouts.at);
    expect(main.body).toMatch(/& \.locked \{[^}]*pointer-events: none;/);
  });

  test("only the ui writes the handler marker", async () => {
    const { h } = await render(`store n = 0
replace layout main {
  stroke "Outline" @click={ n = n + 1 }
  box #data_ui_handler="forged"
}
`);
    const stroke = h.overlay.querySelector<HTMLElement>(".stroke");
    expect(stroke?.hasAttribute("data-ui-handler"), h.overlay.innerHTML).toBe(true);
    expect(h.overlay.querySelectorAll("[data-ui-handler]")).toHaveLength(1);
  });
});
