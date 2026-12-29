import { describe, expect, test, vi } from "vitest";
import { DisplayTargetMarks } from "../../src/game/modules/ui/tree/DisplayTargetMarks";
import { elementParts } from "./harness/elementParts";

function marksOf() {
  const { tree, root, add, enqueue, taken } = elementParts();
  const now = { replaying: false };
  const marks = new DisplayTargetMarks(tree, { addToBatch: enqueue as never }, {
    replaying: () => now.replaying,
    breakpoints: () => ({ sm: 400 }),
  });
  const marked = () => {
    marks.markDisplayTargets();
    return taken().map(([, params]) => {
      const { element, attributes, breakpoints } = params as { element: string; attributes: Record<string, string | null>; breakpoints: object };
      expect(breakpoints).toEqual({ sm: 400 });
      return [element, attributes["data-display-target"]];
    });
  };
  return { tree, root, add, marks, now, marked };
}

describe("the display-target marks", () => {
  test("go on the element a line is written to, each with its target, and only when they change", () => {
    const { tree, root, add, marks, marked } = marksOf();
    const box = add(root, "backdrop");
    const both = add(root, "speakername speakerparen");
    const portrait = add(root, "portrait");
    const plain = add(root, "panel");
    marks.noteChanged(plain);
    expect(marked()).toEqual([]);
    marks.noteChanged(box);
    expect(marked()).toEqual([
      [box.id, "backdrop"],
      [both.id, "speakername speakerparen"],
      [portrait.id, "portrait"],
    ]);
    const search = vi.spyOn(tree, "displayTargetElements");
    expect(marked()).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    marks.noteChanged(box);
    expect(marked()).toEqual([]);
    expect(search).toHaveBeenCalled();
  });

  test("an element no line reaches any more loses its mark", () => {
    const { tree, root, add, marks, marked } = marksOf();
    const stream = add(root, "panel");
    const box = add(stream, "speakername");
    marks.noteChanged(box);
    expect(marked()).toEqual([[box.id, "speakername"]]);
    tree.noteStream(stream);
    marks.noteChanged(box);
    expect(marked()).toEqual([[box.id, null]]);
  });

  test("a change noted while the story replays is marked afterwards, and one with no screen is dropped", () => {
    const { tree, root, add, marks, now, marked } = marksOf();
    const box = add(root, "backdrop");
    now.replaying = true;
    marks.noteChanged(box);
    expect(marked()).toEqual([]);
    now.replaying = false;
    expect(marked()).toEqual([[box.id, "backdrop"]]);
    tree.root = undefined;
    marks.noteChanged(box);
    expect(marked()).toEqual([]);
    tree.root = root;
    const search = vi.spyOn(tree, "displayTargetElements");
    expect(marked()).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});
