import { describe, expect, test } from "vitest";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";

const run = async (store: string, expr: string) => {
  const h = createHarness(
    `${store}

layout main {
  text "shown: {${expr}}"
}

scene start
  {${expr}}
end
`,
    0,
    { reactive: true },
  );
  await h.ready;
  const written: string[] = [];
  let beat = h.nextBeat();
  while (beat) {
    for (const e of Object.values(beat.text ?? {}).flat() as any[]) {
      written.push(e?.text ?? "");
    }
    await h.display(beat, true);
    await flushMicrotasks(10);
    beat = h.nextBeat();
  }
  const spans = flattenMessages(h.messages)
    .filter((m: any) => typeof m.params?.content?.text === "string")
    .map((m: any) => m.params.content.text as string)
    .filter((t) => t.startsWith("shown: "));
  return { h, layout: spans.at(-1), story: written.join("").trim() };
};

describe("a layout that interpolates a table shows the text a story line shows", () => {
  for (const [label, store, expected] of [
    ["a table", `store hero = { name = "Ada" }`, "{name = Ada}"],
    [
      "a nested table",
      `store hero = { name = "Ada", stats = { hp = 3, alive = true } }`,
      "{name = Ada, stats = {hp = 3, alive = true}}",
    ],
    ["an empty table", `store hero = {}`, "{}"],
  ] as const) {
    test(label, async () => {
      const { layout, story } = await run(store, "hero");
      expect(story).toBe(expected);
      expect(layout).toBe(`shown: ${expected}`);
    });
  }

  test("a function shows as function, alone and inside a table", async () => {
    const h = createHarness(
      `function greet()
  return "hi"
end
store hero = { name = "Ada", greet = greet }

layout main {
  text "shown: {hero}"
  text "alone: {greet}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = flattenMessages(h.messages)
      .map((m: any) => m.params?.content?.text)
      .filter((t: unknown): t is string => typeof t === "string");
    expect(texts.filter((t) => t.startsWith("shown: ")).at(-1)).toBe(
      "shown: {name = Ada, greet = function}",
    );
    expect(texts.filter((t) => t.startsWith("alone: ")).at(-1)).toBe("alone: function");
  });

  test("an attribute bound to a table or a function shows the same text", async () => {
    const h = createHarness(
      `function greet()
  return "hi"
end
store hero = { name = "Ada", greet = greet }

layout main {
  text "a" #aria-label={hero}
  text "b" #aria-label={greet}
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const labels = flattenMessages(h.messages)
      .map((m: any) => m.params?.attributes?.["aria-label"])
      .filter((t: unknown) => typeof t === "string");
    expect(labels).toContain("{name = Ada, greet = function}");
    expect(labels).toContain("function");
  });

  test("a change inside a table updates an attribute bound to it", async () => {
    const h = createHarness(
      `store hero = { stats = { hp = 3 } }
function hurt()
  hero.stats.hp = 2
end

layout main {
  text "a" #aria-label={hero}
  button "Hurt" @click=hurt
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
    await flushMicrotasks(10);
    const updated = h
      .snapshotFiltered("ui/update")
      .map((m: any) => m.params?.attributes?.["aria-label"])
      .filter((t: unknown) => typeof t === "string");
    expect(updated.at(-1)).toBe("{stats = {hp = 2}}");
  });

  test("a table that contains itself shows its inner reference as {...}", async () => {
    const h = createHarness(
      `store hero = { name = "Ada" }
function link()
  hero.self = hero
end

layout main {
  text "shown: {hero}"
  button "Link" @click=link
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
    await flushMicrotasks(10);
    const updated = h
      .snapshotFiltered("ui/update")
      .map((m: any) => m.params?.content?.text)
      .filter((t: unknown) => typeof t === "string" && t.startsWith("shown: "));
    expect(updated.at(-1)).toBe("shown: {name = Ada, self = {...}}");
  });

  test("a label-defaulted option value tracks a table in mixed content", async () => {
    const h = createHarness(
      `store hero = { name = "Ada" }
store choice = ""
function rename()
  hero.name = "Bea"
end

layout form {
  dropdown #value={choice} {
    option "Hero: {hero}"
  }
  button "Rename" @click=rename
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const created = h
      .snapshotFiltered("ui/create")
      .find((m: any) => m.params?.type === "option") as any;
    expect(created?.params?.attributes?.value).toBe("Hero: {name = Ada}");
    const buttonId = h.observedElementIds().at(-1);
    expect(buttonId).toBeTruthy();
    h.reset();
    h.emitEvent("click", buttonId!);
    await flushMicrotasks(10);
    const valueUpdate = h
      .snapshotFiltered("ui/update")
      .find((m: any) => m.params?.attributes?.value === "Hero: {name = Bea}");
    expect(valueUpdate).toBeTruthy();
  });

  test("a change inside the table updates the layout text", async () => {
    const h = createHarness(
      `store hero = { stats = { hp = 3 } }
function hurt()
  hero.stats.hp = 2
end

layout main {
  text "shown: {hero}"
  button "Hurt" @click=hurt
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
    await flushMicrotasks(10);
    const updated = h
      .snapshotFiltered("ui/update")
      .map((m: any) => m.params?.content?.text)
      .filter((t: unknown) => typeof t === "string" && t.startsWith("shown: "));
    expect(updated.at(-1)).toBe("shown: {stats = {hp = 2}}");
  });
});
