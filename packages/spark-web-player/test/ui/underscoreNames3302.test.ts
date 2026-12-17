import { describe, expect, test } from "vitest";
import { getCSSSelector } from "@impower/spark-dom/src/utils/getStyleContent";
import { sparkleSelectorToCssSelector } from "../../../sparkle-screen-renderer/src/runtime/css";
import { getSparkleAttribute, getSparklePropName } from "../../../sparkle-style-transformer/src/utils/generateSparkleAttributesAndStyles";
import {
  isAtRuleState,
  selectorStateArguments,
  WRITTEN_SELECTOR_STATES,
} from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { schema_style } from "../../../spark-engine/src/game/modules/ui/constructors/schema_style";
import { CSS_ALIASES } from "../../../sparkle-style-transformer/src/constants/CSS_ALIASES";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const BREAKPOINTS = { sm: 640 };

const previewed = (source: string) => {
  const written = sparkleSelectorToCssSelector(source, BREAKPOINTS);
  return written && [...written.atRules, written.css].filter(Boolean).join(" ");
};

const layout = (names: { gap: string; margin: string; role: string; label: string }) => `
layout hud {
  column.panel #${names.gap}=16 #${names.role}=score {
    text.score "Score" #${names.margin}=8 #${names.label}="Score"
  }
}
`;

async function render(source: string) {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  await flushMicrotasks();
  return h;
}

