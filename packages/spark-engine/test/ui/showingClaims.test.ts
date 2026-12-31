import { describe, expect, test } from "vitest";
import { ShowingClaims } from "../../src/game/modules/ui/compose/ShowingClaims";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { UIState } from "../../src/game/modules/ui/state/UIStateStore";
import type { ElementState } from "../../src/game/modules/ui/types/ElementState";
import { elementParts } from "./harness/elementParts";

const WATCHED = ["hud", "note", "dialogue", "portrait", "box", "panel", "row", "gone"];

const shows = [{ control: "show", assets: ["sky"] }];

const hides = [{ control: "show", assets: ["sky"] }, { control: "hide" }];

function showingOf() {
  const { tree, root, add } = elementParts();
  const state: UIState = {};
  const now = {
    watched: new Set(WATCHED),
    layouts: [] as { name: string; shown?: boolean }[],
    hiddenRoots: new Set<Element>(),
    texts: new Map<string, Element[]>(),
    exiting: [] as Element[],
    leaving: new Set<Element>(),
    retiring: [] as string[][],
    styled: [] as Element[],
    pinned: new Set<Element>(),
    emptied: new Set<Element>(),
  };
  const claims = new ShowingClaims(
    {
      store: { state },
      catalog: { showingWatched: () => now.watched },
      layouts: { values: () => now.layouts.values() } as never,
      navigator: {
        shown: ({ shown = true }: { shown?: boolean }) => shown,
        get hiddenRoots() {
          return now.hiddenRoots;
        },
      } as never,
      tree,
      timeline: {
        exitingElements: () => now.exiting,
        isLeavingRoot: (el) => now.leaving.has(el),
        retiringNames: () => now.retiring as never,
        heldBack: () => false,
        leavingGroup: () => [],
      },
      styleImages: { styleImageElements: () => now.styled, stylePinned: (el) => now.pinned.has(el) },
    },
    { textRestorePlan: () => now.texts, pictureEmptied: (el) => now.emptied.has(el) },
  );
  const held = (settled = false) => [...claims.heldNames(root, settled)].sort();
  return { claims, tree, root, add, state, now, held };
}

describe("what is hidden and what holds content", () => {
  test("an element is kept hidden from a display that hides it until another display or a show", () => {
    const { claims, root, add } = showingOf();
    const box = add(root, "box");
    const hiding: ElementState["style"][] = [{ display: "none" }, { displayed: "false" }, { displayed: "none" }];
    const lifting: ElementState["style"][] = [{ display: "flex" }, { display: null }, { displayed: "true" }, null];
    for (const hides of hiding) {
      for (const lifts of lifting) {
        claims.noteDisplay(box, hides);
        claims.noteDisplay(box, { opacity: "1" });
        claims.noteDisplay(box, undefined);
        expect(claims.keptHidden(box)).toBe(true);
        claims.noteDisplay(box, lifts);
        expect(claims.keptHidden(box)).toBe(false);
      }
    }
    claims.noteDisplay(box, { display: "none" });
    claims.noteHidden(box, true);
    expect(claims.keptHidden(box)).toBe(true);
    claims.noteHidden(box, false);
    expect(claims.keptHidden(box)).toBe(false);
  });

  test("an element that a hide has taken off is not drawn until a show or a redraw", () => {
    const { claims, root, add } = showingOf();
    const box = add(root, "box");
    expect(claims.drawn(box)).toBe(true);
    for (const back of [() => claims.noteHidden(box, false), () => claims.forgetTaken()]) {
      claims.noteTaken([box]);
      expect(claims.drawn(box)).toBe(false);
      back();
      expect(claims.drawn(box)).toBe(true);
    }
  });

  test("an element holds the paint of its inline style until that is taken away", () => {
    const { claims, root, add } = showingOf();
    const box = add(root, "box");
    claims.noteElementShowing(box, { style: { background: "red", border: "1px solid red" } });
    claims.noteElementShowing(box, { style: { background: "none", opacity: "1" } });
    expect(claims.holdsContent(box)).toBe(true);
    claims.noteElementShowing(box, { style: { border: null } });
    expect(claims.holdsContent(box)).toBe(false);
    claims.noteElementShowing(box, { style: { shadow: 2 } });
    expect(claims.holdsContent(box)).toBe(true);
    claims.noteElementShowing(box, { style: { box_shadow: "none" } });
    expect(claims.holdsContent(box)).toBe(false);
    claims.noteElementShowing(box, { style: { background: "red" } });
    claims.noteElementShowing(box, { style: null });
    expect(claims.holdsContent(box)).toBe(false);
  });

  test("is kept for each element", () => {
    const { claims, root, add, held } = showingOf();
    const box = add(root, "box");
    add(root, "panel");
    expect(claims.isHidden(box)).toBe(false);
    claims.noteHidden(box, true);
    expect(claims.isHidden(box)).toBe(true);
    claims.noteHidden(box, false);
    expect(claims.isHidden(box)).toBe(false);
    expect(held()).toEqual([]);
    claims.noteContent(box, true);
    expect(held()).toEqual(["box"]);
    claims.noteContent(box, false);
    expect(held()).toEqual([]);
  });

  test("follows the text an element is given, and no other change", () => {
    const { claims, root, add, held } = showingOf();
    const box = add(root, "box");
    claims.noteElementShowing(box, { content: { text: "Hi" } });
    expect(held()).toEqual(["box"]);
    claims.noteElementShowing(box, undefined);
    claims.noteElementShowing(box, { style: { opacity: "1" } });
    claims.noteElementShowing(box, { content: { styles: {} } });
    expect(held()).toEqual(["box"]);
    claims.noteElementShowing(box, { content: { text: "" } });
    expect(held()).toEqual([]);
  });
});

