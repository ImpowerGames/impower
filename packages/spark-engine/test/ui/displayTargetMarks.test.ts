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
    const box = add(root, "dialogue");
    const both = add(root, "title heading");
    const choice = add(root, "choice 0");
    const plain = add(root, "panel");
    marks.noteChanged(plain);
    expect(marked()).toEqual([]);
    marks.noteChanged(box);
    expect(marked()).toEqual([
      [box.id, "dialogue"],
      [both.id, "title heading"],
      [choice.id, "choice"],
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
    const box = add(stream, "dialogue");
    marks.noteChanged(box);
    expect(marked()).toEqual([[box.id, "dialogue"]]);
    tree.noteStream(stream);
    marks.noteChanged(box);
    expect(marked()).toEqual([[box.id, null]]);
  });

  test("a change noted while the story replays is marked afterwards, and one with no screen is dropped", () => {
    const { tree, root, add, marks, now, marked } = marksOf();
    const box = add(root, "action");
    now.replaying = true;
    marks.noteChanged(box);
    expect(marked()).toEqual([]);
    now.replaying = false;
    expect(marked()).toEqual([[box.id, "action"]]);
    tree.root = undefined;
    marks.noteChanged(box);
    expect(marked()).toEqual([]);
    tree.root = root;
    const search = vi.spyOn(tree, "displayTargetElements");
    expect(marked()).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});
