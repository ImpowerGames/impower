import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

async function render(src: string, opts: any = { autoOpenAll: true }) {
  const h = createDOMHarness(src, 0, opts);
  await h.ready;
  await flushMicrotasks(20);
  return h;
}

describe("attributes are removable across a live-preview edit", () => {
  test("editing `#disabled=true` to `false` re-enables the control", async () => {
    const h = await render(`replace layout main {
  button "Save" #disabled=true
}
`);
    const before = h.overlay.querySelector("button") as HTMLButtonElement;
    expect(before.hasAttribute("disabled")).toBe(true);

    await h.rerender(`replace layout main {
  button "Save" #disabled=false
}
`);
    const after = h.overlay.querySelector("button") as HTMLButtonElement;
    expect(after).toBe(before);
    expect(after.hasAttribute("disabled")).toBe(false);
  });

  test("deleting the only attribute clears it from the reused node", async () => {
    const h = await render(`replace layout main {
  link "Docs" #href="/docs"
}
`);
    const before = h.overlay.querySelector("a") as HTMLAnchorElement;
    expect(before.getAttribute("href")).toBe("/docs");

    await h.rerender(`replace layout main {
  link "Docs"
}
`);
    const after = h.overlay.querySelector("a") as HTMLAnchorElement;
    expect(after).toBe(before);
    expect(after.hasAttribute("href")).toBe(false);
  });
});

describe("an authored #id does not destroy its own element", () => {
  test("an input with #id survives the next render", async () => {
    const src = `replace layout main {
  input #id="name_field"
}
`;
    const h = await render(src);
    const before = h.overlay.querySelector("input") as HTMLInputElement;
    expect(before).toBeTruthy();
    expect(before.id).toBe("name_field");

    await h.rerender(src);
    const after = h.overlay.querySelector("input") as HTMLInputElement;
    expect(after).toBeTruthy();
    expect(after).toBe(before);
    expect(after.id).toBe("name_field");
  });

  test("a label's #for still resolves to the input it names", async () => {
    const h = await render(`replace layout main {
  label "Name" #for="name_field"
  input #id="name_field"
}
`);
    const label = h.overlay.querySelector("label") as HTMLLabelElement;
    expect(label.getAttribute("for")).toBe("name_field");
    expect(h.overlay.querySelector("#name_field")?.tagName).toBe("INPUT");
  });

  test("unauthored elements omit the DOM id attribute", async () => {
    const h = await render(`replace layout main {
  input
}
`);
    const input = h.overlay.querySelector("input") as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.hasAttribute("id")).toBe(false);
    expect(input.id).toBe("");
    expect((input as any).__sdId).toBeTruthy();
  });

  test("removing an authored #id removes the DOM id attribute", async () => {
    const h = await render(`replace layout main {
  input #id="name_field"
}
`);
    const before = h.overlay.querySelector("input") as HTMLInputElement;
    const sdId = (before as any).__sdId;

    await h.rerender(`replace layout main {
  input
}
`);
    const after = h.overlay.querySelector("input") as HTMLInputElement;
    expect(after).toBe(before);
    expect(after.hasAttribute("id")).toBe(false);
    expect(after.id).toBe("");
    expect((after as any).__sdId).toBe(sdId);
  });
});

describe("#value is not clamped by the props authored after it", () => {
  test("`#value` before `#max` keeps its value", async () => {
    const h = await render(
      `store volume = 150
replace layout main {
  slider #value={volume} #min=0 #max=200
}
`,
      { reactive: true },
    );
    const slider = h.overlay.querySelector(
      "input[type=range]",
    ) as HTMLInputElement;
    expect(slider).toBeTruthy();
    expect(slider.value).toBe("150");
  });

  test("the reordered spelling agrees with it", async () => {
    const h = await render(
      `store volume = 150
replace layout main {
  slider #min=0 #max=200 #value={volume}
}
`,
      { reactive: true },
    );
    const slider = h.overlay.querySelector(
      "input[type=range]",
    ) as HTMLInputElement;
    expect(slider.value).toBe("150");
  });
});
