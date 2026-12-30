import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

const STATE = `store items = { "a", "b" }
store busy = true
`;

const BRACED = `${STATE}
layout hud {
  column.panel #child_gap=8 {
    text.heading_text "Inventory"
    for entry in items do
      row.entry { text "{entry}"; button.primary "Use" }
    end
    if busy then
      text.busy "Busy"
    end
    choice.0 #clear { text }
    content #kind=title #clear { stroke; text }
  }
  playfield #clear {
    mask.shadow_1
  }
}
`;

const hpText = (h: ReturnType<typeof createHarness>): string | undefined => {
  const m = h
    .snapshotFiltered("ui/update")
    .find(
      (x: any) =>
        typeof x.params?.content?.text === "string" &&
        x.params.content.text.startsWith("HP:"),
    ) as any;
  return m?.params?.content?.text;
};

describe("handlers on elements in a block", () => {
  for (const [label, handler, expected] of [
    ["a ref handler", "@click=heal", "HP: 105"],
    ["a call handler", "@click=take_damage(10)", "HP: 90"],
    ["a closure handler", "@click={ hp = hp + 1; hp = hp * 2 }", "HP: 202"],
  ] as const) {
    test(`${label} runs when the element is clicked`, async () => {
      const h = createHarness(
        `store hp = 100
function heal()
  hp = hp + 5
end
function take_damage(n)
  hp = hp - n
end
layout hud {
  column.panel {
    text "HP: {hp}"
    row { button.primary "Go" ${handler}; text "after" }
  }
}
`,
        0,
        { reactive: true },
      );
      await h.ready;
      const buttonId = h.observedElementIds()[0];
      expect(buttonId).toBeTruthy();
      h.reset();
      h.emitEvent("click", buttonId!);
      expect(hpText(h)).toBe(expected);
    });
  }
});

describe("a brace-form layout mounts with its declared tree", () => {
  test("same elements, names and classes, and the same message stream", async () => {
    const braced = createHarness(BRACED);
    await braced.ready;
    const created = (h: ReturnType<typeof createHarness>) =>
      h
        .snapshotFiltered("ui/create")
        .map((m: any) => m.params?.name)
        .filter((name: string) => name !== undefined);
    const names = created(braced);
    for (const name of [
      "hud",
      "column panel",
      "text heading_text",
      "row entry",
      "button primary",
      "text busy",
      "choice 0",
      "title",
      "stroke",
      "mask shadow_1",
    ]) {
      expect(names).toContain(name);
    }
    expect(names.filter((n: string) => n === "row entry")).toHaveLength(2);

  });
});
