import { describe, expect, test } from "vitest";
import { accept, completeAt } from "./braceCompletionHarness";

const inView = (head: string) => `layout main {\n  stage {\n    ${head}\n  }\n}\n`;

const labels = (source: string) => completeAt(source, undefined, "#").map((i) => i.label);

describe("variant and speaker completion on a view element (I-2898)", () => {
  test("# offers clear, variant and speaker", () => {
    expect(labels(inView("dialogue #|"))).toEqual(
      expect.arrayContaining(["clear", "variant", "speaker"]),
    );
  });

  test.each([
    ["dialogue #var|", "variant"],
    ["dialogue.bubble #var| { text }", "variant"],
    ["dialogue #spe|", "speaker"],
  ])("%s offers %s and accepting replaces only the typed text", (head, prop) => {
    const source = inView(head);
    const items = completeAt(source, undefined, "#");
    expect(items[0]?.label).toBe(prop);
    expect(items.every((i) => String(i.label).startsWith(prop.slice(0, 3)))).toBe(true);
    const result = accept(source, items[0]!);
    expect(result.text).toBe(source.replace(/#\w*\|/, `#${prop}`));
  });

  test.each([
    ["dialogue #var|iant=left { text }", "variant", "dialogue #variant=left { text }"],
    ["dialogue #sp|=bunny", "speaker", "dialogue #speaker=bunny"],
    ["dialogue #cl|ear { text }", "clear", "dialogue #clear { text }"],
  ])("accepting in %s replaces the whole prop name", (head, prop, expected) => {
    const source = inView(head);
    const item = completeAt(source, undefined, "#").find((i) => i.label === prop);
    expect(item).toBeDefined();
    expect(accept(source, item!).text).toBe(inView(expected));
  });

  test("outside a view neither is offered", () => {
    const found = labels("component card {\n  dialogue #|\n}\n");
    expect(found).not.toContain("variant");
    expect(found).not.toContain("speaker");
  });

  test("inside a value context neither is offered", () => {
    const found = labels(inView('dialogue { text = "a #|" }'));
    expect(found).not.toContain("variant");
    expect(found).not.toContain("speaker");
  });
});
