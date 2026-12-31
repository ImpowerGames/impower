import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { ElementTree } from "../../src/game/modules/ui/tree/ElementTree";

function treeOf(layouts = new Map<Element, string>()) {
  const leaving = new Set<Element>();
  const marked = new Set<string>();
  const slotPaths = new Set<string>();
  const live = new Set<Element>();
  const tree = new ElementTree(
    {
      nodePath: (node) => (node as { path?: string }).path,
      isSlotPath: (path) => slotPaths.has(path),
      isMarked: (path) => marked.has(path),
    },
    { marks: (el) => live.has(el) },
    (el) => {
      for (let node = el.parent; node; node = node.parent) {
        if (leaving.has(node)) return true;
      }
      return false;
    },
    (el) => {
      for (let node: Element | null = el; node; node = node.parent) {
        const name = layouts.get(node);
        if (name) return { element: node, key: name, name };
      }
      return undefined;
    },
  );
  const root = tree.create(null, "e", "div", "");
  tree.root = root;
  const add = (parent: Element, name: string, before?: Element) =>
    tree.create(parent, `${parent.id}-${name.replace(/ /g, "_")}-${parent.nextChildIndex(name)}`, "div", name, before);
  const ids = (elements: Element[]) => elements.map((el) => el.id);
  return { tree, root, add, ids, leaving, marked, slotPaths, live };
}

describe("the index from id to element", () => {
  test("holds an element from the moment it is created, wherever it is put", () => {
    const { tree, root, add } = treeOf();
    const box = add(root, "box");
    const title = add(box, "title");
    const first = add(root, "banner", box);
    expect(tree.findElementById("e")).toBe(root);
    expect(tree.findElementById(box.id)).toBe(box);
    expect(tree.findElementById(title.id)).toBe(title);
    expect(tree.findElementById(first.id)).toBe(first);
    expect(root.children).toEqual([first, box]);
    expect(tree.findElementById(`${box.id}-other-0`)).toBeUndefined();
  });

  test("keeps an element that moves among its siblings, and its children", () => {
    const { tree, root, add, ids } = treeOf();
    const one = add(root, "row");
    const two = add(root, "row");
    const inner = add(two, "title");
    expect(ids(tree.findElements("row"))).toEqual([one.id, two.id]);
    expect(root.moveChildBefore(two, one)).toBe(true);
    expect(ids(tree.findElements("row"))).toEqual([two.id, one.id]);
    expect(tree.findElementById(two.id)).toBe(two);
    expect(tree.findElementById(inner.id)).toBe(inner);
  });

  test("lets go of an element that is removed, with its children", () => {
    const { tree, root, add, ids } = treeOf();
    const box = add(root, "box");
    const row = add(box, "row");
    const title = add(row, "title");
    const kept = add(root, "title");
    expect(ids(tree.findElements("title"))).toEqual([kept.id, title.id]);
    box.remove();
    for (const gone of [box, row, title]) {
      expect(tree.findElementById(gone.id), gone.id).toBeUndefined();
    }
    expect(tree.findElementById(kept.id)).toBe(kept);
    expect(ids(tree.findElements("title"))).toEqual([kept.id]);
  });

  test("answers for the element under its new name once one is drawn again under another", () => {
    const { tree, root, add, ids } = treeOf();
    const before = add(root, "title");
    const child = add(before, "text");
    before.remove();
    const after = add(root, "caption");
    const childAfter = add(after, "text");
    expect(tree.findElementById(before.id)).toBeUndefined();
    expect(tree.findElementById(child.id)).toBeUndefined();
    expect(tree.findElementById(after.id)).toBe(after);
    expect(tree.findElementById(childAfter.id)).toBe(childAfter);
    expect(ids(tree.findElements("title"))).toEqual([]);
    expect(ids(tree.findElements("caption"))).toEqual([after.id]);
  });

  test("never takes a child added to an element that was removed, and still refreshes a search from that element", () => {
    const { tree, root, add, ids } = treeOf();
    const box = add(root, "box");
    box.remove();
    expect(tree.searchForAll(box, "title")).toEqual([]);
    const late = add(box, "title");
    expect(tree.findElementById(late.id)).toBeUndefined();
    expect(ids(tree.searchForAll(box, "title"))).toEqual([late.id]);
  });

  test("answers for the new root only, though the old root's elements share its ids and are removed later", () => {
    const { tree, root, add } = treeOf();
    const old = add(root, "box");
    tree.searchForAll(root, "box");
    tree.root = undefined;
    expect((tree as any)._searches.size).toBe(0);
    expect(tree.findElementById("e")).toBeUndefined();
    expect(tree.findElementById(old.id)).toBeUndefined();
    const next = tree.create(null, "e", "div", "");
    tree.root = next;
    const drawn = add(next, "box");
    expect(drawn.id).toBe(old.id);
    old.remove();
    add(root, "row");
    expect(tree.findElementById("e")).toBe(next);
    expect(tree.findElementById(drawn.id)).toBe(drawn);
    expect(tree.findElementById("e-row-0")).toBeUndefined();
  });
});

