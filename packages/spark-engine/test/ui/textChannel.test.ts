import { HELD_ROOM_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { TextEffect } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import type { TextInstruction } from "../../src/game/core/types/Instruction";
import { TextChannel } from "../../src/game/modules/ui/channels/TextChannel";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";

const says = (text: string, more: Partial<TextInstruction> = {}): TextInstruction => ({ control: "show", text, ...more }) as TextInstruction;

const erases = (after: number): TextInstruction => ({ control: "erase", after }) as TextInstruction;

function channelOf(places: Record<string, string[]>) {
  const store = new UIStateStore();
  const root = new Element(null, "root", "div", "ui");
  const elements = new Map<string, Element>();
  for (const id of Object.values(places).flat()) {
    if (!elements.has(id)) elements.set(id, new Element(root, id, "div", id));
  }
  const at = (id: string) => elements.get(id)!;
  const reach = (target: string) => (places[target] ?? []).map(at);
  const log: string[] = [];
  const requests: any[] = [];
  const waiting = new Map<object, object>();
  const contents = new Map<Element, Set<string>>();
  const now = {
    simulating: false,
    moving: false,
    entersLater: false,
    lag: 0,

    leaving: new Set<string>(),
    arriving: new Set<string>(),
    limited: new Set<string>(),
    refuses: new Set<string>(),
    marked: new Set<string>(),
    inLeavingRoot: new Set<string>(),
    room: new Set<string>(),
    roomOnHide: new Set<string>(),
    emptyClears: new Set<string>(),
    knownEmpty: false,
    names: false,
    effects: undefined as Record<string, TextEffect> | undefined,
    hide: undefined as ((keepShown: boolean) => void) | undefined,
  };
  const contentsOf = (el: Element) => {
    if (!contents.has(el)) contents.set(el, new Set());
    return contents.get(el)! as Set<any>;
  };
  const text = new TextChannel(
    store,
    {
      admits: (el) => !now.refuses.has(el.id),
      passedBy: () => false,
      limited: (el) => now.limited.has(el.id),
      textElements: reach,
      lineTargets: (target) => reach(target).filter((el) => !now.refuses.has(el.id)),
      clearReach: (target, kind) => {
        log.push(`reach ${target} ${kind}`);
        return reach(target);
      },
      noteSlots: (el) => log.push(`slots ${el.id}`),
      forgetSlots: (el) => log.push(`no slots ${el.id}`),
    },
    {
      empty: () => {},
      fully: () => true,
      marks: (el: Element) => now.marked.has(el.id),
      paths: (_kind: string, target: string) => [`${target}|path`],
      livePaths: (_kind: string, target: string) => [`${target}|live`],
    } as never,
    {
      arrives: (el: Element) => now.arriving.has(el.id),
      contentsOf,
      insideLeavingRoot: (el: Element) => now.inLeavingRoot.has(el.id),
      leaves: (el: Element, _kind: string, hide: (keepShown: boolean) => void) => {
        if (!now.leaving.has(el.id)) return false;
        now.hide = hide;
        return true;
      },
      moving: () => now.moving,
      presenceMark: (_el: Element, arrives: boolean) => (arrives ? { presence: "in" } : {}),
      settleMark: () => ({ presence: null }),
      present: async (els: Element[], phase: string) => {
        log.push(`present ${els.map(({ id }) => id)} ${phase}`);
      },
      boxEnd: () => ({ id: "box" }),
    } as never,
    {
      replayTime: (presented: { time?: number; lag?: number }) => (presented.time ?? 0) + 1000,
    } as never,
    {
      entersLater: () => now.entersLater,
      flush: () => log.push("flush"),
      knownEmpty: () => now.knownEmpty,
      noteContent: (_kind: string, els: Element[], empty: boolean) => log.push(`content ${els.map(({ id }) => id)} ${empty ? "empty" : "full"}`),
      noteWaiting: (request: any, _els: Element[], text: object) => waiting.set(request, text),
      onBeat: (request: any, plays: boolean) => {
        requests.push({ ...request.params, plays });
        return request;
      },
    } as never,
    {
      simulating: () => now.simulating,
      storyLag: () => now.lag,
      textFor: (target) => store.state.text?.[target],
      emptyClear: (_target, el) => now.emptyClears.has(el.id),
      noteCleared: () => {},
      lineHeld: () => true,
      keepLineText: (target) => log.push(`keep line ${target}`),
      replaceLineText: (target) => log.push(`replace line ${target}`),
      holdsRoom: (el) => now.room.has(el.id),
      releaseRoom: (el) => now.room.delete(el.id),
      holdRooms: (el) => {
        if (now.roomOnHide.has(el.id)) now.room.add(el.id);
      },
      noteHidden: (el, hidden) => log.push(`${hidden ? "hidden" : "seen"} ${el.id}`),
      updateElementUncounted: (el, state) => log.push(`update ${el.id} ${JSON.stringify(state)}`),
      textEffectsFor: () => now.effects,
      namesWriteElements: () => now.names,
      warnUndeclaredWriteTarget: (target) => log.push(`undeclared ${target}`),
      emitSettled: async (request) => {
        log.push(`send ${(request.params as { target: string }).target}`);
        return undefined;
      },
    },
  );
  const waits = () => [...waiting.values()];
  return { text, store, log, requests, waits, now, at, contentsOf };
}

describe("words written to the screen", () => {
  test("a line changes the element, notes it, flushes and then sends, all before its promise is awaited", () => {
    const t = channelOf({ dialogue: ["a", "b"] });
    t.now.moving = true;
    t.now.arriving.add("b");
    void t.text.change("line write", "dialogue", [says("Hello "), says("there")], false, 100);
    expect(t.log).toEqual([
      "seen a",
      'update a {"style":{"display":null},"attributes":{"text":"Hello there"}}',
      "seen b",
      'update b {"style":{"display":null},"attributes":{"text":"Hello there","presence":"in"}}',
      "content a,b full",
      "slots a",
      "slots b",
      "flush",
      "present b show",
      "send dialogue",
    ]);
    expect(t.requests).toEqual([
      { target: "dialogue", instructions: [says("Hello "), says("there")], instant: false, time: 100, plays: false },
    ]);
  });

  test("the words are saved as runs that share a look, and stamped after what was cleared before", async () => {
    const t = channelOf({ dialogue: ["a"] });
    t.store.state.line = { variant: "dialogue", speaker: "MIA" };
    await t.text.change("line clear", ["dialogue"]);
    await t.text.change("line write", "dialogue", [says("One "), says("two"), says("!", { classes: ["loud"] })]);
    expect(t.store.state.text).toEqual({ dialogue: [{ text: "One two" }, { text: "!", classes: ["loud"] }] });
    expect(t.store.state.lineText?.["dialogue"]).toEqual([
      { variant: "dialogue", speaker: "MIA", text: [{ text: "One two" }, { text: "!", classes: ["loud"] }] },
    ]);
    expect(t.store.state.textCleared).toEqual({ "dialogue|path": 1 });
    expect(t.store.state.textWritten).toEqual({ dialogue: 1 });
    expect(t.log[0]).toBe("reach dialogue marked");
    expect(t.log).toContain("keep line dialogue");
  });

  test("a target named like a member of every object keeps its own words", async () => {
    const t = channelOf({ constructor: ["a"], toString: ["b"] });
    await t.text.change("line write", "constructor", [says("Hi")]);
    expect(Object.entries(t.store.state.text!)).toEqual([["constructor", [{ text: "Hi" }]]]);
    await t.text.change("text write", "toString", [says("Ho")]);
    expect(Object.keys(t.store.state.text!)).toEqual(["constructor", "toString"]);
  });

  test("a line for a target no element shows is reported and sends nothing", async () => {
    const t = channelOf({});
    await t.text.change("line write", "nowhere", [says("Hi")]);
    expect(t.log).toEqual(["content  full", "undeclared nowhere"]);
    expect(t.requests).toEqual([]);
  });

  test("a line that not every element admits names those it wrote", async () => {
    const t = channelOf({ dialogue: ["a", "b"] });
    t.now.refuses.add("b");
    await t.text.change("line write", "dialogue", [says("Hi")], true);
    expect(t.requests).toEqual([{ target: "dialogue", instructions: [says("Hi")], instant: true, elements: ["a"], plays: false }]);
  });

  test("a simulated line is saved and stays off the screen", async () => {
    const t = channelOf({ dialogue: ["a"] });
    t.now.simulating = true;
    await t.text.change("line write", "dialogue", [says("Hi")]);
    await t.text.change("line clear", ["dialogue"]);
    expect(t.log).toEqual(["keep line dialogue"]);
    expect(t.store.state.text).toEqual({});
  });

  test("a text write that erases at its end saves no words and is sent whole", async () => {
    const t = channelOf({ sign: ["a"] });
    await t.text.change("text write", "sign", [says("Old")], true);
    const sequence = [says("New"), erases(2)];
    await t.text.change("text write", "sign", sequence);
    expect(t.store.state.text).toEqual({});
    expect(t.requests.at(-1)).toMatchObject({ target: "sign", instructions: sequence, instant: false, plays: false });
  });

  test("an effect that ends takes time and one that never ends does not", async () => {
    const t = channelOf({ dialogue: ["a"] });
    t.now.arriving.add("a");
    const shaken = [says("Hi", { effects: [{ name: "shake" }] as never })];
    t.now.effects = { shake: { timing: { iterations: "infinite" } } } as never;
    await t.text.change("line write", "dialogue", shaken);
    t.now.effects = { shake: { timing: { iterations: 2 } } } as never;
    await t.text.change("line write", "dialogue", shaken);
    expect(t.requests.map(({ plays }) => plays)).toEqual([false, true]);
    expect(t.requests[1].textEffects).toEqual(t.now.effects);
  });

  const types = (more: Partial<TextInstruction> = {}) => [says("H", more), says("i", { ...more, after: (more.wordsAfter ?? 0) + 0.05 })];

  test.each<[string, TextInstruction[], object | undefined]>([
    ["text that types waits for its box", types(), { waits: "resize", until: ["box"] }],
    ["text that shows all at once waits for nothing", [says("Hi")], undefined],
    ["typed text told to start with the line waits for nothing", types({ start_after: "nothing" }), undefined],
    ["text told to wait for motion waits for it, typed or not", [says("Hi", { start_after: "motion" })], { waits: "motion", until: ["box"] }],
    ["a value that is none of the three changes nothing", types({ start_after: "later" }), { waits: "resize", until: ["box"] }],
    ["the wait of a picture before the words is told apart from typing", [says("Hi", { after: 2, wordsAfter: 2 })], undefined],
    ["typed text after a waiting picture says how long that is", types({ after: 2, wordsAfter: 2 }), { waits: "resize", until: ["box"], hold: 2000 }],
  ])("%s", async (_, sequence, waits) => {
    const t = channelOf({ dialogue: ["a"] });
    await t.text.change("line write", "dialogue", sequence, false, 100);
    expect(t.requests.map(({ plays }) => plays)).toEqual([waits !== undefined]);
    expect(t.waits()).toEqual(waits ? [waits] : []);
  });

  test.each<[string, TextInstruction[], object[]]>([
    ["typed text told to start with the line waits for its element", types({ start_after: "nothing" }), [{ waits: "resize", until: [] }]],
    ["text that shows all at once waits for nothing", [says("Hi")], []],
  ])("in an element that comes in later, %s", async (_, sequence, waits) => {
    const t = channelOf({ dialogue: ["a"] });
    t.now.entersLater = true;
    await t.text.change("line write", "dialogue", sequence, false, 100);
    expect(t.waits()).toEqual(waits);
  });

  test("a write that is reached part-way is held for the line's clock, and waits for no box of its own", async () => {
    const t = channelOf({ sign: ["a"] });
    await t.text.change("text write", "sign", types({ reached: true, after: 1 }), false, 100);
    expect([t.requests.map(({ plays }) => plays), t.waits()]).toEqual([[true], []]);
  });
});

describe("words cleared from the screen", () => {
  test("an element with a hide transition keeps its words until the hide ends", async () => {
    const t = channelOf({ dialogue: ["a", "b"] });
    await t.text.change("line write", "dialogue", [says("Hi")], true);
    t.log.length = 0;
    t.requests.length = 0;
    t.now.leaving.add("a");
    await t.text.change("line clear", ["dialogue"]);
    expect(t.log).toEqual([
      "reach dialogue marked",
      "keep line dialogue",
      "hidden a",
      "hidden b",
      'update b {"style":{"display":"none"},"attributes":{"text":null,"presence":null}}',
      "content b empty",
      "no slots b",
      "flush",
      "send dialogue",
    ]);
    expect(t.requests).toEqual([{ target: "dialogue", instructions: [], instant: true, elements: ["b"], plays: false }]);
    t.log.length = 0;
    t.now.hide!(false);
    expect(t.log).toEqual([
      "content a empty",
      expect.stringContaining('update a {"style":{"display":"none"}'),
      "content a empty",
      "flush",
      "send dialogue",
    ]);
  });

  test("a leaving element that starts to hold room when it ends keeps its box", () => {
    const t = channelOf({ dialogue: ["a"] });
    t.now.leaving.add("a");
    void t.text.change("line clear", ["dialogue"]);
    t.now.roomOnHide.add("a");
    t.log.length = 0;
    t.now.hide!(false);
    expect(t.log).toEqual(["content a empty"]);
  });

  test("a clear passes over held room, and the next words release it", async () => {
    const t = channelOf({ dialogue: ["a", "b"] });
    t.now.room.add("a");
    await t.text.change("line clear", ["dialogue"]);
    expect(t.log.filter((entry) => entry.startsWith("update"))).toEqual([expect.stringContaining("update b")]);
    t.log.length = 0;
    await t.text.change("line write", "dialogue", [says("Hi")]);
    expect(t.now.room.size).toBe(0);
    expect(t.log.filter((entry) => entry.includes(HELD_ROOM_ATTRIBUTE))).toEqual([expect.stringContaining("update a")]);
  });

  test("nothing is sent for elements already known to be empty", async () => {
    const t = channelOf({ dialogue: ["a"] });
    t.now.knownEmpty = true;
    await t.text.change("line clear", ["dialogue"]);
    expect(t.log).toEqual(["reach dialogue marked", "keep line dialogue"]);
  });

  test("an element that still shows a picture loses its words and stays", async () => {
    const t = channelOf({ dialogue: ["a"] });
    t.contentsOf(t.at("a")).add("text").add("image");
    t.text.empty("dialogue", () => true);
    expect(t.log).toEqual([
      "reach dialogue marked",
      'update a {"attributes":{"presence":null}}',
      "no slots a",
      'update a {"attributes":{"text":null}}',
      "content a empty",
      "flush",
      "send dialogue",
    ]);
  });

  test("only words count as written over", async () => {
    const t = channelOf({ dialogue: ["a"], sign: ["b"] });
    await t.text.change("line clear", ["dialogue"]);
    await t.text.change("line write", "sign", [says("Hi")]);
    expect([t.at("a"), t.at("b")].map((el) => t.text.overwritten.has(el))).toEqual([false, true]);
  });
});

describe("words drawn again", () => {
  test("a line still being typed goes on, at its new time once the beat is timed", async () => {
    const t = channelOf({ dialogue: ["a"] });
    const hello = [says("Hel"), says("lo", { after: 0.1 })];
    await t.text.change("line write", "dialogue", hello, false, 100);
    t.text.retime(100, { line: 300, resize: 500, words: 700 });
    await t.text.restore("dialogue");
    expect(t.requests.at(-1)).toMatchObject({ instructions: hello, instant: false, time: 1500 });
    t.text.settle();
    await t.text.restore("dialogue");
    expect(t.requests.at(-1)).toMatchObject({ instructions: [{ text: "Hello" }], instant: true });
    expect(t.requests.at(-1)).not.toHaveProperty("time");
  });

  test("an element limited to some lines is written on its own, and a cleared one is emptied", async () => {
    const t = channelOf({ dialogue: ["a", "b", "c"] });
    await t.text.change("line write", "dialogue", [says("One ")], true);
    await t.text.change("line write", "dialogue", [says("two")], false, 100, 1);
    t.requests.length = 0;
    t.now.limited.add("b");
    t.now.emptyClears.add("c");
    await t.text.restore("dialogue");
    expect(t.requests.map(({ elements, instructions, instant, shown }) => ({ elements, words: instructions.map((e: any) => e.text), instant, shown }))).toEqual([
      { elements: undefined, words: [], instant: true, shown: undefined },
      { elements: ["a"], words: ["One ", "two"], instant: false, shown: 2 },
      { elements: ["b"], words: ["One ", "two"], instant: false, shown: 2 },
    ]);
  });
});
