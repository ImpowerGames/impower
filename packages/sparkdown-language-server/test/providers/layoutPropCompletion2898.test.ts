import { describe, expect, test } from "vitest";
import { accept, completeAt } from "./braceCompletionHarness";

const inLayout = (head: string) => `replace layout main {\n  playfield {\n    ${head}\n  }\n}\n`;

const labels = (source: string) => completeAt(source, undefined, "#").map((i) => i.label);

describe("variant and speaker completion on a layout element (I-2898)", () => {
  test("# offers clear, variant and speaker", () => {
    expect(labels(inLayout("content #kind=dialogue #|"))).toEqual(
      expect.arrayContaining(["clear", "variant", "speaker"]),
    );
  });

  test.each([
    ["content #kind=dialogue #var|", "variant"],
    ["content.bubble #kind=dialogue #var| { text }", "variant"],
    ["content #kind=dialogue #spe|", "speaker"],
  ])("%s offers %s and accepting replaces only the typed text", (head, prop) => {
    const source = inLayout(head);
    const items = completeAt(source, undefined, "#");
    expect(items[0]?.label).toBe(prop);
    expect(items.every((i) => String(i.label).startsWith(prop.slice(0, 3)))).toBe(true);
    const result = accept(source, items[0]!);
    expect(result.text).toBe(source.replace(/#\w*\|/, `#${prop}`));
  });

  test.each([
    ["content #kind=dialogue #var|iant=left { text }", "variant", "content #kind=dialogue #variant=left { text }"],
    ["content #kind=dialogue #sp|=bunny", "speaker", "content #kind=dialogue #speaker=bunny"],
    ["content #kind=dialogue #cl|ear { text }", "clear", "content #kind=dialogue #clear { text }"],
  ])("accepting in %s replaces the whole prop name", (head, prop, expected) => {
    const source = inLayout(head);
    const item = completeAt(source, undefined, "#").find((i) => i.label === prop);
    expect(item).toBeDefined();
    expect(accept(source, item!).text).toBe(inLayout(expected));
  });

  test("outside a layout neither is offered", () => {
    const found = labels("replace component card {\n  content #kind=dialogue #|\n}\n");
    expect(found).not.toContain("variant");
    expect(found).not.toContain("speaker");
  });

  test("inside a value context neither is offered", () => {
    const found = labels(inLayout('content #kind=dialogue { text = "a #|" }'));
    expect(found).not.toContain("variant");
    expect(found).not.toContain("speaker");
  });
});
