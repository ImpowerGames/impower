import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { type Value } from "@impower/sparkdown/src/vm";

const setInStory = (h: any, name: string, value: Value): void => {
  setGlobal(h.game.vm, name, value);
};
const refresh = async (h: any): Promise<void> => {
  h.game.module.ui.refreshLayouts();
  await flushMicrotasks();
};
const visibleText = (h: any): string => {
  const root = (h.overlay.querySelector("#game") ?? h.overlay) as HTMLElement;
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("style, script").forEach((e) => e.remove());
  return (clone.textContent ?? "").replace(/\s+/g, "").replace(/[▼▲■]/g, "");
};

describe("dom control flow (wrapperless)", () => {
  test("an `if` toggling true inserts its content BETWEEN its siblings", async () => {
    const h = createDOMHarness(
      `store show = false
layout s {
  text "A"
  if show then
    text "B"
  end
  text "C"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    expect(visibleText(h)).toBe("AC");
    setInStory(h, "show", true);
    await refresh(h);
    expect(visibleText(h)).toBe("ABC");
    setInStory(h, "show", false);
    await refresh(h);
    expect(visibleText(h)).toBe("AC");
  });

  test("a `for`'s items render in order between its siblings", async () => {
    const h = createDOMHarness(
      `store items = { "x", "y", "z" }
layout s {
  text "<"
  for it in items do
    text "{it}"
  end
  text ">"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    expect(visibleText(h)).toBe("<xyz>");
  });

  test("a nested `if` that is the LAST item of an enclosing branch positions correctly on toggle", async () => {
    const h = createDOMHarness(
      `store outer = true
store inner = false
layout s {
  text "<"
  if outer then
    text "O"
    if inner then
      text "I"
    end
  end
  text "Z"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    expect(visibleText(h)).toBe("<OZ");
    setInStory(h, "inner", true);
    await refresh(h);
    expect(visibleText(h)).toBe("<OIZ");
    setInStory(h, "inner", false);
    await refresh(h);
    expect(visibleText(h)).toBe("<OZ");
  });

  test("escalation skips trailing EMPTY sibling regions", async () => {
    const h = createDOMHarness(
      `store outer = true
store inner = false
store never = false
layout s {
  if outer then
    text "O"
    if inner then
      text "I"
    end
    if never then
      text "N"
    end
  end
  text "Z"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    expect(visibleText(h)).toBe("OZ");
    setInStory(h, "inner", true);
    await refresh(h);
    expect(visibleText(h)).toBe("OIZ");
  });

  test("a nested region re-mounted on a branch switch still escalates correctly", async () => {
    const h = createDOMHarness(
      `store mode = 1
store inner = false
layout s {
  text "<"
  if mode == 1 then
    text "A"
    if inner then
      text "I"
    end
  elseif mode == 2 then
    text "B"
  end
  text "Z"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    expect(visibleText(h)).toBe("<AZ");
    setInStory(h, "mode", 2);
    await refresh(h);
    expect(visibleText(h)).toBe("<BZ");
    setInStory(h, "mode", 1);
    await refresh(h);
    expect(visibleText(h)).toBe("<AZ");
    setInStory(h, "inner", true);
    await refresh(h);
    expect(visibleText(h)).toBe("<AIZ");
  });

  test("no display:contents wrapper elements are emitted", async () => {
    const h = createDOMHarness(
      `store show = true
layout s {
  if show then
    text "B"
  end
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    const wrappers = Array.from(
      h.overlay.querySelectorAll<HTMLElement>("*"),
    ).filter((el) => el.style.display === "contents");
    expect(wrappers).toHaveLength(0);
  });

  test("dynamic dropdown options (a `for`) are DIRECT <select> children", async () => {
    const h = createDOMHarness(
      `store choice = "b"
store opts = { "a", "b", "c" }
layout s {
  dropdown #value={choice} {
    for o in opts do
      option "{o}"
    end
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks();
    const select = h.overlay.querySelector("select") as HTMLSelectElement | null;
    expect(select).toBeTruthy();
    expect(select!.options.length).toBe(3);
    expect(
      Array.from(select!.children).every((c) => c.tagName === "OPTION"),
    ).toBe(true);
    expect(select!.value).toBe("b");
  });
});
