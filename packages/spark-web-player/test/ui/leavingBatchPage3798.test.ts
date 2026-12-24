import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BatchPage } from "../../src/app/managers/BatchPage";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { PresenceElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";

const css = Object.getOwnPropertyDescriptor(globalThis, "CSS");

beforeAll(() => {
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: { escape: (value: string) => value } });
});

afterAll(() => {
  if (css) {
    Object.defineProperty(globalThis, "CSS", css);
  } else {
    delete (globalThis as { CSS?: unknown }).CSS;
  }
});

const make = (id: string, name: string, children: HTMLElement[] = [], leaving?: string): HTMLElement => {
  const el = document.createElement("div");
  el.className = name;
  (el as any).__sdId = id;
  if (leaving != null) {
    el.setAttribute("data-leaving", leaving);
  }
  el.append(...children);
  return el;
};

const pageOf = (styled: boolean, ...children: HTMLElement[]) => {
  const overlay = document.createElement("div");
  overlay.append(...children);
  const known = new Map(Array.from(overlay.querySelectorAll<HTMLElement>("*")).map((el) => [(el as any).__sdId as string, el]));
  return new BatchPage(
    {
      overlay,
      element: (id) => known.get(id),
      cursors: new Map(),
      stale: new Set(),
      passBegun: false,
      themeKey: "",
      themeKeyOf: () => "",
      signature: (_theme, params) => String(params.element),
    },
    () => document.implementation.createHTMLDocument(""),
    styled,
  );
};

const creates = (element: string, name: string) =>
  CreateElementMessage.type.request({ element, type: "div", name, parent: null, breakpoints: {} } as never);

const presence = (element: string, effect: Record<string, unknown>) =>
  PresenceElementsMessage.type.request({ effects: [{ element, ...effect }] } as never);

const ids = (page: BatchPage, name: string) => page.targets(name).map((el) => (el as any).__sdId);

describe.each([
  ["the page that pictures are looked up in", false],
  ["the page that styles are read from", true],
])("%s finds by name what the live page finds while something leaves (#3798)", (_name, styled) => {
  test("what was leaving before the batch", () => {
    const page = pageOf(
      styled,
      make("old", "portrait", [], "removed"),
      make("box", "box", [make("inner", "words")], ""),
      make("new", "portrait"),
    );
    page.apply(creates("other", "other"));
    expect(ids(page, "portrait")).toEqual(["new"]);
    expect(ids(page, "words")).toEqual([]);
    expect(ids(page, "box")).toEqual(["box"]);
  });

  test("what starts to leave in the batch, and what comes back in it", () => {
    const page = pageOf(styled, make("old", "card"), make("box", "box", [make("inner", "words")], ""));
    page.apply(presence("old", { presence: "hide", lifts: true, removed: true }));
    page.apply(creates("new", "card"));
    expect(ids(page, "card")).toEqual(["new"]);
    page.apply(presence("box", { presence: "show", returns: true }));
    expect(ids(page, "words")).toEqual(["inner"]);
  });

  test("an element that is made again while it leaves", () => {
    const page = pageOf(styled, make("box", "box", [make("inner", "words")], ""));
    page.apply(creates("box", "box"));
    expect(ids(page, "words")).toEqual(["inner"]);
  });

  test("an element whose departure is ended by an update", () => {
    const page = pageOf(styled, make("box", "box", [make("inner", "words")], ""));
    page.apply(UpdateElementMessage.type.request({ element: "box", attributes: { "data-presence": null } } as never));
    expect(ids(page, "words")).toEqual(["inner"]);
  });

  test("an element that starts to leave in the batch and whose departure an update ends", () => {
    const page = pageOf(styled, make("box", "box", [make("inner", "words")]));
    page.apply(presence("box", { presence: "hide", lifts: true }));
    page.apply(UpdateElementMessage.type.request({ element: "box", attributes: { "data-presence": null } } as never));
    expect(ids(page, "words")).toEqual(["inner"]);
  });

  test("an element and the one around it that start to leave in one batch, when the outer one comes back", () => {
    const page = pageOf(styled, make("outer", "panel", [make("inner", "box", [make("words", "words")])]));
    page.apply(presence("inner", { presence: "hide", lifts: true }));
    page.apply(presence("outer", { presence: "hide", lifts: true }));
    expect(ids(page, "words")).toEqual([]);
    page.apply(presence("outer", { presence: "show", returns: true }));
    expect(ids(page, "words")).toEqual(["words"]);
  });
});
