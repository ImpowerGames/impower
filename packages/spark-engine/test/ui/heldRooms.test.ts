import { describe, expect, test } from "vitest";
import type { TextInstruction } from "../../src/game/core/types/Instruction";
import { HeldRooms } from "../../src/game/modules/ui/channels/HeldRooms";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { StreamAheadLine } from "../../src/game/modules/ui/types/StreamState";

const says = (text: string) => [{ control: "show", text }] as TextInstruction[];

const line = (target: string, words: string): StreamAheadLine => ({ text: { [target]: says(words) } });

const empty = (id: string) => ["set", id, { display: "none", text: null, "data-held-room": null }];

const written = (id: string, target: string, words: string) => [
  ["set", id, { display: null, text: words, "data-held-room": "", "data-presence": null }],
  ["flush"],
  ["write", id, target, "", true, undefined],
  ["write", id, target, words, false, true],
];

function roomsOf() {
  const root = new Element(null, "root", "div", "");
  const layout = new Element(root, "phone", "div", "phone");
  const other = new Element(root, "note", "div", "note");
  const draft = new Element(layout, "draft", "div", "draft");
  const title = new Element(layout, "title", "div", "title");
  const elsewhere = new Element(other, "elsewhere", "div", "draft");
  const mounted = { key: "phone", element: layout };
  const now = {
    simulating: false,
    live: true,
    line: undefined as StreamAheadLine | undefined,
    ahead: [] as StreamAheadLine[],
    contents: new Map<Element, Set<string>>(),
    losing: new Set<Element>(),
  };
  const log: unknown[][] = [];
  const rooms = new HeldRooms(
    {
      recorder: {
        get line() {
          return now.line;
        },
        linesAhead: () => now.ahead,
      },
      layouts: {
        values: () => [mounted].values(),
        around: (el: Element) => (el.parent === layout ? mounted : undefined),
      } as never,
      tree: {
        attached: (el) => el.parent !== null && el.parent.children.includes(el),
        lineTargets: (target) => [draft, title, elsewhere].filter(({ name }) => name === target),
      },
      timeline: {
        contentsOf: (el: Element) => now.contents.get(el) ?? new Set(),
        losesContent: (el: Element) => now.losing.has(el),
      } as never,
      composer: { flush: () => void log.push(["flush"]) } as never,
    },
    {
      simulating: () => now.simulating,
      partTargetLive: () => now.live,
      noteHidden: (el, hidden) => void log.push(["hidden", el.id, hidden]),
      updateElement: (el, { style, attributes }) => void log.push(["set", el.id, { ...style, ...attributes }]),
      textEffectsFor: () => undefined,
      emitSettled: ({ params }: { params?: unknown }) => {
        const { target, instructions, instant, held, elements } = params as {
          target: string;
          instructions: TextInstruction[];
          instant: boolean;
          held?: boolean;
          elements: string[];
        };
        log.push(["write", elements.join(), target, instructions.map(({ text }) => text).join(""), instant, held]);
        return Promise.resolve(undefined);
      },
    },
  );
  const took = () => log.splice(0).filter(([kind]) => kind !== "hidden");
  return { rooms, now, log, took, draft, title, elsewhere };
}

describe("the room an empty element keeps for a line ahead", () => {
  test("is filled with that line's words, and written once while they stay the same", () => {
    const t = roomsOf();
    t.now.ahead = [line("draft", "reply"), line("draft", "a later reply"), line("title", "Chapter")];
    t.rooms.hold();
    expect(t.log).toContainEqual(["hidden", "draft", true]);
    expect(t.took()).toEqual([...written("draft", "draft", "reply"), ...written("title", "title", "Chapter")]);
    expect([t.rooms.holds(t.draft), t.rooms.keeps(t.draft), t.rooms.holds(t.elsewhere)]).toEqual([true, true, false]);
    t.rooms.hold();
    expect(t.took()).toEqual([]);
    t.now.ahead = [line("draft", "another reply"), line("title", "Chapter")];
    t.rooms.hold();
    expect(t.took()).toEqual(written("draft", "draft", "another reply"));
  });

  test("is emptied once no line ahead needs it, and hidden unless something else shows in it", () => {
    const t = roomsOf();
    t.now.ahead = [line("draft", "reply"), line("title", "Chapter")];
    t.rooms.hold();
    t.took();
    t.now.ahead = [];
    t.now.contents.set(t.title, new Set(["text"]));
    t.rooms.hold();
    expect(t.took()).toEqual([
      empty("draft"),
      ["flush"],
      ["write", "draft", "draft", "", true, undefined],
      ["set", "title", { text: null, "data-held-room": null }],
      ["flush"],
      ["write", "title", "title", "", true, undefined],
    ]);
    expect([t.rooms.holds(t.draft), t.rooms.keeps(t.draft)]).toEqual([false, false]);
  });

  test("goes to no element that shows something, that the current line writes, or whose content is on its way out", () => {
    const t = roomsOf();
    t.now.ahead = [line("draft", "reply"), line("choice 0", "Go."), line("title", "Chapter")];
    t.now.contents.set(t.draft, new Set(["text"]));
    t.now.line = line("title", "Now");
    expect([t.rooms.keeps(t.draft), t.rooms.keeps(t.title)]).toEqual([false, false]);
    t.now.contents.clear();
    t.now.line = undefined;
    t.now.losing.add(t.draft);
    expect(t.rooms.keeps(t.title)).toBe(true);
    t.rooms.hold();
    expect(t.rooms.holds(t.draft)).toBe(false);
    t.rooms.hold(t.draft);
    expect(t.rooms.holds(t.draft)).toBe(true);
  });

  test("is written again after a redraw, for the elements the redraw reached", () => {
    const t = roomsOf();
    t.now.ahead = [line("draft", "reply"), line("title", "Chapter")];
    t.rooms.hold();
    t.took();
    t.rooms.rewriteNext((el) => el === t.draft);
    t.rooms.hold();
    expect(t.took()).toEqual(written("draft", "draft", "reply"));
    t.rooms.rewriteNext();
    t.rooms.hold();
    expect(t.took()).toHaveLength(8);
  });

  test("is forgotten with no message when its element is gone, released or cleared", () => {
    const t = roomsOf();
    t.now.ahead = [line("draft", "reply"), line("title", "Chapter")];
    t.rooms.hold();
    expect([t.rooms.release(t.title), t.rooms.release(t.title)]).toEqual([true, false]);
    t.now.ahead = [];
    t.draft.remove();
    t.took();
    t.rooms.hold();
    expect([t.took(), t.rooms.holds(t.draft)]).toEqual([[], false]);
    t.now.ahead = [line("title", "Chapter")];
    t.rooms.hold();
    t.took();
    t.rooms.clear();
    t.now.ahead = [];
    t.rooms.hold();
    expect(t.took()).toEqual([]);
  });

  test("is not kept while a route is simulated or the layout's part is not live", () => {
    const t = roomsOf();
    t.now.ahead = [line("draft", "reply")];
    t.now.simulating = true;
    t.rooms.hold();
    expect([t.took(), t.rooms.holds(t.draft)]).toEqual([[], false]);
    t.now.simulating = false;
    t.now.live = false;
    t.rooms.hold();
    expect([t.took(), t.rooms.holds(t.draft)]).toEqual([[], false]);
  });
});
