import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const shown = async (source: string): Promise<UIHarness> => {
  const h = createHarness(source, 0, { reactive: true });
  await h.ready;
  return h;
};

const BUILTIN_MARKS = ["■", "▼"];

const texts = (h: UIHarness): string[] =>
  h
    .snapshotFiltered("ui/create")
    .map((m: any) => m.params?.content?.text)
    .filter((text): text is string => typeof text === "string" && text !== "" && !BUILTIN_MARKS.includes(text));

const errors = (h: UIHarness): string[] =>
  (h.messages as any[]).filter(({ method }) => method === "game/runtimeError").map(({ params }) => String(params?.message));

const TAG = `component tag(name) {
  text "name: {name}"
}
`;

describe("quoted text on a component's use is its first argument (I-3608)", () => {
  test.each(['tag "Mia"', 'tag("Mia")', 'tag.wide "Mia"', 'tag "{who}"', "tag(who)", 'tag "{first}{last}"'])("`%s`", async (use) => {
    const h = await shown(`store who = "Mia"
store first = "Mi"
store last = "a"
${TAG}
replace layout main {
  ${use}
}
`);
    expect(texts(h)).toEqual(["name: Mia"]);
    expect(errors(h)).toEqual([]);
  });

  test("its `{…}` are read where the use is written, not in the component", async () => {
    const h = await shown(`store name = "Story"
store others = {"Ada", "Bo"}
${TAG}
component holder(name) {
  tag "{name} inside"
}

replace layout main {
  tag "{name}"
  holder "Outer"
  for one in others do
    tag "{one}"
  end
}
`);
    expect(texts(h)).toEqual(["name: Story", "name: Outer inside", "name: Ada", "name: Bo"]);
  });

  test("it follows the values it reads", async () => {
    const h = await shown(`store count = 1
${TAG}
replace layout main {
  tag "{count} left"
  button "Add" @click={ count = count + 1 }
}
`);
    expect(texts(h)).toContain("name: 1 left");
    const button = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", button);
    await flushMicrotasks(20);
    expect(h.snapshotFiltered("ui/update").map((m: any) => m.params?.content?.text)).toContain("name: 2 left");
  });

  test("an argument in parentheses wins over it", async () => {
    const h = await shown(`${TAG}
replace layout main {
  tag("Given") "Written"
}
`);
    expect(texts(h)).toEqual(["name: Given"]);
  });
});

describe("a parameter the use gives nothing for (I-3608)", () => {
  test("is false in an `if`, an `elseif` and a `not`, without an error", async () => {
    const h = await shown(`component tag(name, note) {
  if name then
    text "named"
  elseif not note then
    text "neither"
  else
    text "noted"
  end
}

replace layout main {
  tag
  tag "a"
  tag(nil, "b")
}
`);
    expect(texts(h)).toEqual(["neither", "named", "noted"]);
    expect(errors(h)).toEqual([]);
  });

  test("is still an error in the text that shows it", async () => {
    const h = await shown(`component tag(name) {
  text "name: {name}"
}

replace layout main {
  tag
}
`);
    expect(texts(h)).toEqual(["name: "]);
    expect(errors(h)).toEqual([expect.stringContaining("`name` has no value")]);
  });
});