describe("the searches", () => {
  test("skip what stands inside an element that is leaving, and find it again once it stays", () => {
    const { tree, root, add, ids, leaving } = treeOf();
    const going = add(root, "panel");
    const inside = add(going, "title");
    const staying = add(root, "title");
    leaving.add(going);
    expect(ids(tree.findElements("title"))).toEqual([staying.id]);
    expect(ids(tree.findElements("title", true))).toEqual([staying.id]);
    expect(ids(tree.textElements("title"))).toEqual([staying.id]);
    expect(ids(tree.lineTargets("title", undefined))).toEqual([staying.id]);
    expect(ids(tree.clearReach("title", "name", undefined))).toEqual([staying.id]);
    expect(ids(tree.entryTargets([root], "title"))).toEqual([staying.id]);
    expect(ids(tree.findElements("panel"))).toEqual([going.id]);
    expect(ids(tree.searchForAll(root, "title"))).toEqual([staying.id, inside.id]);
    leaving.clear();
    expect(ids(tree.findElements("title"))).toEqual([staying.id, inside.id]);
  });

  test("a number keeps to its element while that one is inside one that is leaving (I-5016)", () => {
    const { tree, root, add, ids, leaving } = treeOf();
    const going = add(root, "panel");
    const other = add(root, "panel");
    const inside = add(going, "title");
    const staying = add(other, "title");
    const written = (target: string, leaves?: "skip" | "keep") => ids(tree.textElements(target, "all", leaves));
    expect(ids(tree.searchForAll(root, "title"))).toEqual([inside.id, staying.id]);
    leaving.add(going);
    expect(written("title#0")).toEqual([]);
    expect(written("title#1")).toEqual([staying.id]);
    expect(ids(tree.findElements("title#0"))).toEqual([]);
    expect(ids(tree.findElements("title#1"))).toEqual([staying.id]);
    expect(written("title#0", "keep")).toEqual([inside.id]);
    expect(written("title#1", "keep")).toEqual([staying.id]);
    expect(written("title")).toEqual([staying.id]);
    expect(written("title", "keep")).toEqual([inside.id, staying.id]);
    leaving.clear();
    leaving.add(other);
    expect(written("title#0")).toEqual([inside.id]);
    expect(written("title#1")).toEqual([]);
    expect(ids(tree.findElements("title#0"))).toEqual([inside.id]);
    expect(ids(tree.findElements("title#1"))).toEqual([]);
  });

  test("a write reaches nothing inside a stream or a cast, and an entry's own search does", () => {
    const { tree, root, add, ids } = treeOf();
    const stream = add(root, "stream");
    const cast = add(root, "cast");
    tree.noteStream(stream);
    tree.noteCast(cast);
    const entry = add(stream, "dialogue");
    const actor = add(cast, "dialogue");
    const box = add(root, "dialogue");
    expect(ids(tree.findElements("dialogue", true))).toEqual([box.id]);
    expect(ids(tree.entryTargets([stream], "dialogue"))).toEqual([entry.id]);
    expect(tree.insideStream(entry)).toBe(true);
    expect(tree.insideCast(actor)).toBe(true);
    expect(tree.insideStream(box)).toBe(false);
  });

  test("the text page is the `page` of the open `textstream`, and a write reaches neither it nor what it holds", () => {
    const layouts = new Map<Element, string>();
    const { tree, root, add, ids, leaving } = treeOf(layouts);
    const album = add(root, "album");
    layouts.set(album, "album");
    const authored = add(album, "page");
    const authoredLine = add(authored, "line");
    expect(tree.page()).toBeUndefined();
    const going = add(root, "textstream");
    layouts.set(going, "textstream");
    add(going, "page");
    leaving.add(going);
    const stream = add(root, "textstream");
    layouts.set(stream, "textstream");
    const page = add(add(stream, "frame"), "page");
    const line = add(page, "line");
    tree.notePageElement(line);
    expect(tree.page()).toBe(page);
    expect(ids(tree.pagesIn(album))).toEqual([]);
    expect(ids(tree.findElements("page", true))).toEqual([authored.id]);
    expect(ids(tree.findElements("line", true))).toEqual([authoredLine.id]);
    expect(ids(tree.textElements("line"))).toEqual([authoredLine.id]);
  });

  test("a root gives way to the element of its name inside it, and answers to the name without one", () => {
    const layouts = new Map<Element, string>();
    const { tree, root, add, ids } = treeOf(layouts);
    const hud = add(root, "hud");
    layouts.set(hud, "hud");
    tree.noteLayoutRoot(hud, "");
    expect(ids(tree.findElements("hud"))).toEqual([hud.id]);
    expect(ids(tree.findElements("hud", true))).toEqual([]);
    const element = add(hud, "hud");
    expect(ids(tree.findElements("hud"))).toEqual([element.id]);
    expect(ids(tree.findElements("hud", true))).toEqual([element.id]);
    const menu = add(root, "menu");
    layouts.set(menu, "menu");
    tree.noteLayoutRoot(menu, "menu");
    add(root, "row menu");
    expect(ids(tree.findElements("menu", true))).toEqual([menu.id]);
    expect(ids(tree.findElements("menu"))).toEqual([menu.id]);
    const classed = add(menu, "row menu");
    expect(ids(tree.findElements("menu"))).toContain(classed.id);
    expect(ids(tree.findElements("menu"))).not.toContain(menu.id);
  });

  test("a line takes the elements its labels admit, and a clear reaches them by their marks", () => {
    const { tree, root, add, ids, marked, slotPaths, live } = treeOf();
    const plain = add(root, "dialogue");
    const mia = add(root, "dialogue");
    tree.limit(mia, { speaker: "mia" });
    expect(tree.limited(plain)).toBe(false);
    expect(ids(tree.lineTargets("dialogue", { speaker: "sam" }))).toEqual([plain.id]);
    expect(ids(tree.lineTargets("dialogue", { speaker: "mia" }))).toEqual([plain.id, mia.id]);
    expect(ids(tree.clearReach("dialogue", "line", { speaker: "sam" }))).toEqual([plain.id]);
    tree.relimit(mia, "data-speaker", "sam");
    expect(ids(tree.lineTargets("dialogue", { speaker: "sam" }))).toEqual([plain.id, mia.id]);
    tree.relimit(mia, "data-speaker", null);
    expect(tree.limited(mia)).toBe(false);

    tree.notePath(plain, { path: "/0" } as never, "main");
    tree.notePath(mia, { path: "/1" } as never, "main");
    expect(tree.elementPath(plain)).toBe("main/0");
    slotPaths.add("main/0");
    marked.add("main/1");
    expect(ids(tree.clearReach("dialogue", "marked", undefined))).toEqual([mia.id]);
    expect(ids(tree.clearReach("dialogue", "unmarked", undefined))).toEqual([plain.id]);
    live.add(plain);
    expect(ids(tree.clearReach("dialogue", "marked", undefined))).toEqual([plain.id, mia.id]);
  });

  test("a picture's elements are those at its place when the target is numbered and has one", () => {
    const { tree, root, add, ids } = treeOf();
    const [one, two] = [add(root, "portrait"), add(root, "portrait")];
    tree.notePath(one, { path: "/0" } as never, "main");
    tree.notePath(two, { path: "/1" } as never, "main");
    const asked: string[] = [];
    const placeAt = (place: string | undefined) => (target: string) => {
      asked.push(target);
      return place;
    };
    expect(ids(tree.placedElements("portrait", placeAt("main/1")))).toEqual([one.id, two.id]);
    expect(ids(tree.placedElements("portrait#1"))).toEqual([two.id]);
    expect(asked).toEqual([]);
    expect(ids(tree.placedElements("portrait#0", placeAt("main/1")))).toEqual([two.id]);
    expect(ids(tree.placedElements("portrait#0", placeAt(undefined)))).toEqual([]);
    expect(asked).toEqual(["portrait#0", "portrait#0"]);
  });
});
