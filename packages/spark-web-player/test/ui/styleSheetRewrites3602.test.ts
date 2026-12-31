import { afterEach, describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const story = (line: string, color: string) => `override style.button {
  background_color = "${color}"
}

replace layout main {
  button "Go"
}

scene start
  ${line}
end
`;

const LINE = 9;

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
});

async function shown() {
  const h = createDOMHarness(story("Hello.", "red"), LINE, { autoOpenAll: true });
  dispose = () => h.dispose();
  await h.ready;
  await flushMicrotasks();
  const written = () => {
    const sheets = [...h.overlay.querySelectorAll("style")];
    const holding = (text: string) => {
      const sheet = sheets.find(({ textContent }) => textContent!.includes(text));
      expect(sheet, text).toBeDefined();
      return sheet!.firstChild!;
    };
    return { builtin: holding("[data-layout-root]"), authored: holding("#game#game") };
  };
  return { h, written };
}

describe("the two style sheets while a script is edited (#3602)", () => {
  test("an edit to story text writes neither", async () => {
    const { h, written } = await shown();
    const before = written();
    await h.edit(story("Hello again.", "red"), LINE);
    await flushMicrotasks();
    expect(h.overlay.textContent).toContain("again");
    const after = written();
    expect(after.builtin).toBe(before.builtin);
    expect(after.authored).toBe(before.authored);
  });

  test("an edit to an author's style writes the author's alone", async () => {
    const { h, written } = await shown();
    const before = written();
    await h.edit(story("Hello.", "blue"), LINE);
    await flushMicrotasks();
    const after = written();
    expect(after.builtin).toBe(before.builtin);
    expect(after.authored).not.toBe(before.authored);
    expect(after.authored.textContent).toContain("blue");
  });
});
