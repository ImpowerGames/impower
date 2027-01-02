import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

async function render(src: string) {
  const h = createDOMHarness(src, 0, { autoOpenAll: true });
  await h.ready;
  await flushMicrotasks(20);
  return h;
}

describe("dom attribute props", () => {
  test("href/target on a link become attributes, not styles", async () => {
    const h = await render(`replace layout main {
  link "Docs" #href="/docs" #target="_blank"
}
`);
    const a = h.overlay.querySelector("a") as HTMLAnchorElement;
    expect(a.getAttribute("href")).toBe("/docs");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("style") ?? "").not.toContain("href");
  });

  test("absolute and protocol-relative URLs survive in a prop value", async () => {
    const h = await render(`replace layout main {
  link "Docs" #href="https://example.com/a/b?x=1"
  picture #src="//cdn.example.com/x.png"
}
`);
    expect(h.overlay.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.com/a/b?x=1",
    );
    expect(h.overlay.querySelector(".main .picture")?.getAttribute("src")).toBe(
      "//cdn.example.com/x.png",
    );
  });

  test("boolean attributes are presence-based", async () => {
    const h = await render(`store shown = true
replace layout main {
  foldout "More" #open={shown} {
    text "Body"
  }
  modal #open=false {
    text "Modal"
  }
}
`);
    const details = h.overlay.querySelector("details") as HTMLDetailsElement;
    expect(details.hasAttribute("open")).toBe(true);
    const dialog = h.overlay.querySelector("dialog") as HTMLElement;
    expect(dialog.hasAttribute("open")).toBe(false);
  });

  test("colspan/scope on table cells become attributes", async () => {
    const h = await render(`replace layout main {
  table {
    tablebody {
      tablerow {
        cell "Wide" #colspan=2
      }
    }
  }
}
`);
    const td = h.overlay.querySelector("td") as HTMLTableCellElement;
    expect(td.getAttribute("colspan")).toBe("2");
  });

  test("role and aria-*/data-* pass through", async () => {
    const h = await render(`store busy = true
replace layout main {
  button "Save" #aria_busy={busy}
  box #role="status" #data_testid="live"
}
`);
    const btn = h.overlay.querySelector("button") as HTMLElement;
    expect(btn.getAttribute("aria-busy")).toBe("true");
    const box = h.overlay.querySelector('[role="status"]') as HTMLElement;
    expect(box).toBeTruthy();
    expect(box.getAttribute("data-testid")).toBe("live");
  });

  test("styling props still go to style, not attributes", async () => {
    const h = await render(`replace layout main {
  box #padding=16 #background_color="slate30"
}
`);
    const box = h.overlay.querySelector(".box") as HTMLElement;
    expect(box.getAttribute("style") ?? "").toContain("padding");
    expect(box.hasAttribute("padding")).toBe(false);
  });

  test("progress renders as a native <progress> with value/max", async () => {
    const h = await render(`store done = 40
replace layout main {
  progress #value={done} #max=100
}
`);
    const p = h.overlay.querySelector("progress") as HTMLProgressElement;
    expect(p).toBeTruthy();
    expect(p.getAttribute("max")).toBe("100");
    expect(p.value).toBe(40);
  });
});

describe("props the validator accepts actually reach the DOM", () => {
  test("minlength/spellcheck/size land as attributes, not as style", async () => {
    const h = await render(`replace layout main {
  input #maxlength=10 #minlength=3 #spellcheck="false" #size=20
}
`);
    const input = h.overlay.querySelector("input") as HTMLInputElement;
    expect(input.getAttribute("maxlength")).toBe("10");
    expect(input.getAttribute("minlength")).toBe("3");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("size")).toBe("20");
    expect(input.getAttribute("style") ?? "").toBe("");
  });

  test("an enumerated attribute keeps its explicit false", async () => {
    const h = await render(`store off = false
replace layout main {
  box #draggable={off} #spellcheck={off}
}
`);
    const box = h.overlay.querySelector(".box") as HTMLElement;
    expect(box.getAttribute("draggable")).toBe("false");
    expect(box.getAttribute("spellcheck")).toBe("false");
  });

  test("`#translate` moves the element instead of writing an attribute", async () => {
    const h = await render(`replace layout main {
  box "x" #translate="40px 0"
}
`);
    const box = h.overlay.querySelector(".box") as HTMLElement;
    expect(box.hasAttribute("translate")).toBe(false);
    expect(box.style.translate).toBe("40px 0px");
  });
});

describe("an inline custom property reaches the element", () => {
  test("`#__my_var` becomes a real custom property", async () => {
    const h = await render(`replace layout main {
  box #__my_var=4 #gap=12 #background_color=red {
    text "x"
  }
}
`);
    const box = h.overlay.querySelector(".box") as HTMLElement;
    expect(box.style.getPropertyValue("--my-var")).toBe("4");
    expect(box.style.getPropertyValue("gap")).toBe("12px");
    expect(box.style.getPropertyValue("background-color")).toContain("red");
  });
});