describe("the names of the elements that hold something", () => {
  test("are the first name of each element with content and of everything around it", () => {
    const { claims, root, add, held } = showingOf();
    const panel = add(root, "panel big");
    const row = add(panel, "row");
    add(panel, "empty");
    claims.noteContent(add(row, "text"), true);
    expect(held()).toEqual(["panel", "row", "text"]);
  });

  test("leave out what is hidden, and a layout that is mounted but not open yet", () => {
    const { claims, root, add, now, held } = showingOf();
    const panel = add(root, "panel");
    const row = add(root, "row");
    claims.noteContent(add(panel, "text"), true);
    claims.noteContent(add(row, "note"), true);
    claims.noteHidden(row, true);
    expect(held()).toEqual(["panel", "text"]);
    now.hiddenRoots.add(panel);
    expect(held()).toEqual([]);
  });

  test("count the saved text of a target, and not that of one whose text is gone", () => {
    const { root, add, state, now, held } = showingOf();
    const said = add(root, "dialogue");
    add(said, "text");
    add(said, "stroke");
    add(said, "image");
    now.texts.set("dialogue", [said]);
    now.texts.set("action", [add(root, "action")]);
    now.texts.set("constructor", [add(root, "constructor")]);
    state.text = { dialogue: [{ control: "show", text: "Hi" }], action: [] } as never;
    expect(held()).toEqual(["dialogue", "stroke", "text"]);
  });

  test("count the saved picture of a target unless it was hidden, emptied or set by a style", () => {
    const { root, add, state, now, held } = showingOf();
    const portrait = add(root, "portrait");
    add(portrait, "image");
    add(portrait, "mask");
    add(portrait, "text");
    add(root, "backdrop");
    state.image = { portrait: shows, backdrop: hides } as never;
    expect(held()).toEqual(["image", "mask", "portrait"]);
    now.emptied.add(portrait);
    expect(held()).toEqual([]);
    now.emptied.clear();
    now.pinned.add(portrait);
    expect(held()).toEqual([]);
  });

  test("count a picture a style shows, unless it was emptied", () => {
    const { root, add, state, now, held } = showingOf();
    const box = add(root, "box");
    const other = add(root, "panel");
    now.styled = [box, other];
    expect(held()).toEqual([]);
    state.styleImage = { [box.id]: { shows }, [other.id]: { shows: hides } } as never;
    expect(held()).toEqual(["box"]);
    now.emptied.add(box);
    expect(held()).toEqual([]);
  });

  test("count a picture that is on its way out, and what is leaving, until the screen has settled", () => {
    const { claims, root, add, now, held } = showingOf();
    const portrait = add(root, "portrait");
    add(portrait, "image");
    const row = add(root, "row");
    claims.noteContent(row, true);
    claims.noteContent(add(root, "note"), true);
    now.exiting = [portrait];
    now.leaving.add(row);
    expect(held()).toEqual(["image", "note", "portrait", "row"]);
    expect(held(true)).toEqual(["note"]);
  });
});

describe("the claims the page is told", () => {
  test("count each open layout and each held name some style watches", () => {
    const { claims, root, add, now } = showingOf();
    now.layouts = [{ name: "hud" }, { name: "hud" }, { name: "note", shown: false }, { name: "unwatched" }];
    claims.noteContent(add(add(root, "hud"), "row"), true);
    claims.noteContent(add(root, "text"), true);
    expect([...claims.showingClaims()]).toEqual([["hud", 2], ["row", 1]]);
    expect(claims.showingNames()).toEqual(["hud", "row"]);
  });

  test("add the names inside what is leaving, once for each, until the screen has settled", () => {
    const { claims, tree, now } = showingOf();
    tree.root = undefined;
    now.retiring = [["gone", "gone", "note"], ["gone"]];
    expect([...claims.showingClaims()]).toEqual([["gone", 2], ["note", 1]]);
    expect(claims.showingNames()).toEqual(["gone", "note"]);
    expect([...claims.showingClaims(true)]).toEqual([]);
  });
});
