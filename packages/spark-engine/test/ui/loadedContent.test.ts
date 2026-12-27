import { describe, expect, test } from "vitest";
import { LoadedContent } from "../../src/game/modules/ui/channels/LoadedContent";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { layoutTreeOf } from "../../src/game/modules/ui/navigation/layoutTree";
import { UIStateStore, type UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { EmptiedPictures } from "../../src/game/modules/ui/utils/EmptiedPictures";
import { elementParts } from "./harness/elementParts";

const says = (text: string) => [{ control: "show", text }] as never;

const shows = (asset: string) => [{ control: "show", assets: [asset] }] as never;

const LAYOUTS = Object.fromEntries(["hud", "log"].map((name) => [name, { name, children: [] }]));

function loadedOf(state: UIState = {}) {
  const { tree, root, add } = elementParts();
  const store = new UIStateStore();
  store.state = state;
  const now = {
    marked: new Set<Element>(),
    keys: new Map<Element, string>(),
    texts: new Set<Element>(),
    unsaved: [] as string[],
    cleared: new Set<Element>(),
    mounted: [] as { element: Element; key: string }[],
    own: { text: new Set<string>(), image: new Set<string>() },
  };
  const overwritten = { text: new WeakSet<Element>(), image: new WeakSet<Element>() };
  const emptied = new EmptiedPictures();
  const content = new LoadedContent({
    store,
    catalog: {
      ownPaths: now.own,
      transientTargets: new Set(["passing"]),
      tree: layoutTreeOf(() => ({ layouts: LAYOUTS, screens: {} }) as never),
    } as never,
    layouts: { values: () => now.mounted.values() } as never,
    tree,
    roots: { getOrCreateRootLayoutElement: () => root },
    clears: {
      marks: (el) => now.marked.has(el),
      emptiedIn: (el, paths) => paths.has(now.keys.get(el) ?? ""),
    },
    saved: {
      heldTextElements: () => now.texts,
      savedElements: () => new Set(),
      unsavedSlots: () => now.unsaved,
      pictureEmptied: (el) => now.cleared.has(el),
    },
    text: { overwritten: overwritten.text },
    image: {
      overwritten: overwritten.image,
      emptied,
      shownIn: (events: { control: string }[] | undefined) => Boolean(events?.some((event) => event.control === "show")),
    } as never,
  });
  const at = (el: Element, path: string, ...own: ("text" | "image")[]) => {
    tree.notePath(el, { path } as never, "main");
    own.forEach((kind) => now.own[kind].add(`main${path}`));
    return el;
  };
  return { content, store, now, overwritten, emptied, tree, root, add, at };
}

describe("whether a screen loses content its layout wrote", () => {
  test("an overwritten element needs a rebuild unless the state writes over it again", () => {
    const { content, store, now, overwritten, root, add, at } = loadedOf();
    const title = at(add(root, "title"), "/0", "text");
    const face = at(add(root, "portrait"), "/1", "image");
    expect(content.losesOwnContent()).toBe(false);
    overwritten.text.add(title);
    expect(content.losesOwnContent()).toBe(true);
    now.texts.add(title);
    expect(content.losesOwnContent()).toBe(false);
    overwritten.image.add(face);
    expect(content.losesOwnContent()).toBe(true);
    store.state.image = { portrait: shows("ana") };
    expect(content.losesOwnContent()).toBe(false);
    expect(content.losesOwnContent({ text: new Set(), image: new Set() })).toBe(true);
    expect(content.losesOwnContent({ text: new Set([title]), image: new Set([face]) })).toBe(false);
  });

  test("an element without content of its own needs one only outside the slots and the clears", () => {
    const { content, now, overwritten, root, add, at } = loadedOf();
    const slot = at(add(root, "note"), "/slot");
    const plain = at(add(root, "note"), "/1");
    overwritten.text.add(slot);
    expect(content.losesOwnContent()).toBe(false);
    overwritten.text.add(plain);
    expect(content.losesOwnContent()).toBe(true);
    now.marked.add(plain);
    expect(content.losesOwnContent()).toBe(false);
  });
});

describe("whether the layouts stand in the order the state opened them", () => {
  test("goes by their places on the screen, without the layouts the game itself manages", () => {
    const { content, store, now, root, add } = loadedOf();
    expect(content.layoutsInOpenOrder()).toBe(true);
    const main = add(root, "main");
    const [log, hud] = [add(main, "log"), add(root, "hud")];
    now.mounted = [
      { element: hud, key: "hud" },
      { element: main, key: "main" },
      { element: log, key: "log" },
    ];
    expect(content.layoutsInOpenOrder()).toBe(false);
    store.state.layout = [{ path: ["log"] }, { path: ["hud"] }];
    expect(content.layoutsInOpenOrder()).toBe(true);
    store.state.layout = [{ path: ["hud"] }, { path: ["log"] }];
    expect(content.layoutsInOpenOrder()).toBe(false);
    store.state.layout = [{ path: ["log"] }];
    expect(content.layoutsInOpenOrder()).toBe(false);
  });
});

describe("whether the content of a state can be drawn over what is shown", () => {
  test("the same content can, and changed text can where the redraw writes, clears or empties it", () => {
    const { content, store, now, root, add } = loadedOf({ text: { dialogue: says("One") } });
    const shown = structuredClone(store.contentRecords());
    const box = add(root, "dialogue");
    expect(content.restoresFrom(shown)).toBe(true);
    store.state = { text: { dialogue: says("Two") } };
    expect(content.restoresFrom(shown)).toBe(false);
    now.texts.add(box);
    expect(content.restoresFrom(shown)).toBe(true);
    now.texts.clear();
    now.marked.add(box);
    expect(content.restoresFrom(shown)).toBe(true);
    now.marked.clear();
    now.unsaved = ["dialogue"];
    expect(content.restoresFrom(shown)).toBe(true);
  });

  test.each<[string, UIState, UIState]>([
    ["when it was written", { textWritten: { dialogue: 1 } }, { textWritten: { dialogue: 2 } }],
    ["a line with labels", { lineText: { dialogue: [] } }, { lineText: { dialogue: [{ text: says("Two") }] } }],
    ["the current line's labels", { lineText: { dialogue: [] }, line: { speaker: "ana" } }, { lineText: { dialogue: [] } }],
    ["what was cleared", {}, { textCleared: { "main/0": 1 } }],
    ["what picture was cleared", {}, { pictureCleared: ["main/0"] }],
    ["a picture", { image: { dialogue: shows("ana") } }, { image: { dialogue: shows("ben") } }],
  ])("a difference in %s has to be drawn too", (_, before, after) => {
    const { content, store, now, root, add } = loadedOf(before);
    const box = add(root, "dialogue");
    now.keys.set(box, "main/0");
    now.cleared.add(box);
    const shown = structuredClone(store.contentRecords());
    expect(content.restoresFrom(shown)).toBe(true);
    store.state = after;
    expect(content.restoresFrom(shown)).toBe(false);
    now.marked.add(box);
    expect(content.restoresFrom(shown)).toBe(true);
  });

  test("a changed picture can where the state shows it or its slot is emptied, but not in a transient slot", () => {
    const { content, store, now, root, add } = loadedOf({ image: { portrait: shows("ana"), passing: shows("ana") } });
    add(root, "portrait");
    const shown = structuredClone(store.contentRecords());
    store.state = { image: { portrait: shows("ben"), passing: shows("ana") } };
    expect(content.restoresFrom(shown)).toBe(true);
    store.state = { image: { passing: shows("ana") } };
    expect(content.restoresFrom(shown)).toBe(false);
    now.unsaved = ["portrait"];
    expect(content.restoresFrom(shown)).toBe(true);
    add(root, "passing");
    store.state = { image: {} };
    now.unsaved = ["portrait", "passing"];
    expect(content.restoresFrom(shown)).toBe(false);
  });

  test("text of its own that the shown state wrote over has to be written over again, and not by a clear", () => {
    const { content, store, now, root, add, at } = loadedOf({ text: { title: says("One") } });
    const title = at(add(root, "title"), "/0", "text");
    const shown = structuredClone(store.contentRecords());
    expect(content.restoresFrom(shown)).toBe(false);
    now.texts.add(title);
    expect(content.restoresFrom(shown)).toBe(true);
    now.marked.add(title);
    expect(content.restoresFrom(shown)).toBe(false);
  });

  test("a picture of its own that was emptied has to be shown again", () => {
    const { content, store, now, emptied, root, add, at } = loadedOf();
    const face = at(add(root, "portrait"), "/0", "image");
    const shown = structuredClone(store.contentRecords());
    expect(content.restoresFrom(shown)).toBe(true);
    emptied.add([face]);
    expect(content.restoresFrom(shown)).toBe(false);
    store.state = { image: { portrait: [{ control: "hide" }] as never } };
    expect(content.restoresFrom(shown)).toBe(false);
    store.state = { image: { portrait: shows("ana") } };
    expect(content.restoresFrom(shown)).toBe(true);
    now.cleared.add(face);
    expect(content.restoresFrom(shown)).toBe(false);
  });

  test("nothing can once the shown state's content no longer covers what was written over", () => {
    const { content, store, overwritten, root, add, at } = loadedOf();
    const title = at(add(root, "title"), "/0", "text");
    const shown = structuredClone(store.contentRecords());
    overwritten.text.add(title);
    expect(content.restoresFrom(shown)).toBe(false);
  });
});
