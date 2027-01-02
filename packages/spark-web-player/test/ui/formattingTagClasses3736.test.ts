import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const FORMATTING_STYLE_PROPS = [
  "font-weight",
  "font-style",
  "text-decoration-line",
  "text-transform",
  "font-variant",
  "white-space",
  "vertical-align",
] as const;

async function renderStoryLine(line: string, prologue = "") {
  const src = `${prologue}${prologue ? "\n" : ""}scene start\n  HERO: ${line}\nend\n`;
  const at = src.split("\n").findIndex((l) => l.includes(line));
  const h = createDOMHarness(src, at, { compose: true });
  await h.ready;
  await h.rerender(src, at);
  await flushMicrotasks(10);
  const text = h.overlay.querySelector(".dialogue > .content > .text") as HTMLElement | null;
  const letters = [...(text?.querySelectorAll(".textletter") ?? [])] as HTMLElement[];
  const css = [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
  return { h, text, letters, css };
}

async function renderLayout(src: string) {
  const h = createDOMHarness(src, 0, { autoOpenAll: true });
  await h.ready;
  await flushMicrotasks(20);
  const text = [...h.overlay.querySelectorAll(".text")].find(
    (el) => !el.closest(".endmark"),
  ) as HTMLElement | undefined;
  const css = [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
  return { h, text, css };
}

describe("inline text formatting tags apply via CSS classes (#3736)", () => {
  test.each([
    ["<b>", "</b>", "bold"],
    ["*", "*", "bold"],
    ["<i>", "</i>", "italic"],
    ["//", "//", "italic"],
    ["<u>", "</u>", "underline"],
    ["_", "_", "underline"],
    ["<s>", "</s>", "strikethrough"],
    ["-", "-", "strikethrough"],
    ["<uppercase>", "</uppercase>", "uppercase"],
    ["<allcaps>", "</allcaps>", "uppercase"],
    ["<lowercase>", "</lowercase>", "lowercase"],
    ["<smallcaps>", "</smallcaps>", "smallcaps"],
    ["<nobr>", "</nobr>", "nobr"],
    ["<sub>", "</sub>", "sub"],
    ["<sup>", "</sup>", "sup"],
  ])("story text %s...%s emits class .%s without inline formatting styles", async (open, close, expectedClass) => {
    const { letters } = await renderStoryLine(`A ${open}word${close} here.`);
    const tagged = letters.filter((el) => el.classList.contains(expectedClass));
    expect(tagged.map((el) => el.textContent).join("")).toBe("word");
    for (const el of tagged) {
      for (const prop of FORMATTING_STYLE_PROPS) {
        expect(el.style.getPropertyValue(prop), `unexpected inline ${prop} on ${open}`).toBe("");
      }
    }
  });

  test("combined underline and strikethrough emit both classes and ship combined default CSS", async () => {
    const { letters, css } = await renderStoryLine("A <u><s>word</s></u> and <s><u>two</u></s>.");
    const first = letters.filter(
      (el) => el.classList.contains("underline") && el.classList.contains("strikethrough"),
    );
    expect(first.map((el) => el.textContent).join("")).toBe("wordtwo");
    for (const el of first) {
      expect(el.style.getPropertyValue("text-decoration-line")).toBe("");
    }
    expect(css).toContain("underline line-through");
  });

  test("built-in default rules exist for every formatting class", async () => {
    const { css } = await renderStoryLine("Hello.");
    const expectedRules: [cls: string, decl: string][] = [
      ["bold", "font-weight: 700;"],
      ["italic", "font-style: italic;"],
      ["underline", "text-decoration-line: underline;"],
      ["strikethrough", "text-decoration-line: line-through;"],
      ["uppercase", "text-transform: uppercase;"],
      ["lowercase", "text-transform: lowercase;"],
      ["smallcaps", "font-variant: small-caps;"],
      ["nobr", "white-space: nowrap;"],
    ];
    const elementRules: [cls: string, decl: string][] = [
      ["sub", "vertical-align: sub;"],
      ["sup", "vertical-align: super;"],
    ];
    const blockAt = (start: string, from = 0) => {
      const idx = css.indexOf(start, from);
      expect(idx, `missing CSS rule ${start}`).toBeGreaterThanOrEqual(0);
      return css.slice(idx, css.indexOf("}\n", idx) + 2);
    };
    const layouts = css.indexOf("spark-web-player #game .layouts {");
    expect(layouts).toBeGreaterThanOrEqual(0);
    for (const [cls, decl] of expectedRules) {
      expect(blockAt(`  & .${cls} {`, layouts), `expected ${decl} in .${cls}`).toContain(decl);
      expect(css, `.${cls} has no style of its own`).not.toContain(`spark-web-player #game .${cls} {`);
    }
    for (const [cls, decl] of elementRules) {
      expect(blockAt(`spark-web-player #game .${cls} {`), `expected ${decl} in .${cls}`).toContain(decl);
    }
  });

  test("author style definitions override formatting classes without inline style interference", async () => {
    const { letters, css } = await renderStoryLine(
      "A <b>bold</b> and <u>underlined</u> word.",
      [
        "override style.action {",
        "  (>> bold) {",
        "    text_weight = 900",
        "  }",
        "  (>> underline) {",
        '    text_decoration_color = "red"',
        '    text_decoration_thickness = "3px"',
        "  }",
        "}",
      ].join("\n"),
    );
    const boldLetters = letters.filter((el) => el.classList.contains("bold"));
    const underlineLetters = letters.filter((el) => el.classList.contains("underline"));
    expect(boldLetters.map((el) => el.textContent).join("")).toBe("bold");
    expect(underlineLetters.map((el) => el.textContent).join("")).toBe("underlined");
    for (const el of boldLetters) {
      expect(el.style.getPropertyValue("font-weight")).toBe("");
    }
    for (const el of underlineLetters) {
      expect(el.style.getPropertyValue("text-decoration-line")).toBe("");
    }
    const action = css.indexOf("spark-web-player #game#game .action {");
    expect(action).toBeGreaterThanOrEqual(0);
    const boldIdx = css.indexOf("& .bold {", action);
    const boldBlock = css.slice(boldIdx, css.indexOf("}\n", boldIdx) + 2);
    expect(boldBlock).toContain("font-weight: 900;");
    expect(boldBlock).not.toContain("font-weight: 700;");

    const underlineIdx = css.indexOf("& .underline {", action);
    const underlineBlock = css.slice(underlineIdx, css.indexOf("}\n", underlineIdx) + 2);
    expect(underlineBlock).not.toContain("text-decoration-line");
    expect(underlineBlock).toContain("text-decoration-color: var(--theme-color-red);");
    expect(underlineBlock).toContain("text-decoration-thickness: 3px;");
  });

  test("UI rich text emits formatting classes instead of inline styles while preserving value-tag inline styles", async () => {
    const { text } = await renderLayout(`replace layout main {
  text "<b><i>bi</i></b><u><s>us</s></u><color=red>red</color>"
}
`);
    const spans = [...(text?.querySelectorAll("span") ?? [])].filter(
      (el) => el.querySelector("span") === null && (el.textContent ?? "") !== "",
    ) as HTMLElement[];
    const byText = Object.fromEntries(spans.map((el) => [el.textContent ?? "", el]));

    expect(byText["bi"]?.classList.contains("bold")).toBe(true);
    expect(byText["bi"]?.classList.contains("italic")).toBe(true);
    expect(byText["bi"]?.style.getPropertyValue("font-weight")).toBe("");
    expect(byText["bi"]?.style.getPropertyValue("font-style")).toBe("");

    expect(byText["us"]?.classList.contains("underline")).toBe(true);
    expect(byText["us"]?.classList.contains("strikethrough")).toBe(true);
    expect(byText["us"]?.style.getPropertyValue("text-decoration-line")).toBe("");

    expect(byText["red"]?.style.getPropertyValue("color")).toBe("var(--theme-color-red)");
  });

  test("saved text in UIModule._state preserves formatting classes across runs", async () => {
    const { h } = await renderStoryLine("A <b>word</b> and <u><s>both</s></u> here.");
    const ui: any = (h.game as any).module.ui;
    const saved = ui._state?.text?.["dialogue"] as
      | { text?: string; classes?: string[]; style?: Record<string, unknown> }[]
      | undefined;
    expect(saved).toEqual([
      { text: "A " },
      { text: "word", classes: ["bold"] },
      { text: " and " },
      { text: "both", classes: ["underline", "strikethrough"] },
      { text: " here." },
    ]);
  });
});