const sheetOf = (overlay: HTMLElement) =>
  [...overlay.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");

describe("underscore spellings of inline props render as their hyphen spellings (#3302)", () => {
  test("#child_gap and #margin_bottom produce the styles #child-gap and #margin-bottom produce", async () => {
    const hyphen = await render(layout({ gap: "child-gap", margin: "margin-bottom", role: "data-role", label: "aria-label" }));
    const underscore = await render(layout({ gap: "child_gap", margin: "margin_bottom", role: "data_role", label: "aria_label" }));
    const style = (h: Awaited<ReturnType<typeof render>>, selector: string) =>
      h.overlay.querySelector(selector)?.getAttribute("style");
    expect(style(hyphen, ".column.panel")).toBeTruthy();
    expect(style(hyphen, ".text.score")).toBeTruthy();
    expect(style(underscore, ".column.panel")).toBe(style(hyphen, ".column.panel"));
    expect(style(underscore, ".text.score")).toBe(style(hyphen, ".text.score"));
  });

  test("#data_role and #aria_label emit the attributes data-role and aria-label", async () => {
    const h = await render(layout({ gap: "child_gap", margin: "margin_bottom", role: "data_role", label: "aria_label" }));
    const panel = h.overlay.querySelector(".column.panel")!;
    const score = h.overlay.querySelector(".text.score")!;
    expect(panel.getAttribute("data-role")).toBe("score");
    expect(panel.hasAttribute("data_role")).toBe(false);
    expect(score.getAttribute("aria-label")).toBe("Score");
    expect(score.hasAttribute("aria_label")).toBe(false);
    expect(panel.getAttribute("style") ?? "").not.toContain("data");
    expect(score.getAttribute("style") ?? "").not.toContain("aria");
  });

  test("every element kind emits underscore attribute props with hyphens, at mount and after its binding changes", async () => {
    const h = await render(`store role = "first"
layout form {
  box.panel #data_role={role} #aria_label={role}
  input #data_role={role} #aria_label={role}
  textarea #data_role={role} #aria_label={role}
  dropdown #data_role={role} #aria_label={role} {
    option "Easy" #value="easy" #data_role={role} #aria_label={role} #data_ui_handler="x" #label="E"
  }
}
`);
    const selectors = [".panel", "input", "textarea", "select", "option"];
    const read = () =>
      selectors.map((selector) => {
        const el = h.overlay.querySelector(selector)!;
        return {
          selector,
          role: el.getAttribute("data-role"),
          label: el.getAttribute("aria-label"),
          underscored: [...el.attributes].map((a) => a.name).filter((name) => name.includes("_")),
        };
      });
    expect(read()).toEqual(selectors.map((selector) => ({ selector, role: "first", label: "first", underscored: [] })));
    const option = h.overlay.querySelector("option")!;
    expect(option.hasAttribute("data-ui-handler")).toBe(false);
    expect(option.getAttribute("label")).toBe("E");
    const game = h.game as any;
    game.story.variablesState.$("role", "second");
    game.module.ui.refreshLayouts();
    await flushMicrotasks();
    expect(read()).toEqual(selectors.map((selector) => ({ selector, role: "second", label: "second", underscored: [] })));
  });

  test("a style written with underscore attribute and state names writes the hyphen CSS", async () => {
    const h = await render(`
define style.card {
  (> #data_ui_handler) { pointer_events = "auto" }
  (@focus_visible) { opacity = 0.5 }
  (@first_of_type) { opacity = 0.25 }
}

layout hud {
  column.card {
    text "Score"
  }
}
`);
    const sheet = sheetOf(h.overlay);
    expect(sheet).toContain("[data-ui-handler]");
    expect(sheet).toContain(":focus-visible");
    expect(sheet).toContain(":first-of-type");
    expect(sheet).not.toContain("data_ui_handler");
    expect(sheet).not.toContain("focus_visible");
  });
});

describe("the selector writer maps underscore attribute and state names (#3302)", () => {
  test.each([
    ["> #data_ui_handler", "> #data-ui-handler", ">[data-ui-handler]"],
    ["@focus_visible", "@focus-visible", ":focus-visible"],
    ["@nth_child(2)", "@nth-child(2)", ":nth-child(2)"],
    ["@first_of_type", "@first-of-type", ":first-of-type"],
    ["@nth_last_of_type(2)", "@nth-last-of-type(2)", ":nth-last-of-type(2)"],
    ["@host_context(.dark)", "@host-context(.dark)", ":host-context(.dark)"],
    ["@screen_size(sm)", "@screen-size(sm)", "@container screen (max-width:640px)"],
    ["@container_size(sm)", "@container-size(sm)", "@container(max-width:640px)"],
    ["@starting_style", "@starting-style", "@starting-style"],
  ])("%s writes what %s writes", (underscore, hyphen, css) => {
    expect(getCSSSelector(hyphen, BREAKPOINTS)).toBe(css);
    expect(getCSSSelector(underscore, BREAKPOINTS)).toBe(css);
    expect(previewed(underscore)).toBe(previewed(hyphen));
  });

  test("#data_ui_handler=x keeps its value and maps only its name", () => {
    expect(getCSSSelector("#data_ui_handler=open_menu", BREAKPOINTS)).toBe("[data-ui-handler=open_menu]");
  });

  test("underscore state names are known states with their hyphen spelling's arguments", () => {
    for (const [underscore, hyphen] of [
      ["focus_visible", "focus-visible"],
      ["nth_child", "nth-child"],
      ["first_of_type", "first-of-type"],
      ["host_context", "host-context"],
      ["screen_size", "screen-size"],
      ["starting_style", "starting-style"],
    ]) {
      expect(WRITTEN_SELECTOR_STATES.has(underscore!), underscore).toBe(true);
      expect(selectorStateArguments(underscore!), underscore).toBe(selectorStateArguments(hyphen!));
      expect(isAtRuleState(underscore!), underscore).toBe(isAtRuleState(hyphen!));
    }
  });
});

describe("the engine's style schema resolves every alias from its underscore spelling (#3302)", () => {
  test.each(Object.keys(CSS_ALIASES).filter((name) => name.includes("-")))("%s", (name) => {
    const schema = schema_style() as Record<string, unknown>;
    expect(schema[name.replaceAll("-", "_")]).toBe(schema[name]);
  });
});

describe("the style transformer reads underscore prop names (#3302)", () => {
  test.each([
    ["child_gap", "child-gap"],
    ["margin_bottom", "margin-bottom"],
    ["m_b", "m-b"],
    ["text_color", "text-color"],
  ])("%s resolves as %s does", (underscore, hyphen) => {
    expect(getSparklePropName(underscore, "")).toBe(getSparklePropName(hyphen, ""));
    expect(getSparkleAttribute(underscore, "s-")).toBe(getSparkleAttribute(hyphen, "s-"));
  });
});
