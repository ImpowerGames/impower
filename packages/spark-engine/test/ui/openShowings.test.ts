import { describe, expect, test } from "vitest";
import { layoutRecords } from "./harness/layoutRecords";
import { close, open } from "./harness/showings";

describe("OpenShowings", () => {
  test("records what instructions leave open", () => {
    const { showings, store } = layoutRecords();
    showings.record([open("chat"), open("note")]);
    expect(store.state.layout).toEqual([{ path: ["phone", "chat"] }, { path: ["note"] }]);
    showings.record([close("phone")]);
    expect(store.state.layout).toEqual([{ path: ["note"] }]);
  });

  test("answers for instructions that have not run, and leaves the state as it was", () => {
    const { showings, store } = layoutRecords();
    showings.record([open("chat")]);
    const then = [{ ...open("note"), auto: true as const }];
    expect(showings.openLayoutsAfter(then)).toEqual([
      { path: ["stage"] },
      { path: ["main"] },
      { path: ["curtain"] },
      { path: ["phone", "chat"] },
      { path: ["note"], auto: true },
    ]);
    expect(showings.openedLayoutsAfter(then)).toEqual(["stage", "main", "curtain", "phone", "chat", "note"]);
    expect(showings.showingsAfter(then)).toEqual(["stage", "main", "curtain", "phone", "phone/chat", "note"]);
    expect(showings.autoShowingsAfter(then)).toEqual(["note"]);
    expect(showings.showingsAfter([])).toEqual(["stage", "main", "curtain", "phone", "phone/chat"]);
    expect(store.state.layout).toEqual([{ path: ["phone", "chat"] }]);
  });

  test("a line that a page shows is not shown by the textbox", () => {
    const { showings } = layoutRecords();
    showings.record([open("textbox"), open("textstream")]);
    expect(showings.showingsAfter([])).toEqual(["stage", "main", "curtain", "textbox", "textbox/dialogue", "textstream"]);
    expect(showings.lineShowingsAfter([])).toEqual(["stage", "main", "curtain", "textstream"]);
    expect(showings.lineShowingsAfter([close("textstream")])).toEqual(["stage", "main", "curtain", "textbox", "textbox/dialogue"]);
  });

  test("names what a beat closes, after the instructions that ran before it", () => {
    const { showings } = layoutRecords();
    showings.record([open("chat")]);
    expect([...showings.showingsClosedBy([])]).toEqual([]);
    expect([...showings.showingsClosedBy([open("note")])]).toEqual([]);
    expect([...showings.showingsClosedBy([close("chat")])]).toEqual([]);
    expect([...showings.showingsClosedBy([close("phone")])]).toEqual(["phone", "phone/chat"]);
    expect([...showings.showingsClosedBy([open("phone", "calls")])]).toEqual(["phone/chat"]);
    expect([...showings.showingsClosedBy([close("note")])]).toEqual(["note"]);
    expect([...showings.showingsClosedBy([close("phone")], [open("phone", "calls")])]).toEqual(["phone", "phone/calls"]);
  });

  test("finds the showing of a layout: where it is open, else where it is mounted, else where it would open", () => {
    const { showings, mount } = layoutRecords(`layout menu { text "a" }
layout phone { slot { menu } }
layout tablet { slot { menu } }
replace layout main { content #kind=dialogue { text } }
`);
    expect(showings.showingOf("menu")).toBe("phone/menu");
    expect(showings.showingsOf("menu")).toEqual(["phone/menu"]);
    mount("tablet", "menu");
    expect(showings.showingOf("menu")).toBe("tablet/menu");
    showings.record([open("phone")]);
    expect(showings.showingOf("menu")).toBe("phone/menu");
    expect(showings.showingsOf("menu")).toEqual(["phone/menu", "tablet/menu"]);
    expect(showings.showingAt("menu")).toBe("phone/menu");
    expect(showings.showingAt("tablet/menu")).toBe("tablet/menu");
    expect(showings.showingOf("nothing")).toBe("nothing");
    expect(showings.showingsOf("nothing")).toEqual(["nothing"]);
  });

  test("holds the layouts a beat reaches until the state has caught up with them", () => {
    const { showings } = layoutRecords();
    expect(showings.reached).toEqual([]);
    showings.record([open("note")]);
    expect(showings.reached).toEqual([{ path: ["note"] }]);
    const ahead = [{ path: ["note"] }, { path: ["phone", "chat"] }];
    showings.reach(ahead);
    expect(showings.reached).toBe(ahead);
    showings.note([open("calls")]);
    expect(showings.reached).toBe(ahead);
    showings.note([open("phone", "chat")]);
    expect(showings.reached).not.toBe(ahead);
    expect(showings.reached).toEqual(ahead);
  });

  test("reads the place of a numbered picture in the layouts a beat reaches", () => {
    const { showings, catalog } = layoutRecords();
    expect(showings.picturePlace("portrait#0")).toBeNull();
    showings.reach([{ path: ["note"] }]);
    expect(showings.picturePlace("portrait#0")).toBe(`${catalog.rootOf("layout:note")}/1`);
    expect(showings.picturePlace("portrait#1")).toBeNull();
  });
});
