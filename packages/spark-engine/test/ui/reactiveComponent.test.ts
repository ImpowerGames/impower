import { describe, expect, test } from "vitest";
import { createHarness, type UIHarness } from "./harness/uiTestHarness";
import { callInStory } from "../harness/gameUnderTest";

const spanTexts = (msgs: unknown[]): unknown[] =>
  msgs
    .filter((m: any) => m.params?.type === "span")
    .map((m: any) => m.params?.content?.text);

const run = (h: UIHarness, fn: string): void => {
  callInStory(h.game, fn);
};
const refresh = (h: UIHarness): void =>
  (h.game.module.ui as any).refreshLayouts();

describe("reactive components (C1)", () => {
  test("a component renders its body with a literal arg bound to its param", async () => {
    const h = createHarness(
      `component greeting(who) {
  text "Hi {who}"
}
replace layout main {
  greeting("World")
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(spanTexts(h.snapshotFiltered("ui/create"))).toContain("Hi World");
  });

  test("a component with two params binds them positionally", async () => {
    const h = createHarness(
      `component stat_row(label, value) {
  text "{label}: {value}"
}
replace layout main {
  stat_row("HP", 100)
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(spanTexts(h.snapshotFiltered("ui/create"))).toContain("HP: 100");
  });

  test("default slot projects the caller's children", async () => {
    const h = createHarness(
      `replace component card(title) {
  box {
    text "{title}"
    slot
  }
}
replace layout main {
  card("Inventory") {
    text "body content"
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = spanTexts(h.snapshotFiltered("ui/create"));
    expect(texts).toEqual(
      expect.arrayContaining(["Inventory", "body content"]),
    );
  });

  test("named slot projects a matching `fill`", async () => {
    const h = createHarness(
      `component panel {
  box {
    slot
    slot footer
  }
}
replace layout main {
  panel {
    text "main body"
    fill footer {
      text "footer body"
    }
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = spanTexts(h.snapshotFiltered("ui/create"));
    expect(texts).toEqual(
      expect.arrayContaining(["main body", "footer body"]),
    );
  });

  test("a reactive arg updates the body binding on refresh", async () => {
    const h = createHarness(
      `store score = 0
function inc()
  score = score + 1
end
replace component badge(n) {
  text "score: {n}"
}
replace layout main {
  badge(score)
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(spanTexts(h.snapshotFiltered("ui/create"))).toContain("score: 0");

    h.reset();
    run(h, "inc");
    refresh(h);
    const update = h
      .snapshotFiltered("ui/update")
      .find((m: any) => m.params?.content?.text === "score: 1");
    expect(update).toBeTruthy();
  });

  test("a component called inside a `for` receives the loop var as an arg", async () => {
    const h = createHarness(
      `store items = {"a", "b"}
component row_item(x) {
  text "item: {x}"
}
replace layout main {
  for it in items do
    row_item(it)
  end
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = spanTexts(h.snapshotFiltered("ui/create"));
    expect(texts).toEqual(expect.arrayContaining(["item: a", "item: b"]));
  });

  test("an interpolated quoted-string arg renders + reacts", async () => {
    const h = createHarness(
      `store score = 0
function inc()
  score = score + 1
end
replace component card(title) {
  text "{title}"
}
replace layout main {
  card("Score is {score}")
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(spanTexts(h.snapshotFiltered("ui/create"))).toContain("Score is 0");

    h.reset();
    run(h, "inc");
    refresh(h);
    const upd = h
      .snapshotFiltered("ui/update")
      .find((m: any) => m.params?.content?.text === "Score is 1");
    expect(upd).toBeTruthy();
  });
});
