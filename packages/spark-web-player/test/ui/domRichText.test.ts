import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { callInStory } from "@impower/spark-engine/test/harness/gameUnderTest";

const firstText = (h: any): any =>
  [...h.overlay.querySelectorAll(".text")].find(
    (el: Element) => !el.closest(".endmark"),
  );

async function render(src: string) {
  const h = createDOMHarness(src, 0, { autoOpenAll: true });
  await h.ready;
  await flushMicrotasks(20);
  return h;
}

const RUN_SELECTOR = "span, sub, sup";

function runNodes(h: any): Element[] {
  const el = firstText(h);
  return [...el.querySelectorAll(RUN_SELECTOR)]
    .filter((s: Element) => s.querySelector(RUN_SELECTOR) === null)
    .filter((s: Element) => (s.textContent ?? "") !== "");
}

function runs(h: any): [string, string][] {
  return runNodes(h).map((s: Element) => [
    s.textContent ?? "",
    s.getAttribute("style") ?? "",
  ]) as [string, string][];
}

function runClasses(h: any): [string, string[]][] {
  return runNodes(h).map((s: Element) => [
    s.textContent ?? "",
    [...s.classList],
  ]) as [string, string[]][];
}

describe("inline rich text", () => {
  test("plain text is still a single unstyled run", async () => {
    const h = await render(`replace layout main {
  text "Just words."
}
`);
    const r = runs(h);
    expect(r.length).toBe(1);
    expect(r[0]![0]).toBe("Just words.");
    expect(r[0]![1]).not.toContain("font-weight");
    expect(runClasses(h)[0]![1]).toEqual([]);
  });

  test("mixed runs flow inside one line", async () => {
    const h = await render(`replace layout main {
  text "Some <b>bold</b> and <i>italic</i> here."
}
`);
    const r = runs(h);
    const c = runClasses(h);
    expect(r.map((x) => x[0])).toEqual([
      "Some ",
      "bold",
      " and ",
      "italic",
      " here.",
    ]);
    expect(c[1]![1]).toContain("bold");
    expect(c[3]![1]).toContain("italic");
    expect(r[1]![1]).not.toContain("font-weight");
    expect(r[3]![1]).not.toContain("font-style");
    expect(c[0]![1]).not.toContain("bold");
  });

  test("nested tags merge, and the whole set of flag tags maps", async () => {
    const h = await render(`replace layout main {
  text "<b><i>bi</i></b><u>u</u><s>s</s><sup>up</sup><nobr>nb</nobr>"
}
`);
    const r = runs(h);
    const byText = Object.fromEntries(r);
    const classesByText = Object.fromEntries(runClasses(h));
    expect(classesByText["bi"]).toContain("bold");
    expect(classesByText["bi"]).toContain("italic");
    expect(classesByText["u"]).toContain("underline");
    expect(classesByText["s"]).toContain("strikethrough");
    expect(classesByText["nb"]).toContain("nobr");
    expect(byText["bi"]).not.toContain("font-weight");
    expect(byText["bi"]).not.toContain("font-style");
    expect(byText["u"]).not.toContain("underline");
    expect(byText["s"]).not.toContain("line-through");
    expect(byText["nb"]).not.toContain("nowrap");

    const sup = runNodes(h).find((n) => n.textContent === "up");
    expect(sup?.tagName.toLowerCase()).toBe("sup");
    expect(sup?.classList.contains("sup")).toBe(true);
    expect(byText["up"]).not.toContain("vertical-align");
    expect(byText["up"]).not.toContain("font-size");
  });

  test("value tags resolve theme colors and sizes", async () => {
    const h = await render(`replace layout main {
  text "<color=sky60>tinted</color><mark=amber60>hl</mark><size=2rem>big</size>"
}
`);
    const byText = Object.fromEntries(runs(h));
    expect(byText["tinted"]).toContain("var(--theme-color-sky60)");
    expect(byText["hl"]).toContain("var(--theme-color-amber60)");
    expect(byText["big"]).toContain("font-size: 2rem");
  });

  test("a quoted value survives whitespace on either side of it", async () => {
    const h = await render(`replace layout main {
  text '<color= "red">spaced</color><color="blue" >tight</color>'
}
`);
    const byText = Object.fromEntries(runs(h));
    expect(byText["spaced"]).toContain("red");
    expect(byText["spaced"]).not.toContain('"');
    expect(byText["tight"]).toContain("blue");
  });

  test("`<noparse>` and unknown tags stay literal", async () => {
    const h = await render(`replace layout main {
  text "<noparse><b>kept</b></noparse> 5 < 6 <notatag>x"
}
`);
    const r = runs(h);
    expect(r.length).toBe(1);
    expect(r[0]![0]).toBe("<b>kept</b> 5 < 6 <notatag>x");
  });

  test("`<br>` becomes a line break", async () => {
    const h = await render(`replace layout main {
  text "a<br>b"
}
`);
    expect(runs(h)[0]![0]).toBe("a\nb");
  });

  test("a bound plain string keeps its text as written", async () => {
    const h = await render(`store label = "<b>bold</b>"
function plain()
  label = "plain"
end
function tagged()
  label = "<i>slanted</i>"
end
replace layout main {
  text "x {label}"
  button "Go" @click=plain
  button "Tag" @click=tagged
}
`);
    const before = runs(h);
    expect(before.map((x) => x[0])).toEqual(["x <b>bold</b>"]);
    expect(before.some((x) => x[1].includes("font-weight: 700"))).toBe(false);
    const ui: any = (h.game as any).module.ui;

    callInStory((h.game as any), "plain");
    ui.refreshLayouts();
    await flushMicrotasks(20);

    const middle = runs(h);
    expect(middle.map((x) => x[0])).toEqual(["x plain"]);
    expect(middle.some((x) => x[1].includes("font-weight: 700"))).toBe(false);

    callInStory((h.game as any), "tagged");
    ui.refreshLayouts();
    await flushMicrotasks(20);

    const after = runs(h);
    expect(after.map((x) => x[0])).toEqual(["x <i>slanted</i>"]);
    expect(after.some((x) => x[1].includes("font-style: italic"))).toBe(false);
  });

  test("`<noparse>` spanning a bound plain string keeps surrounding tags literal", async () => {
    const h = await render(`store label = "x"
replace layout main {
  text "<noparse><b>{label}</b></noparse>"
}
`);
    const r = runs(h);
    expect(r.map((x) => x[0])).toEqual(["<b>x</b>"]);
    expect(r.some((x) => x[1].includes("font-weight: 700"))).toBe(false);
  });

  test("a bound plain string inside a literal tag inherits the outer style without parsing its own tags", async () => {
    const h = await render(`store label = "<i>raw</i>"
replace layout main {
  text "<b>{label}</b>"
}
`);
    const r = runs(h);
    const c = runClasses(h);
    expect(r.map((x) => x[0])).toEqual(["<i>raw</i>"]);
    expect(c[0]![1]).toContain("bold");
    expect(c[0]![1]).not.toContain("italic");
  });
});

