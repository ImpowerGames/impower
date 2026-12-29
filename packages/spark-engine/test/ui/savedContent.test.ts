import { describe, expect, test } from "vitest";
import { SavedContent } from "../../src/game/modules/ui/channels/SavedContent";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { elementParts } from "./harness/elementParts";

const says = (text: string) => [{ control: "show", text }] as never;

function savedOf(state: UIState = {}) {
  const { tree, root, add, names } = elementParts();
  const now = {
    written: new Set<Element>(),
    live: new Set<Element>(),
    names: [] as string[],
    keys: new Map<Element, string[]>(),
    emptiedLines: new Set<Element>(),
    slots: new Set<string>(),
    styled: [] as Element[],
    pinned: new Set<Element>(),
  };
  const keysOf = (el: Element) => now.keys.get(el) ?? [];
  const saved = new SavedContent({
    store: { state },
    catalog: { contentSlots: now.slots },
    tree,
    clears: {
      written: (el) => now.written.has(el),
      live: (el) => now.live.has(el),
      names: () => now.names,
      keysOf,
      emptied: (el) => now.emptiedLines.has(el),
      emptiedIn: (el, paths) => keysOf(el).some((key) => paths.has(key)),
    },
    styleImages: { styleImageElements: () => now.styled, stylePinned: (el) => now.pinned.has(el) },
  });
  const plan = () => Object.fromEntries([...saved.textRestorePlan()].map(([target, elements]) => [target, names(elements)]));
  return { saved, state, tree, root, add, names, now, plan };
}

describe("the plan to restore text", () => {
  test("puts each saved target on its elements, and the last line written on elements two targets share", () => {
    const { state, root, add, plan, saved, names } = savedOf();
    const [first, second] = [add(root, "dialogue"), add(root, "dialogue")];
    state.text = { dialogue: says("all"), "content #kind=dialogue#1": says("second"), nobody: says("lost") };
    state.textWritten = { dialogue: 1, "content #kind=dialogue#1": 2 };
    expect(plan()).toEqual({ dialogue: [first.id], "content #kind=dialogue#1": [second.id], nobody: [] });
    state.textWritten = { dialogue: 3, "content #kind=dialogue#1": 2 };
    expect(plan()).toEqual({ dialogue: [first.id, second.id], "content #kind=dialogue#1": [], nobody: [] });
    expect(names([...saved.heldTextElements()])).toEqual([first.id, second.id]);
  });

  test("leaves out an element emptied after its line was written", () => {
    const { state, root, add, now, plan } = savedOf({ text: { dialogue: says("Hi") }, textWritten: { dialogue: 4 } });
    const box = add(root, "dialogue");
    now.keys.set(box, ["main/0", "main/1"]);
    state.textCleared = { "main/0": 3 };
    expect(plan()).toEqual({ dialogue: [box.id] });
    state.textCleared = { "main/0": 3, "main/1": 5 };
    expect(plan()).toEqual({ dialogue: [] });
    state.textCleared = { "main/1": 4 };
    expect(plan()).toEqual({ dialogue: [box.id] });
  });

  test("gives a limited element the last line its labels admit, also when only lines with labels were saved", () => {
    const { saved, state, tree, root, add, plan } = savedOf();
    const plain = add(root, "dialogue");
    const mia = add(root, "dialogue");
    tree.limit(mia, { speaker: "mia" });
    state.lineText = {
      dialogue: [
        { speaker: "mia", text: says("Early") },
        { speaker: "mia", text: says("Late") },
        { speaker: "sam", text: says("Other") },
      ],
    };
    expect(plan()).toEqual({ dialogue: [mia.id] });
    expect(saved.textFor("dialogue", mia)).toEqual(says("Late"));
    state.text = { dialogue: says("Other") };
    expect(plan()).toEqual({ dialogue: [plain.id, mia.id] });
    expect(saved.textFor("dialogue", plain)).toEqual(says("Other"));
    state.lineText = { dialogue: [{ speaker: "sam", text: says("Other") }] };
    expect(plan()).toEqual({ dialogue: [plain.id] });
    expect(saved.textFor("dialogue", mia)).toBeUndefined();
  });

  test("a limited element whose clear is written keeps only the current line, and none that a clear emptied", () => {
    const { saved, state, tree, root, add, now } = savedOf({
      line: { speaker: "mia" },
      lineText: { dialogue: [{ speaker: "mia", variant: "loud", text: says("Loud") }] },
    });
    const mia = add(root, "dialogue");
    tree.limit(mia, { speaker: "mia" });
    expect(saved.textFor("dialogue", mia)).toEqual(says("Loud"));
    now.written.add(mia);
    expect(saved.textFor("dialogue", mia)).toBeUndefined();
    state.line = { speaker: "mia", variant: "loud" };
    expect(saved.textFor("dialogue", mia)).toEqual(says("Loud"));
    now.emptiedLines.add(mia);
    expect(saved.textFor("dialogue", mia)).toBeUndefined();
  });

  test("leaves out an element whose written clear was saved without words", () => {
    const { saved, state, root, add, now, plan } = savedOf({ text: { dialogue: [] } });
    const box = add(root, "dialogue");
    expect(saved.emptyClear("dialogue", box)).toBe(false);
    expect(plan()).toEqual({ dialogue: [box.id] });
    now.written.add(box);
    expect(saved.emptyClear("dialogue", box)).toBe(true);
    expect(plan()).toEqual({ dialogue: [] });
    state.text = { dialogue: says("Hi") };
    expect(saved.emptyClear("dialogue", box)).toBe(false);
    expect(saved.emptyClear("action", box)).toBe(false);
  });

  test("reads only what the author's names own", () => {
    const { saved, root, add, plan } = savedOf({ text: {}, lineText: {} });
    const box = add(root, "constructor");
    expect(plan()).toEqual({});
    expect(saved.textFor("constructor", box)).toBeUndefined();
  });
});

