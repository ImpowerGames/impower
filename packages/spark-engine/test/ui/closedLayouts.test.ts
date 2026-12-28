import { describe, expect, test } from "vitest";
import { ClosedLayouts } from "../../src/game/modules/ui/navigation/ClosedLayouts";
import type { UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { layoutRecords, PHONE } from "./harness/layoutRecords";
import { close, open } from "./harness/showings";

const words = (text: string) => [{ control: "show", text }] as never;

const picture = (name: string) => [{ control: "show", assets: [name] }] as never;

function closedLayoutsOf(state: UIState = {}, source?: string) {
  const records = layoutRecords(source);
  records.showings.record([open("chat"), open("note")]);
  Object.assign(records.store.state, state);
  const now = { simulating: false, declared: true };
  const did: unknown[][] = [];
  const closed = new ClosedLayouts(
    { store: records.store, catalog: records.catalog, tree: records.tree, showings: records.showings },
    {
      sparkle: () => (now.declared ? records.sparkle() : undefined),
      simulating: () => now.simulating,
      clearTexts: (reason, targets) => void did.push([reason, targets]),
      forgetPictures: (targets, emptied) => void did.push(["pictures", targets, emptied]),
    },
  );
  return { ...records, closed, now, did };
}

describe("ClosedLayouts", () => {
  test("clears the texts and pictures that only a closed layout held", () => {
    const { closed, did } = closedLayoutsOf({
      text: { title: words("Mia"), caption: words("a note"), dialogue: words("hi") },
      lineText: { title: [] },
      image: { portrait: picture("mia") },
    });
    closed.forget([[close("phone")]], false);
    expect(did).toEqual([
      ["layout close", ["title"]],
      ["pictures", [], []],
    ]);
    did.length = 0;
    closed.forget([[close("phone"), close("note")]], false);
    expect(did).toEqual([
      ["layout close", ["title", "caption"]],
      ["pictures", ["portrait"], []],
    ]);
  });

  test("forgets the style pictures a script named for a target of a closed layout, whole and by number", () => {
    const { closed, did } = closedLayoutsOf({
      styleImageNames: { portrait: { holds: { "*": [], "2": [] } }, title: { holds: { "*": [] } } } as never,
    });
    closed.forget([[close("phone"), close("note")]], false);
    expect(did).toEqual([["pictures", ["portrait#2", "portrait", "title"], []]]);
  });

  test("empties the elements of a layout that opens beside one that keeps the content", () => {
    const { closed, did, catalog } = closedLayoutsOf(
      { text: { title: words("Mia") }, image: { portrait: picture("mia") } },
      `${PHONE}layout card {
  title { text }
  portrait { image }
}
`,
    );
    closed.forget([[open("card")]], false);
    const placeOf = (target: string) => catalog.contentPlaces(target, "all").get("layout:card")![0];
    expect(did).toEqual([
      ["layout open", [placeOf("title")]],
      ["pictures", [], [placeOf("portrait")]],
    ]);
  });

  test("a text that a script wrote ahead stays when its layout opens, and a line's text does not", () => {
    const { closed, did, showings, store } = closedLayoutsOf({ text: { title: words("Mia") }, writtenTexts: { title: true } });
    showings.record([close("phone")]);
    closed.forget([[open("chat")]], false);
    expect(did.splice(0)).toEqual([["pictures", [], []]]);
    delete store.state.writtenTexts;
    closed.forget([[open("chat")]], false);
    expect(did).toEqual([
      ["layout close", ["title"]],
      ["pictures", [], []],
    ]);
  });

  test("tells the open showings which layouts the beat reaches, also when it changes none", () => {
    const { closed, showings, did } = closedLayoutsOf();
    closed.forget([[close("note")]], false);
    expect(showings.reached).toEqual([{ path: ["phone", "chat"] }]);
    did.length = 0;
    closed.forget([[]], false);
    expect(showings.reached).toEqual([{ path: ["phone", "chat"] }, { path: ["note"] }]);
    expect(did).toEqual([]);
  });

  test("drops the style pictures of elements that are gone, and only the place of those still on the screen", () => {
    const { closed, now, store, catalog, root, add } = closedLayoutsOf();
    const standing = add(root, "title");
    const chat = catalog.rootOf("layout:phone/chat")!;
    const note = catalog.rootOf("layout:note")!;
    const records = () => ({
      [standing.id]: { at: `${chat}/0`, wrote: "a" },
      gone: { at: `${chat}/1`, wrote: "b" },
      other: { at: `${note}/0`, wrote: "c" },
      loose: { wrote: "d" },
    });
    store.state.styleImage = records();
    closed.forget([[close("phone")]], false);
    expect(store.state.styleImage).toEqual({
      [standing.id]: { wrote: "a" },
      other: { at: `${note}/0`, wrote: "c" },
      loose: { wrote: "d" },
    });
    now.simulating = true;
    store.state.styleImage = records();
    closed.forget([[close("phone")]], false);
    expect(Object.keys(store.state.styleImage)).toEqual(["other", "loose"]);
  });

  test("does nothing for a program without layouts", () => {
    const { closed, now, did, showings } = closedLayoutsOf({ text: { title: words("Mia") } });
    now.declared = false;
    showings.reach([{ path: ["note"] }]);
    closed.forget([[close("phone")]], false);
    expect(did).toEqual([]);
    expect(showings.reached).toEqual([{ path: ["note"] }]);
  });
});
