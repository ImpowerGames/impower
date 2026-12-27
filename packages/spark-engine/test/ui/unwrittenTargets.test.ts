import { describe, expect, test } from "vitest";
import { UnwrittenTargets } from "../../src/game/modules/ui/channels/UnwrittenTargets";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { ContentKind } from "../../src/game/modules/ui/compose/Presence";
import { elementParts } from "./harness/elementParts";

function unwrittenOf() {
  const { tree, root, add, names } = elementParts();
  const now = {
    transient: [] as string[],
    slots: [] as string[],
    emptied: [] as Element[],
    held: new Set<Element>(),
    composing: true,
    hidden: new Set<Element>(),
  };
  const contents = new Map<Element, Set<ContentKind>>();
  const contentsOf = (el: Element) => {
    const known = contents.get(el) ?? new Set<ContentKind>();
    contents.set(el, known);
    return known;
  };
  const did: unknown[][] = [];
  const note =
    (what: string) =>
    async (...args: unknown[]): Promise<void> => {
      did.push([what, ...args]);
    };
  const targets = new UnwrittenTargets({
    catalog: { transientTargets: new Set(["portrait"]) } as never,
    tree,
    clears: { targets: () => now.transient },
    saved: {
      savedElements: () => now.held,
      unsavedSlots: (held) => (held === now.held ? now.slots : []),
      emptiedLive: (held) => (held === now.held ? now.emptied : []),
    },
    composer: {
      get composing() {
        return now.composing;
      },
      noteEmpty: (text: Set<Element>, image: Set<Element>) => void did.push(["empty", names([...text]), names([...image])]),
    } as never,
    timeline: { contentsOf },
    showing: {
      isHidden: (el) => now.hidden.has(el),
      noteHidden: (el, hidden) => void did.push(["hidden", el.id, hidden]),
    },
    elements: { updateElementUncounted: (el: Element, state: unknown) => void did.push(["update", el.id, state]) } as never,
    text: { change: note("text"), writeElements: note("write") as never },
    image: { clearTransient: note("transient"), clearAll: note("clear"), restoreOn: note("picture") } as never,
    streams: { hold: () => void did.push(["hold"]) } as never,
  });
  return { targets, now, contentsOf, root, add, did };
}

describe("the targets no saved content fills", () => {
  test("are the transient ones and the empty slots, and a connection keeps those it was told to, once", () => {
    const { targets, now } = unwrittenOf();
    now.transient = ["dialogue", "action"];
    now.slots = ["portrait"];
    expect(targets.forRedisplay()).toEqual({ transient: ["dialogue", "action"], slots: ["portrait"] });
    targets.keepThroughConnect(["action", "other"]);
    expect(targets.forRedisplay()).toEqual({ transient: ["dialogue", "action"], slots: ["portrait"] });
    expect(targets.forConnect()).toEqual({ transient: ["dialogue"], slots: ["portrait"] });
    expect(targets.forConnect()).toEqual({ transient: ["dialogue", "action"], slots: ["portrait"] });
  });

  test("tell a composition which of their elements hold no text and no picture", () => {
    const { targets, now, contentsOf, root, add, did } = unwrittenOf();
    const [text, picture, hidden] = [add(root, "dialogue"), add(root, "dialogue"), add(root, "portrait")];
    add(root, "portrait");
    contentsOf(text).add("text");
    contentsOf(picture).add("image");
    now.hidden.add(hidden);
    targets.noteEmpty({ transient: ["dialogue"], slots: ["portrait"] });
    expect(did).toEqual([["empty", [picture.id, hidden.id], [text.id, hidden.id]]]);
    now.composing = false;
    targets.noteEmpty({ transient: ["dialogue"], slots: ["portrait"] });
    expect(did).toHaveLength(1);
  });

  test("are cleared: text first, then pictures of slots that are drawn and not transient, then live elements", async () => {
    const { targets, now, root, add, did } = unwrittenOf();
    add(root, "backdrop");
    add(root, "portrait");
    const live = add(root, "note");
    now.emptied = [live];
    await targets.clear({ transient: ["dialogue"], slots: ["backdrop", "portrait", "absent"] });
    expect(did).toEqual([
      ["text", "connect reset", ["dialogue"]],
      ["text", "unwritten slot", ["backdrop", "portrait", "absent"]],
      ["transient", ["dialogue"]],
      ["clear", ["backdrop"]],
      ["write", "note", [live], null, true],
      ["picture", "note", live, null],
    ]);
  });
});

test("a layout that mounts hides its unwritten slots and emptied live elements, and no other layout's", () => {
  const { targets, now, root, add, did } = unwrittenOf();
  const hud = add(root, "hud");
  const inner = add(hud, "row");
  const other = add(root, "other");
  const slot = add(inner, "dialogue");
  add(other, "dialogue");
  const live = add(hud, "note");
  now.slots = ["dialogue"];
  now.emptied = [live, add(other, "note")];
  targets.hideIn(hud);
  const hide = { style: { display: "none" } };
  expect(did).toEqual([
    ["hidden", slot.id, true],
    ["update", slot.id, hide],
    ["hidden", live.id, true],
    ["update", live.id, hide],
    ["hold"],
  ]);
});

test("an element that takes a target's content without being its slot is not hidden", () => {
  const { targets, now, root, add, did } = unwrittenOf();
  const hud = add(root, "hud");
  const slot = add(hud, "dialogue");
  now.slots = ["dialogue"];
  const { tree } = (targets as unknown as { _parts: { tree: ReturnType<typeof elementParts>["tree"] } })._parts;
  tree.notePath(slot, { path: "/0" } as never, "hud");
  targets.hideIn(hud);
  expect(did).toEqual([["hold"]]);
});
