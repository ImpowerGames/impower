import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

async function render(src: string) {
  const h = createDOMHarness(src, 0, { autoOpenAll: true });
  await h.ready;
  await flushMicrotasks(20);
  return h;
}

describe("builtin UI element, color and animation DOM output", () => {
  test("renders orderedlist, table sections, tablerow and foldoutlabel summary", async () => {
    const h = await render(`replace layout main {
  list {
    item "Alpha"
  }
  orderedlist {
    item "First"
  }
  table {
    tablehead {
      tablerow {
        head "Name"
      }
    }
    tablebody {
      tablerow {
        cell "Mia"
      }
    }
    tablefoot {
      tablerow {
        cell "1 total"
      }
    }
  }
  foldout "More" {
    paragraph "Hidden body"
  }
}
`);
    expect(h.overlay.querySelector("ul li")?.textContent).toBe("Alpha");
    expect(h.overlay.querySelector("ol li")?.textContent).toBe("First");
    expect(h.overlay.querySelector("thead tr th")?.textContent).toBe("Name");
    expect(h.overlay.querySelector("tbody tr td")?.textContent).toBe("Mia");
    expect(h.overlay.querySelector("tfoot tr td")?.textContent).toBe("1 total");

    const summary = h.overlay.querySelector("details > summary");
    expect(summary).toBeTruthy();
    expect(summary?.className).toContain("foldoutlabel");
    expect(summary?.textContent).toBe("More");
  });

  test("emits --theme-color-sky40, resolves var(__theme_color_sky40), and emits renamed animation keyframes", async () => {
    const h = await render(`override style.main {
  (>> swatch) {
    text_color = "var(__theme_color_sky40)"
    border_color = "slate80"
    background_color = "neutral100"
    animation = "progresssweep 1s inoutcubic"
  }
}
replace layout main {
  block.swatch "Sample"
}
`);
    const css = [...h.overlay.querySelectorAll("style")]
      .map((s) => s.textContent ?? "")
      .join("\n");

    expect(css).toContain("--theme-color-sky40:");
    expect(css).toContain("color: var(--theme-color-sky40);");
    expect(css).toContain("@keyframes progresssweep");
    expect(css).toContain("@keyframes tooltipin");
    expect(css).toContain("@keyframes caretin");
    expect(css).toContain("@keyframes dotpulse");
    expect(css).not.toContain("--theme-color-sky-40:");
  });
});
