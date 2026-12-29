import { describe, expect, test } from "vitest";
import type { UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { ScreenElements } from "../../src/game/modules/ui/tree/ScreenElements";
import type { ElementState } from "../../src/game/modules/ui/types/ElementState";
import { elementParts } from "./harness/elementParts";

const BREAKPOINTS = { sm: 400 };

function screenOf() {
  const { tree, root, add, enqueue, taken, names } = elementParts();
  const state: UIState = {};
  const now = {
    restored: false,
    refreshing: false,
    siblings: false,
    styled: new Set<string>(),
    background: "url(sky)",
    src: "sky.png" as string | undefined,
  };
  const log: unknown[][] = [];
  const elements = new ScreenElements(
    {
      store: { state },
      tree,
      pictures: {
        withPictureLooks: (work: () => unknown) => {
          log.push(["looks"]);
          return work();
        },
        getBackgroundImageFromValue: (value: unknown) => (now.background ? `${now.background}/${value}` : ""),
        getImageSrcsFromValue: (value: unknown) => (now.src ? [`${value}-${now.src}`] : []),
      } as never,
      styleImages: {
        markStyleImage: (el) => now.styled.has(el.name),
        styleMatchesSiblings: () => now.siblings,
        remarkStyleImages: (list) => void log.push(["remark", ...names(list)]),
      },
      composer: { enqueue: enqueue as never, noteUpdated: (el) => void log.push(["updated", el.id]) },
      timeline: {
        noteLayoutStyle: (style) => void log.push(["style", style]),
        dropExits: (gone) => void log.push(["exits", ...names([root, ...root.children].filter(gone))]),
      },
      reconciler: {
        elementsGone: (gone) => void log.push(["gone", ...names([...gone])]),
        get refreshing() {
          return now.refreshing;
        },
      },
      showing: {
        noteContent: (el, holds) => void log.push(["content", el.id, holds]),
        noteDisplay: () => {},
        noteElementShowing: (el, given) => void log.push(["showing", el.id, given?.content]),
      },
      displayTargets: { noteChanged: (el) => void log.push(["target", el.id]) },
    },
    { breakpoints: () => BREAKPOINTS, restored: () => now.restored },
  );
  const logged = (...kinds: string[]) => log.splice(0).filter(([kind]) => kinds.includes(kind as string));
  return { elements, tree, root, add, taken, names, state, now, logged };
}

describe("creating an element", () => {
  test("asks the page for it under an id made of its parent's id, its name and its number", () => {
    const { elements, tree, root, taken, now, logged } = screenOf();
    const box = elements.createElement(root, {
      name: " big box!",
      type: "span",
      content: { text: "Hi" },
      style: { opacity: "1" },
      attributes: { hidden: "" },
    });
    const plain = elements.createElement(root);
    const second = elements.createElement(root);
    const [symbols, blank] = [elements.createElement(root, { name: "?" }), elements.createElement(root, { name: " " })];
    expect([box.id, plain.id, second.id, symbols!.id, blank!.id]).toEqual(["e-big_box_-0", "e-div-0", "e-div-1", "e-_-0", "e-el-0"]);
    expect(tree.findElementById(box.id)).toBe(box);
    expect(taken()[0]).toEqual([
      "ui/create",
      {
        parent: "e",
        element: "e-big_box_-0",
        type: "span",
        name: " big box!",
        content: { text: "Hi" },
        style: { opacity: "1" },
        attributes: { hidden: "" },
        breakpoints: BREAKPOINTS,
      },
    ]);
    expect(logged("style", "showing", "target").slice(0, 3)).toEqual([
      ["style", { opacity: "1" }],
      ["showing", box.id, { text: "Hi" }],
      ["target", box.id],
    ]);
    expect(tree.screenEdits).toBe(5);
    now.styled.add("box");
    elements.createElement(root, { name: "box", attributes: { title: "a" } });
    expect(taken().at(-1)![1]).toMatchObject({ attributes: { title: "a", "data-style-image": "" } });
  });

  test("puts it before a sibling, and marks the siblings after it again when a style matches by place", () => {
    const { elements, root, taken, names, now, logged } = screenOf();
    const first = elements.createElement(root, { name: "a" });
    const last = elements.createElement(root, { name: "b" });
    taken();
    const middle = elements.createElement(root, { name: "c" }, last);
    expect(names(root.children)).toEqual([first.id, middle.id, last.id]);
    expect(taken()[0]![1]).toMatchObject({ before: last.id });
    expect(logged("remark")).toEqual([]);
    now.siblings = true;
    elements.createElement(root, { name: "d" }, middle);
    expect(logged("remark")).toEqual([["remark", middle.id, last.id]]);
    elements.createElement(root, { name: "e" });
    expect(logged("remark")).toEqual([]);
  });

  test("an element with no parent is the new root", () => {
    const { elements, tree, taken } = screenOf();
    const root = elements.createElement(null, { style: { inset: "0" } });
    expect(root.id).toBe("e");
    expect(tree.root).toBe(root);
    expect(taken()[0]![1]).toMatchObject({ parent: null, element: "e", name: "", type: "div" });
  });
});

describe("creating a picture", () => {
  test("draws the last picture on top and holds the first source, with the looks collected together", () => {
    const { elements, root, taken, logged } = screenOf();
    const picture = elements.createImage(root, ["sky", "sea"], "background_image", { style: { opacity: "0.5" } });
    expect(logged("looks", "content")).toEqual([["looks"], ["content", picture.id, true]]);
    expect(taken().map(([, params]) => params)).toMatchObject([
      {
        name: "instance",
        type: "span",
        style: { opacity: "0.5", background_image: "url(sky)/sea, url(sky)/sky" },
      },
      { parent: picture.id, name: "object", type: "img", attributes: { src: "sky-sky.png" } },
    ]);
  });

  test("one with nothing to draw holds no content and no source, and an empty mask hides everything", () => {
    const { elements, root, taken, now, logged } = screenOf();
    now.background = "";
    now.src = undefined;
    elements.createImage(root, ["none"], "background_image");
    expect(logged("content")).toEqual([]);
    elements.createImage(root, ["none"], "mask_image");
    const styles = taken().map(([, params]) => (params as ElementState).style);
    expect(styles).toHaveLength(2);
    expect(styles[0]).toEqual({ background_image: "" });
    expect(styles[1]!["mask_image"]).not.toBe("");
  });
});

describe("removing an element", () => {
  const listening = () => {
    const screen = screenOf();
    const { add, root, tree, state } = screen;
    const before = add(root, "a");
    const box = add(root, "box");
    const button = add(box, "button");
    const inner = add(button, "text");
    const after = add(root, "b");
    tree.listen("click", button.id, () => {});
    tree.listen("click", after.id, () => {});
    tree.listen("input", inner.id, () => {});
    state.styleImage = { [box.id]: { wrote: "a" }, [inner.id]: { wrote: "b" }, [after.id]: { wrote: "c" } };
    return { ...screen, before, box, button, inner, after };
  };

  test("drops the listeners of everything inside, then the records, then the element, and tells the page in that order", () => {
    const { elements, tree, root, taken, names, state, logged, before, box, button, inner, after } = listening();
    elements.destroyElement(box);
    expect(logged("target", "gone", "exits", "remark")).toEqual([
      ["target", box.id],
      ["target", button.id],
      ["target", inner.id],
      ["gone", box.id, button.id, inner.id],
      ["exits", box.id],
    ]);
    expect(taken()).toEqual([
      ["ui/unobserve", { element: button.id, event: "click" }],
      ["ui/unobserve", { element: inner.id, event: "input" }],
      ["ui/destroy", { element: box.id }],
    ]);
    expect(state.styleImage).toEqual({ [after.id]: { wrote: "c" } });
    expect(names(root.children)).toEqual([before.id, after.id]);
    expect(tree.listensOn(button.id)).toBe(false);
    expect(tree.listensOn(inner.id)).toBe(false);
    expect(tree.listensOn(after.id)).toBe(true);
    expect(tree.screenEdits).toBe(1);
    expect(tree.root).toBe(root);
  });

  test("one that had already left the screen is marked so in every message", () => {
    const { elements, taken, box, button, inner } = listening();
    elements.destroyElement(box, true);
    expect(taken()).toEqual([
      ["ui/unobserve", { element: button.id, event: "click", retired: true }],
      ["ui/unobserve", { element: inner.id, event: "input", retired: true }],
      ["ui/destroy", { element: box.id, retired: true }],
    ]);
  });

  test("marks the siblings that stood after it again when a style matches by place", () => {
    const { elements, now, logged, box, after, root } = listening();
    now.siblings = true;
    elements.destroyElement(box);
    expect(logged("remark")).toEqual([["remark", after.id]]);
    elements.destroyElement(root);
    expect(logged("remark")).toEqual([]);
  });

  test("the root goes too, with no records to clear", () => {
    const { elements, tree, taken, root } = screenOf();
    elements.destroyElement(root);
    expect(tree.root).toBeUndefined();
    expect(taken()).toEqual([["ui/destroy", { element: "e" }]]);
  });
});

describe("moving an element", () => {
  test("says which sibling it now stands before, and stays silent when it stands there already", () => {
    const { elements, tree, root, add, taken, names, now, logged } = screenOf();
    const [a, b, c] = [add(root, "a"), add(root, "b"), add(root, "c")];
    elements.moveElement(c, a);
    expect(names(root.children)).toEqual([c.id, a.id, b.id]);
    expect(taken()).toEqual([["ui/move", { element: c.id, before: a.id }]]);
    elements.moveElement(a, b);
    elements.moveElement(b, null);
    elements.moveElement(root, null);
    expect(taken()).toEqual([]);
    expect(tree.screenEdits).toBe(1);
    expect(logged("remark")).toEqual([]);
    now.siblings = true;
    elements.moveElement(b, null, true);
    expect(taken()).toEqual([["ui/move", { element: b.id, before: null }]]);
    expect(logged("remark")).toEqual([["remark", c.id, a.id, b.id]]);
    expect(tree.screenEdits).toBe(2);
  });
});

describe("updating an element", () => {
  test("sends the change with the breakpoints, and gives a removed class back its name", () => {
    const { elements, root, add, taken, logged } = screenOf();
    const box = add(root, "box");
    elements.updateElement(box, { content: { text: "Hi" }, style: { opacity: "1" }, attributes: { title: "a" } });
    elements.updateElement(box, { attributes: { class: null } });
    elements.updateElement(box, { attributes: { class: "red" } });
    expect(taken()).toEqual([
      ["ui/update", { element: box.id, content: { text: "Hi" }, style: { opacity: "1" }, attributes: { title: "a" }, breakpoints: BREAKPOINTS }],
      ["ui/update", { element: box.id, content: undefined, style: undefined, attributes: { class: "box" }, breakpoints: BREAKPOINTS }],
      ["ui/update", { element: box.id, content: undefined, style: undefined, attributes: { class: "red" }, breakpoints: BREAKPOINTS }],
    ]);
    expect(logged("style", "updated", "showing").slice(0, 3)).toEqual([
      ["style", { opacity: "1" }],
      ["updated", box.id],
      ["showing", box.id, { text: "Hi" }],
    ]);
  });

  test("counts as an edit once a screen is restored or while the layouts refresh", () => {
    const { elements, tree, root, now } = screenOf();
    elements.updateElement(root);
    elements.updateElementUncounted(root);
    expect(tree.screenEdits).toBe(0);
    now.restored = true;
    elements.updateElement(root);
    expect(tree.screenEdits).toBe(1);
    elements.updateElementUncounted(root);
    expect(tree.screenEdits).toBe(1);
    now.refreshing = true;
    elements.updateElementUncounted(root);
    expect(tree.screenEdits).toBe(2);
  });

  test("an entry drawn again is given what it was created with in place of what was set on it since", () => {
    const { elements, tree, root, add, taken } = screenOf();
    const stream = add(root, "stream");
    tree.noteStream(stream);
    const entry = add(stream, "bubble");
    elements.clearEntryUpdates(entry, {}, {});
    expect(taken()).toEqual([]);
    elements.updateElement(entry, { style: { display: "none", color: "red" }, attributes: { title: "a" } });
    taken();
    elements.clearEntryUpdates(entry, { color: "blue" }, {});
    expect(taken()[0]![1]).toMatchObject({ style: { display: null, color: "blue" }, attributes: { title: null } });
  });
});