describe("the elements that hold saved content", () => {
  test("are those of saved text and pictures, and the pinned ones of saved style pictures", () => {
    const { saved, state, root, add, names, now } = savedOf({
      text: { dialogue: says("Hi") },
      lineText: { action: [{ text: says("Walks") }] },
      image: { portrait: [] },
    });
    const box = add(root, "dialogue");
    add(root, "action");
    const face = add(root, "portrait");
    const pinned = add(root, "card");
    now.styled = [pinned, add(root, "card")];
    now.pinned.add(pinned);
    expect(names([...saved.savedElements()])).toEqual([box.id, face.id]);
    state.styleImage = {};
    expect(names([...saved.savedElements()])).toEqual([box.id, face.id, pinned.id]);
  });

  test("a live element whose picture was cleared holds none", () => {
    const { saved, state, root, add, names, now } = savedOf({ image: { portrait: [] } });
    const [one, two] = [add(root, "portrait"), add(root, "portrait")];
    now.keys.set(one, ["main/0"]);
    now.keys.set(two, ["main/1"]);
    now.live.add(one).add(two);
    expect(saved.withoutEmptiedLive("portrait")).toBeUndefined();
    state.pictureCleared = ["main/0"];
    expect([saved.pictureEmptied(one), saved.pictureEmptied(two)]).toEqual([true, false]);
    expect(saved.pictureEmptied(two, ["main/1"])).toBe(true);
    expect(names(saved.withoutEmptiedLive("portrait")!)).toEqual([two.id]);
    expect(names([...saved.savedElements()])).toEqual([two.id]);
    now.live.delete(one);
    expect(saved.withoutEmptiedLive("portrait")).toBeUndefined();
  });

  test("a content slot is unsaved until one of its elements holds something", () => {
    const { saved, root, add, now } = savedOf();
    const box = add(root, "dialogue");
    add(root, "dialogue");
    now.slots.add("dialogue").add("action");
    expect(saved.unsavedSlots(new Set())).toEqual(["dialogue", "action"]);
    expect(saved.unsavedSlots(new Set([box]))).toEqual(["action"]);
  });

  test("a live element without saved content is emptied when a clear reached it or it takes only some lines", () => {
    const { saved, state, tree, root, add, names, now } = savedOf();
    const [text, picture, limited, kept, still] = ["one", "two", "three", "four", "five"].map((name) => add(root, name)) as [
      Element,
      Element,
      Element,
      Element,
      Element,
    ];
    now.names = ["one", "two", "three", "four", "five", "six"];
    now.live.add(text).add(picture).add(limited).add(kept);
    [text, picture, limited, kept, still].forEach((el, index) => now.keys.set(el, [`main/${index}`]));
    expect(saved.emptiedLive(new Set())).toEqual([]);
    state.textCleared = { "main/0": 1, "main/3": 1, "main/4": 1 };
    state.pictureCleared = ["main/1"];
    tree.limit(limited, { speaker: "mia" });
    expect(names(saved.emptiedLive(new Set([kept])))).toEqual([text.id, picture.id, limited.id]);
    tree.notePath(limited, { path: "/2" } as never, "main");
    expect(names(saved.emptiedLive(new Set([kept])))).toEqual([text.id, picture.id]);
  });
});