describe("a bound story-text value renders its look as runs (I-3276)", () => {
  test("a literal's marks and tags style its runs", async () => {
    const h = await render(
      ["store label = @`*bold* and <i>italic</i>`", "replace layout main {", '  text "x {label}"', "}", ""].join("\n"),
    );
    const r = runs(h);
    const c = runClasses(h);
    expect(r.map((x) => x[0])).toEqual(["x ", "bold", " and ", "italic"]);
    expect(c[1]![1]).toContain("bold");
    expect(c[3]![1]).toContain("italic");
    expect(c[2]![1]).not.toContain("bold");
  });

  test("a changed literal renders again with its new look", async () => {
    const h = await render(
      [
        "store label = @`*bold*`",
        "function swap()",
        "  label = @`<i>slanted</i>`",
        "end",
        "replace layout main {",
        '  text "x {label}"',
        '  button "Go" @click=swap',
        "}",
        "",
      ].join("\n"),
    );
    expect(runs(h).map((x) => x[0])).toEqual(["x ", "bold"]);
    callInStory((h.game as any), "swap");
    (h.game as any).module.ui.refreshLayouts();
    await flushMicrotasks(20);
    const after = runs(h);
    const afterClasses = runClasses(h);
    expect(after.map((x) => x[0])).toEqual(["x ", "slanted"]);
    expect(afterClasses[1]![1]).toContain("italic");
    expect(afterClasses.some((x) => x[1].includes("bold"))).toBe(false);
  });
});
