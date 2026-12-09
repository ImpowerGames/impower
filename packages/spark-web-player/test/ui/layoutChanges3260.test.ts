import { afterEach, describe, expect, test } from "vitest";
import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { SetThemeMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import { ShowingMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";

const makePage = () => {
  const overlay = document.createElement("div");
  const list = document.createElement("div");
  list.className = "list";
  (list as any).__sdId = "list";
  for (let i = 0; i < 20; i += 1) {
    const entry = document.createElement("div");
    entry.className = "entry";
    (entry as any).__sdId = `e${i}`;
    const text = document.createElement("div");
    text.className = "text";
    entry.append(text);
    list.append(entry);
  }
  overlay.append(list);
  document.body.appendChild(overlay);
  const ui = new UIManager({ overlay, audioClock: new AudioClock(0, () => 0), emit: () => {} } as any) as any;
  const entry = (i: number) => list.children[i] as HTMLElement;
  const changes = (ops: IMessage[], params: Record<string, unknown> = {}) => {
    let seen: { changed: ReadonlySet<Element> } | undefined;
    ui._layoutMotion = {
      measure: (...args: unknown[]) => {
        seen = args[3] as typeof seen;
        return undefined;
      },
      settle: () => {},
    };
    ui.measureLayouts({ messages: ops, time: 0, ...params }, ops);
    return seen;
  };
  const touches = (result: { changed: ReadonlySet<Element> } | undefined, el: Element) =>
    [...(result?.changed ?? [])].some((changed) => changed === el || el.contains(changed));
  return { overlay, list, ui, entry, changes, touches };
};

const create = (element: string, parent: string, before?: string) =>
  CreateElementMessage.type.request({ element, parent, before, type: "div", name: "badge", breakpoints: {} }) as IMessage;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the player's prediction of what a beat changes (I-3260)", () => {
  test("an element created inside an entry changes that entry", () => {
    const page = makePage();
    const result = page.changes([create("badge", "e5")]);
    expect(page.touches(result, page.entry(5)), "entry 5").toBe(true);
    expect(page.touches(result, page.entry(6)), "entry 6").toBe(false);
  });

  test("an entry created in the middle of a list names the entry it goes before", () => {
    const page = makePage();
    const result = page.changes([create("new", "list", "e10")]);
    expect(result?.changed.has(page.entry(10))).toBe(true);
    expect(result?.changed.has(page.list), "the list itself").toBe(false);
  });

  test("an entry moved into the middle of a list names itself and the entry it goes before", () => {
    const page = makePage();
    const result = page.changes([MoveElementMessage.type.request({ element: "e0", before: "e10" }) as IMessage]);
    expect(result?.changed.has(page.entry(0))).toBe(true);
    expect(result?.changed.has(page.entry(10))).toBe(true);
  });

  test("a showing message changes the overlay only when it changes the overlay's state attributes", () => {
    const page = makePage();
    const show = ShowingMessage.type.notification({ changes: { menu: 1 } }) as IMessage;
    expect(page.changes([show])?.changed.has(page.overlay), "a new name").toBe(true);
    page.ui.applyShowing({ changes: { menu: 1 } });
    const again = ShowingMessage.type.notification({ changes: {} }) as IMessage;
    expect(page.changes([again])?.changed.has(page.overlay), "nothing new").toBe(false);
  });

  test("elements a sweep or a pending clear removes count as changed", () => {
    const page = makePage();
    page.ui._passBegun = true;
    page.ui._staleIds.add("e3");
    page.ui._clearing.add(page.entry(4));
    const swept = page.changes([], { sweep: true });
    expect(swept?.changed.has(page.entry(3)), "the stale entry").toBe(true);
    expect(swept?.changed.has(page.entry(4)), "the cleared entry").toBe(true);
    expect(page.changes([])?.changed.has(page.entry(3)), "no sweep in this beat").toBe(false);
  });

  test("an opacity update changes nothing, and an unknown ui op makes the changes unknown", () => {
    const page = makePage();
    const fade = UpdateElementMessage.type.request({ element: "e2", style: { opacity: 0.5 } } as any) as IMessage;
    expect(page.changes([fade])?.changed.size).toBe(0);
    const theme = SetThemeMessage.type.request({ variables: [], breakpoints: {} } as any) as IMessage;
    expect(page.changes([theme])).toBeUndefined();
  });

  test("an entry created in the beat is never searched for when later ops in the beat name it", () => {
    const page = makePage();
    page.ui._elements.set("list", page.list);
    let searches = 0;
    const find = page.ui.findElement.bind(page.ui);
    page.ui.findElement = (id: string) => {
      searches += 1;
      return find(id);
    };
    const write = WriteTextMessage.type.request({ target: "text", elements: ["n20t"], instructions: [] } as any) as IMessage;
    const latest = UpdateElementMessage.type.request({ element: "n20", attributes: { "data-latest": "" } } as any) as IMessage;
    page.changes([create("n20", "list"), create("n20t", "n20"), write, latest]);
    expect(searches).toBe(0);
  });

  test("a move does not change where the next created entry goes", () => {
    const page = makePage();
    page.ui._placeCursor.set(page.list, page.entry(10));
    const result = page.changes([MoveElementMessage.type.request({ element: "e19", before: null }) as IMessage, create("new", "list")]);
    expect(result?.changed.has(page.entry(11)), "the entry after the placement cursor").toBe(true);
  });

  test("an entry created where it already stands moves the next created entry past it", () => {
    const page = makePage();
    page.ui._elements.set("list", page.list);
    page.ui._elements.set("e10", page.entry(10));
    page.ui._placeCursor.set(page.list, page.entry(9));
    const result = page.changes([create("e10", "list"), create("new", "list")]);
    expect(result?.changed.has(page.entry(11)), "the entry the new one goes before").toBe(true);
  });

  test("a beat that creates, rewrites or removes a style element leaves its changes unknown", () => {
    const page = makePage();
    const sheet = document.createElement("style");
    (sheet as any).__sdId = "sheet";
    page.overlay.append(sheet);
    const made = CreateElementMessage.type.request({ element: "other", parent: null, type: "style", name: "style", breakpoints: {} }) as IMessage;
    const rewritten = UpdateElementMessage.type.request({ element: "sheet", content: { text: ".bubble { min-height: 90px; }" } } as any) as IMessage;
    const removed = DestroyElementMessage.type.request({ element: "sheet" } as any) as IMessage;
    expect(page.changes([made]), "created").toBeUndefined();
    expect(page.changes([rewritten]), "rewritten").toBeUndefined();
    expect(page.changes([removed]), "removed").toBeUndefined();
    page.ui._elements.set("sheet", sheet);
    const replaced = CreateElementMessage.type.request({ element: "sheet", parent: null, type: "div", name: "div", breakpoints: {} }) as IMessage;
    expect(page.changes([replaced]), "replaced by another element with its id").toBeUndefined();
  });

  test("a beat whose sweep, pending clear or destroy takes away a style element leaves its changes unknown", () => {
    const sweep = makePage();
    const sheet = document.createElement("style");
    (sheet as any).__sdId = "sheet";
    sweep.overlay.append(sheet);
    sweep.ui._passBegun = true;
    sweep.ui._staleIds.add("sheet");
    expect(sweep.changes([], { sweep: true }), "swept").toBeUndefined();
    const clear = makePage();
    const holder = document.createElement("div");
    holder.append(document.createElement("style"));
    clear.overlay.append(holder);
    clear.ui._clearing.add(holder);
    expect(clear.changes([]), "cleared with a sheet inside").toBeUndefined();
    const destroy = makePage();
    const wrapper = document.createElement("div");
    (wrapper as any).__sdId = "wrapper";
    wrapper.append(document.createElement("style"));
    destroy.overlay.append(wrapper);
    expect(destroy.changes([DestroyElementMessage.type.request({ element: "wrapper" } as any) as IMessage]), "destroyed with a sheet inside").toBeUndefined();
    destroy.ui._elements.set("wrapper", wrapper);
    expect(destroy.changes([create("wrapper", "list")]), "created again as the same kind of element").toBeDefined();
  });

  test("predicting a beat's changes leaves the player's element lookup as it was", () => {
    const page = makePage();
    const move = UpdateElementMessage.type.request({ element: "e7", attributes: { "data-latest": "" } } as any) as IMessage;
    const result = page.changes([move, create("e12", "list"), MoveElementMessage.type.request({ element: "e3", before: null }) as IMessage]);
    expect(result?.changed.has(page.entry(7)), "entry 7 is found").toBe(true);
    expect([...page.ui._elements.keys()], "no element was remembered").toEqual([]);
  });
});
