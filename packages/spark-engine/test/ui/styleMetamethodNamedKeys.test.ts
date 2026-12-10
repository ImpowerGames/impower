import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const source = (keys: string) => `style base {
  padding = 4px
}

style card as base {
${keys}  color = red
}

layout main {
  textbox {
    card {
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
    (m?.method === "ui/batch" || m?.method === "ui/beat") &&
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
  const written = JSON.stringify(
    wire(harness.messages).filter((m: any) => m?.method === "ui/write-text"),
  );
  return { styles: stylesEl?.params?.content?.styles, written };
};

describe("a style whose keys share a Lua metamethod's name", () => {
  test("plays a line and resolves its own and its parent's properties as without them", async () => {
    const plain = await play("");
    const named = await play("  __index = 1\n  __mode = k\n");
    expect(plain.written).toContain("Hello there.");
    expect(named.written).toContain("Hello there.");
    const { __index, __mode, ...rest } = named.styles.card;
    expect(__index).toBe(1);
    expect(__mode).toBe("k");
    expect(rest).toEqual(plain.styles.card);
    expect(named.styles.base).toEqual(plain.styles.base);
  });
});
