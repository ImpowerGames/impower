import { describe, expect, test } from "vitest";
import { BeginReconcileMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { SetThemeMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import breakpoints from "../../../spark-engine/src/game/modules/ui/builtinBreakpoints.json";
import UIManager from "../../src/app/managers/UIManager";
import {
  createDOMHarness,
  createStubApp,
  installJSDOM,
} from "./domTestHarness";

const styles = (overlay: HTMLElement) =>
  [...overlay.querySelectorAll("style")]
    .map((e) => e.textContent ?? "")
    .join("\n");

const defined = `define color.rebeccapurple {\n  value = "#00ff00"\n}\n`;
const core =
  "override style.main { (>> sample) { color = \"rebeccapurple\" } }\nreplace layout main { box.sample }";

describe("an author's own --theme-* declaration is an ordinary custom property", () => {
  test("an explicit var() of it passes through unchanged", async () => {
    const h = createDOMHarness(
      `replace layout main {
  box.sample #__theme_size_gutter=20px #__theme_color_brand="#ff0000" #padding="var(__theme_size_gutter)" #color="var(__theme_color_brand)" #filter="var(__theme_filter_dim, none)"
}
`,
      0,
    );
    await h.ready;
    const box = h.overlay.querySelector(".sample") as HTMLElement;
    expect(box.style.getPropertyValue("--theme-size-gutter")).toBe("20px");
    const style = box.getAttribute("style") ?? "";
    expect(style).toContain("padding: var(--theme-size-gutter)");
    expect(style).toContain("color: var(--theme-color-brand)");
    expect(style).toContain("filter: var(--theme-filter-dim, none)");
  });

  test("a native word beside it stays native", async () => {
    const h = createDOMHarness(
      `component unused {
  box #__theme_size_auto=20px
}
replace layout main {
  box.sample #__theme_size_gutter=20px #__theme_filter_dim="brightness(0.5)" #margin=auto #filter=dim
}
`,
      0,
    );
    await h.ready;
    const style =
      h.overlay.querySelector(".sample")?.getAttribute("style") ?? "";
    expect(style).toContain("margin: auto");
    expect(style).toContain("filter: dim");
    expect(style).not.toContain("var(--theme-size-auto)");
    expect(style).not.toContain("var(--theme-filter-dim)");
  });
});

describe("a theme change re-resolves the elements the player reuses", () => {
  test("a reload that removes the token restores the native word", async () => {
    const h = createDOMHarness(defined + core, 0);
    await h.ready;
    expect(styles(h.overlay)).toContain(
      "color: var(--theme-color-rebeccapurple);",
    );
    await h.rerender(core, 0, { connectOnly: true });
    expect(styles(h.overlay)).toContain("color: rebeccapurple;");
    expect(styles(h.overlay)).not.toContain("var(--theme-color-rebeccapurple)");
  });

  test("a reload that adds the token resolves the reused stylesheet", async () => {
    const h = createDOMHarness(core, 0);
    await h.ready;
    expect(styles(h.overlay)).toContain("color: rebeccapurple;");
    await h.rerender(defined + core, 0, { connectOnly: true });
    expect(styles(h.overlay)).toContain(
      "color: var(--theme-color-rebeccapurple);",
    );
  });

  test.each([
    ["inline style", { type: "div", style: { color: "rebeccapurple" } }],
    [
      "stylesheet",
      {
        type: "style",
        content: { styles: { card: { color: "rebeccapurple" } } },
      },
    ],
    [
      "keyframes",
      {
        type: "style",
        content: {
          animations: {
            pulse: { keyframes: [{ color: "rebeccapurple" }], timing: {} },
          },
        },
      },
    ],
  ])(
    "a new manager over the retained DOM re-resolves a reused %s",
    async (_kind, element) => {
      const env = installJSDOM();
      const app = createStubApp(env.overlay, () => {});
      const params = {
        parent: null,
        element: "reused",
        name: "reused",
        breakpoints,
        ...element,
      } as any;
      const read = (el: HTMLElement) =>
        `${el.getAttribute("style") ?? ""}${el.textContent ?? ""}`;
      let ui = new UIManager(app);
      try {
        await ui.onReceiveRequest(
          SetThemeMessage.type.request({ breakpoints, variables: [] }),
        );
        await ui.onReceiveRequest(CreateElementMessage.type.request(params));
        const el = env.overlay.firstElementChild as HTMLElement;
        expect(read(el)).toContain("rebeccapurple");
        expect(read(el)).not.toContain("var(--theme-color-rebeccapurple)");
        ui.onDispose();
        ui = new UIManager(app);
        ui.onReceiveNotification(BeginReconcileMessage.type.notification({}));
        await ui.onReceiveRequest(
          SetThemeMessage.type.request({
            breakpoints,
            variables: ["--theme-color-rebeccapurple"],
          }),
        );
        await ui.onReceiveRequest(CreateElementMessage.type.request(params));
        ui.sweepReconcile();
        expect(env.overlay.firstElementChild).toBe(el);
        expect(read(el)).toContain("var(--theme-color-rebeccapurple)");
      } finally {
        ui.onDispose();
        env.restore();
      }
    },
  );
});
