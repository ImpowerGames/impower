import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const source = (keys: string) => `define style.span {
  padding = "4px"
}

define style.box as span {
${keys}  color = "red"
}

replace layout main {
  box {
    content #kind=action {
      text
    }
  }
}

scene start
  Hello there.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" &&
    Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const play = async (keys: string) => {
  const harness = createHarness(source(keys));
  await harness.ready;
  let beat = harness.nextBeat();
  while (beat) {
    await harness.display(beat, true);
    await flushMicrotasks();
    beat = harness.nextBeat();
  }
  const stylesEl = harness
    .snapshotFiltered("ui/create")
    .find((m: any) => m.params?.name === "style-styles") as any;
  const written = wire(harness.messages)
    .filter((m: any) => m?.method === "ui/write-text")
    .map((m: any) =>
      (m.params?.instructions ?? []).map((e: any) => e.text ?? "").join(""),
    );
  return { styles: stylesEl?.params?.content?.styles, written };
};

describe("a style whose keys share a Lua metamethod's name", () => {
  test("plays a line and resolves its own and its parent's properties as without them", async () => {
    const plain = await play("");
    const named = await play('  __index = 1\n  __mode = "k"\n');
    expect(plain.written.join("\n")).toContain("Hello there.");
    expect(named.written.join("\n")).toContain("Hello there.");
    const card = Object.entries(named.styles.box);
    const metamethodKeys = card.filter(([key]) => /^(?:__|--)(?:index|mode)$/.test(key));
    expect(metamethodKeys.map(([key]) => key.slice(2)).sort()).toEqual(["index", "mode"]);
    expect(metamethodKeys.map(([, value]) => String(value)).sort()).toEqual(["1", "k"]);
    expect(
      Object.fromEntries(card.filter(([key]) => !/^(?:__|--)(?:index|mode)$/.test(key))),
    ).toEqual(plain.styles.box);
    expect(named.styles.span).toEqual(plain.styles.span);
  });
});
