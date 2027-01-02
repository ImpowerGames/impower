import type { BodyNode, ComponentNode, ElementNode, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { TableId, ValueRef, Vm } from "@impower/sparkdown/src/vm";
import { describe, expect, test } from "vitest";
import type { TextInstruction } from "../../src/game/core/types/Instruction";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { StreamChannel } from "../../src/game/modules/ui/channels/StreamChannel";
import { StreamEntryViews } from "../../src/game/modules/ui/channels/StreamEntryViews";
import type { StreamRecorder, StreamStackWrite } from "../../src/game/modules/ui/channels/StreamRecorder";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { ControlFlow } from "../../src/game/modules/ui/reactive/ControlFlow";
import { PropResolver } from "../../src/game/modules/ui/reactive/PropResolver";
import { makeScope, type MountedStream, type ReactiveScope } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { ReactiveTreeReconciler } from "../../src/game/modules/ui/reactive/ReactiveTreeReconciler";
import { SparkleDomRenderer } from "../../src/game/modules/ui/reactive/SparkleDomRenderer";
import { VmBindingRuntime } from "../../src/game/modules/ui/reactive/VmBindingRuntime";
import { ElementTree } from "../../src/game/modules/ui/tree/ElementTree";
import type { ElementState } from "../../src/game/modules/ui/types/ElementState";
import type { OwnedMotion, PageTurn } from "../../src/game/modules/ui/types/OwnedMotion";
import type { StreamEntry, StreamState } from "../../src/game/modules/ui/types/StreamState";

const hero = { kind: "binding", binding: { exprId: "hero", source: "hero", params: [], span: { line: 0, from: 0, to: 0 } } };

const element = (tag: string, rest: object = {}): ElementNode =>
  ({ kind: "element", tag, classes: [], props: {}, events: [], children: [], ...rest }) as unknown as ElementNode;

const badge = { kind: "component", name: "badge", params: ["who"], children: [element("label")] } as unknown as ComponentNode;

const BUBBLE = element("bubble", { children: [element("avatar"), element("dialogue"), element("badge", { params: [hero] })] });

const LINE = 7;

const NODE = { templates: [BUBBLE] } as unknown as StreamNode;

function countingStory() {
  let held = 0;
  const vm = {
    hasFunction: () => true,
    callTracked: () => ({
      ok: true,
      values: [{ kind: "table", table: 0 as TableId } as ValueRef],
      reads: { globals: ["hero"], tables: [] },
      draws: 0,
      ambientReads: 0,
      diagnostics: [],
    }),
    holdRef: () => {
      held += 1;
      return true;
    },
    releaseRef: () => {
      held -= 1;
      expect(held).toBeGreaterThanOrEqual(0);
    },
    takeChanges: () => ({ globals: [], tables: [] }),
  } as unknown as Vm;
  return { vm, held: () => held };
}

const says = (text: string) => [{ control: "show", text }] as TextInstruction[];

const entryOf = (id: number, words: string, more: Partial<StreamEntry> = {}): StreamEntry => ({ id, template: 0, text: { dialogue: says(words) }, ...more });

function streamOf(state: StreamState = { entries: [], current: 0 }) {
  const story = countingStory();
  const bindings = new VmBindingRuntime({
    vm: () => story.vm,
    tree: () => undefined,
    building: () => undefined,
    noteCall: () => {},
    diagnosticsAt: (record) => record,
    report: () => {},
    reported: () => 0,
  });
  const props = new PropResolver(bindings);
  const now = {
    simulating: false,
    live: true,
    moving: false,
    shows: false,
    hides: false,
    lag: 0,
    ended: false,
    bottom: false,
    beat: undefined as object | undefined,
    waits: false,
    stacks: [] as StreamStackWrite[],
    joined: [] as [string, StreamState][],
    closing: [] as [string, StreamState][],
    clears: [] as string[],
  };
  const log: unknown[][] = [];
  const owned: OwnedMotion[] = [];
  const turns: PageTurn[] = [];
  const sent: (() => void)[] = [];
  const leaving: Element[] = [];
  const tree = new ElementTree({ nodePath: () => undefined, isSlotPath: () => false, isMarked: () => false }, { marks: () => false }, () => false);
  const root = tree.create(null, "root", "div", "");
  tree.root = root;
  const layout = tree.create(root, "layout", "div", "phone");
  let ids = 0;
  const create = (parent: Element, name: string, before?: Element | null) => tree.create(parent, `${name}${(ids += 1)}`, "div", name, before);
  const draft = create(layout, "draft");
  const updateElement = (el: Element, patch: ElementState) => void log.push(["set", el.id, { ...patch.style, ...patch.attributes }]);
  const dom = new SparkleDomRenderer<ReactiveScope>(bindings, props, {
    createElement: (parent, { name = "" }, before) => create(parent, name, before),
    updateElement: () => {},
    createImage: () => {},
    mountChildren: (parent: Element, children: BodyNode[], scope: ReactiveScope) => void reconciler.mountChildren(parent, children, scope, null),
    created: () => {},
    mounted: () => {},
    listen: () => {},
  });
  const withDescendants = (el: Element): Element[] => [el, ...el.children.flatMap(withDescendants)];
  const destroy = (el: Element) => {
    reconciler.elementsGone(withDescendants(el));
    el.remove();
  };
  const contents = new Map<Element, Set<string>>();
  const timeline = {
    moving: () => now.moving,
    styled: (event: string) => (event === "show" ? now.shows : now.hides),
    arrive: () => {},
    arrivesInGroup: () => {},
    comesBack: () => {},
    dropHeldBack: () => false,
    leavesAtOnce: () => false,
    retireElement: (el: Element) => void leaving.push(el),
    contentsOf: (el: Element) => contents.get(el) ?? contents.set(el, new Set()).get(el)!,
    finishLeaves: (kind: string, within: (el: Element) => boolean) => void log.push(["finish", kind, within(draft), within(layout.children[1]!)]),
    presenceMark: () => ({ "data-presence": "show" }),
    present: (elements: Element[], event: string) => {
      log.push(["present", event, ...elements.map(({ id }) => id)]);
      return Promise.resolve();
    },
  };
  const reconciler: ReactiveTreeReconciler = new ReactiveTreeReconciler(
    bindings,
    props,
    new ControlFlow(bindings, props),
    dom,
    timeline as never,
    { relimit: () => {}, screenEdits: 0 },
    {
      program: () => ({ sparkle: { components: { badge } } }) as unknown as SparkProgram,
      nodePath: () => undefined,
      slotPlace: (outer: unknown) => outer,
      updateElement: () => {},
      destroyElement: destroy,
    } as never,
  );
  const streams = new Map([["phone/0", state]]);
  const recorder = {
    get ended() {
      return now.ended;
    },
    stream: (key: string) => streams.get(key),
    record: () => now.stacks,
    resolvedTemplate: () => BUBBLE,
    originWord: (_node: unknown, entry: StreamEntry) => entry.from,
    avatarOf: ({ speaker }: StreamEntry) => (speaker ? `${speaker}_face` : ""),
    end: () => now.joined,
    takeClosing: () => now.closing,
    forgetClosing: () => void log.push(["forget closing"]),
    loaded: () => void log.push(["loaded"]),
  } as unknown as StreamRecorder;
  const composer = {
    composingBeat: () => now.beat as never,
    holds: { addCleared: () => {} } as never,
    composeDisplay: (work: () => void) => void work(),
    afterSent: (work: (number: number) => void) => void sent.push(() => work(LINE)),
    follow: (number: number | undefined, work: () => void) => {
      log.push(["follow", number]);
      work();
    },
  };
  const motions = {
    own: (_beat: unknown, motion: OwnedMotion) => void owned.push(motion),
    stage: () => {},
    afterLeave: (work: () => void) => work(),
    onTurn: (_beat: unknown, _words: boolean, turn: PageTurn) => void turns.push(turn),
    leadTime: () => 0,
    moveLayout: () => {
      log.push(["move layout"]);
      return Promise.resolve();
    },
    resumeTime: ({ time, lag }: { time?: number; lag?: number }, fresh: boolean) =>
      (time === undefined ? undefined : [time, lag, fresh].join()) as never,
  };
  const layouts = { get: () => ({ element: layout }) } as never;
  const views = new StreamEntryViews(
    {
      recorder,
      layouts,
      tree,
      reconciler,
      timeline: timeline as never,
      motions,
      composer: composer as never,
      image: { writeStyle: (_target: string, el: Element, asset: string | undefined) => void log.push(["avatar", el.id, asset]) } as never,
    },
    { updateElement, updateElementUncounted: updateElement },
  );
  const rooms = {
    hold: (el?: Element) => void log.push(["hold", el?.id]),
    holdOnce: () => void log.push(["hold once"]),
    holdEachLine: () => void log.push(["hold each line"]),
    keeps: (el: Element) => el === draft,
    rewriteNext: (affected?: (el: Element) => boolean) => void log.push(["rewrite rooms", affected?.(draft)]),
  };
  const channel = new StreamChannel(
    {
      recorder,
      views,
      rooms,
      layouts,
      tree,
      reconciler,
      timeline: timeline as never,
      motions,
      composer: composer as never,
      swaps: { pagesWait: () => now.waits },
      clears: { end: () => void log.push(["end clears"]), liveKey: () => undefined, targets: () => now.clears } as never,
      settings: { stackAtMount: () => (now.bottom ? "bottom" : "top") } as never,
      text: {
        change: (reason: string, targets: string[]) => void log.push([reason, ...targets]),
        empty: (target: string, within: (el: Element) => boolean) => void log.push(["empty", target, within(draft), within(layout.children[1]!)]),
        writeElements: (id: string, elements: Element[], events: TextInstruction[], instant: boolean, time: unknown, shown: number, _uncounted: boolean, held: boolean, clock?: { words: number }) =>
          void log.push(["text", id === elements[0]!.id && id, events.map(({ text }) => text).join(""), instant ? "whole" : held ? "held" : "timed", time, shown, ...(clock ? [clock.words] : [])]),
      } as never,
    },
    { simulating: () => now.simulating, storyLag: () => now.lag, partTargetLive: () => now.live, updateElement },
  );
  const mount = (key = "phone/0"): MountedStream => {
    const at = create(layout, "stream");
    tree.noteStream(at);
    const mounted: MountedStream = {
      at: { layout: "phone", index: 0 },
      key,
      element: at,
      node: NODE,
      scope: makeScope({}),
      entries: [],
      rendered: [],
      bottom: false,
    };
    channel.mounted(mounted);
    return mounted;
  };
  const took = (...kinds: string[]) => log.splice(0).filter(([kind]) => kinds.length === 0 || kinds.includes(kind as string));
  const wrote = () => took("text").map(([, , words, how]) => `${words}: ${how}`);
  const sets = (attribute: string) =>
    took("set").flatMap(([, id, patch]) => (Object.hasOwn(patch as object, attribute) ? [[id, (patch as Record<string, unknown>)[attribute]]] : []));
  const set = (next: StreamState) => {
    for (const key of Object.keys(state) as (keyof StreamState)[]) delete state[key];
    Object.assign(state, next);
  };
  const clearTo = (entries: StreamEntry[], more: Partial<StreamState> = {}) =>
    set({ entries, current: entries.filter(({ carried }) => carried).length, cleared: (state.cleared ?? 0) + 1, ...more });
  const leave = () => leaving.splice(0).forEach(destroy);
  const run = async () => {
    for (const motion of owned.splice(0)) {
      await motion.start();
      motion.finish();
    }
  };
  return { channel, views, streams, state, set, clearTo, now, tree, layout, draft, mount, took, wrote, sets, leaving, leave, owned, turns, run, sent, held: story.held };
}

const carry = (entry: StreamEntry): StreamEntry => ({ ...entry, carried: true });

describe("an entry that leaves its stream", () => {
  test("releases every value its scope holds once its exit has ended, and not before", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    const mount = t.mount();
    t.channel.show(false);
    expect(t.held()).toBe(2);
    t.now.moving = true;
    t.now.hides = true;
    const [one, two] = mount.element.children;
    t.clearTo([carry(entryOf(1, "two"))]);
    t.channel.show(false);
    expect(t.leaving).toEqual([one]);
    expect(t.held()).toBe(2);
    t.leave();
    expect(t.held()).toBe(1);
    t.clearTo([]);
    t.channel.show(false);
    expect(t.leaving).toEqual([two]);
    expect(t.held()).toBe(1);
    t.leave();
    expect(t.held()).toBe(0);
    expect(mount.element.children).toEqual([]);
  });

  test("releases them at once when nothing animates, and when a rewind takes the entry back", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two"), entryOf(2, "three")], current: 2 });
    const mount = t.mount();
    t.channel.show(false);
    expect(t.held()).toBe(3);
    t.set({ entries: [entryOf(0, "one")], current: 0 });
    t.channel.restore();
    expect([t.held(), mount.element.children.length]).toEqual([1, 1]);
    t.clearTo([entryOf(3, "four")]);
    t.channel.show(false);
    expect([t.held(), mount.element.children.length]).toEqual([1, 1]);
    t.clearTo([]);
    t.channel.show(false);
    expect(t.held()).toBe(0);
  });

  test("the entries that enter hold their own while the ones that leave still hold theirs",  () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    t.mount();
    t.channel.show(false);
    t.now.moving = true;
    t.now.hides = true;
    t.now.beat = {};
    t.clearTo([entryOf(2, "three")]);
    t.channel.show(false);
    expect(t.held()).toBe(3);
    t.leave();
    expect(t.held()).toBe(1);
  });
});

describe("what a stream draws", () => {
  test("a stream that mounts before its beat shows draws the earlier entries whole, and the beat adds the last one in its time", () => {
    const t = streamOf({ entries: [entryOf(0, "one", { speaker: "mia" }), entryOf(1, "two", { speaker: "mia" })], current: 1 });
    const mount = t.mount();
    expect(t.took("text", "avatar")).toEqual([
      ["text", expect.any(String), "one", "whole", undefined, 0],
      ["avatar", expect.any(String), "mia_face"],
    ]);
    const [first] = mount.element.children;
    t.now.lag = 5;
    t.channel.show(false, 40);
    expect(t.took("text")).toEqual([["text", expect.any(String), "two", "timed", "40,5,true", 0]]);
    expect(mount.element.children[0]).toBe(first);
    t.channel.show(false, 40);
    expect(t.wrote()).toEqual([]);
    expect(mount.entries.map(({ repeated }) => Boolean(repeated))).toEqual([false, true]);
    expect(mount.latest).toBe(mount.entries[1]);
  });

  test("the last entry alone is marked as the latest one, and as being typed until its words are typed", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    const mount = t.mount();
    t.channel.show(false, 0);
    const [one] = mount.element.children;
    expect(t.sets("data-latest").at(-1)).toEqual([one!.id, ""]);
    t.state.entries = [...t.state.entries, entryOf(1, "two")];
    t.state.current = 1;
    t.channel.show(false, 1);
    const two = mount.element.children[1]!;
    const log = t.took("set");
    expect(log).toContainEqual(["set", one!.id, { "data-latest": null }]);
    expect(log).toContainEqual(["set", two.id, { "data-latest": "" }]);
    expect(log).toContainEqual(["set", two.id, { "data-typing": "" }]);
    t.channel.typed();
    expect(t.sets("data-typing")).toEqual([[one!.id, null], [two.id, null]]);
    t.channel.typed();
    t.channel.remounted((el) => el.name === "dialogue", () => false, () => false);
    expect(t.sets("data-typing")).toEqual([]);
  });

  test("an entry held for a line ahead is drawn hidden with its words, and shown in place at its beat", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two", { speaker: "mia" })], current: 0, reserved: 1 });
    const mount = t.mount();
    t.channel.show(false);
    const log = t.took();
    const [, two] = mount.element.children;
    expect(log.filter(([kind]) => kind === "text").map(([, , words, how]) => [words, how])).toEqual([["one", "timed"], ["two", "held"]]);
    expect(log).toContainEqual(["set", two!.id, { visibility: "hidden", "data-latest": null }]);
    expect(log).not.toContainEqual(["set", two!.id, { "data-typing": "" }]);
    expect(log.filter(([kind]) => kind === "avatar").map(([, , asset]) => asset)).toEqual([undefined, "mia_face"]);
    expect(mount.latest).toBe(mount.entries[0]);
    t.set({ entries: t.state.entries, current: 1 });
    t.channel.show(false, 9);
    expect(mount.element.children[1]).toBe(two);
    const shown = t.took();
    expect(shown).toContainEqual(["set", two!.id, { visibility: null }]);
    expect(shown).toContainEqual(["set", two!.id, { "data-typing": "" }]);
    expect(shown.filter(([kind]) => kind === "avatar")).toEqual([]);
    expect(shown.filter(([kind]) => kind === "text")).toEqual([["text", expect.any(String), "two", "timed", "9,0,false", 0]]);
  });

  test("the beat's stack marks the stream and the entries it holds for lines ahead", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 0, reserved: 1 });
    const mount = t.mount();
    t.channel.show(false);
    t.took();
    const [, two] = mount.element.children;
    t.now.stacks = [{ key: "phone/0", stack: "bottom" }, { key: "gone/0", stack: "bottom" }];
    t.channel.record({} as Instructions);
    expect(t.took()).toEqual([
      ["set", mount.element.id, { "data-stream-stack": "bottom" }],
      ["set", two!.id, { "data-stream-reserved": "" }],
    ]);
    t.channel.record({} as Instructions);
    expect(t.took()).toEqual([]);
    t.set({ entries: [...t.state.entries, entryOf(2, "three")], current: 1, reserved: 1 });
    t.channel.show(false);
    expect(t.sets("data-stream-reserved")).toEqual([[two!.id, null], [mount.element.children[2]!.id, ""]]);
    t.channel.restore();
    expect(t.sets("data-stream-stack")).toEqual([[mount.element.id, null]]);
    t.set({ entries: t.state.entries, current: 2 });
    t.channel.show(false);
    expect(t.sets("data-stream-reserved")).toEqual([]);
  });

  test("a saved look is put on an entry's elements, and an empty value takes it off", () => {
    const t = streamOf({
      entries: [entryOf(0, "one")],
      current: 1,
      styles: { 0: { dialogue: { opacity: "0.5", color: "" }, bubble: { width: "1px" } } },
      attributes: { 0: { dialogue: { open: "" } } },
    });
    const mount = t.mount();
    const bubble = mount.element.children[0]!;
    const words = bubble.children.find(({ name }) => name === "dialogue")!;
    const looks = t.took("set").filter(([, , patch]) => ["opacity", "width", "open"].some((key) => Object.hasOwn(patch as object, key)));
    expect(looks).toEqual([
      ["set", words.id, { opacity: "0.5", color: null }],
      ["set", bubble.id, { width: "1px" }],
      ["set", words.id, { open: null }],
    ]);
  });

  test("a restored stream writes its last entry whole again, with no arrival", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    t.mount();
    t.channel.show(false);
    t.took();
    t.now.moving = true;
    t.now.shows = true;
    t.channel.restore();
    const log = t.took();
    expect(log.filter(([kind]) => kind === "text").map(([, , words, how]) => `${words}: ${how}`)).toEqual(["one: whole", "two: whole"]);
    expect(log.some(([kind]) => kind === "present")).toBe(false);
  });

  test("an entry arrives with the beat that adds it, and not in one shown at once", async () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    const mount = t.mount();
    t.now.moving = true;
    t.now.shows = true;
    t.channel.show(false);
    expect(t.took("present")).toEqual([["present", "show", mount.element.children[0]!.id]]);
    t.now.beat = {};
    t.state.entries = [...t.state.entries, entryOf(1, "two")];
    t.state.current = 1;
    t.channel.show(false);
    const two = mount.element.children[1]!.id;
    expect(t.sets("data-presence")).toEqual([[two, "show"]]);
    expect(t.owned.map(({ phase }) => phase)).toEqual(["arrive"]);
    t.owned[0]!.settle();
    expect(t.sets("data-presence")).toEqual([[two, null]]);
    await t.run();
    expect(t.took("present")).toEqual([["present", "show", two]]);
    t.state.entries = [...t.state.entries, entryOf(2, "three")];
    t.state.current = 2;
    t.channel.show(true);
    expect([t.owned, t.wrote()]).toEqual([[], ["three: whole"]]);
  });

  test("a joined entry moves from the element it names, which is marked until the beat is sent", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    const mount = t.mount();
    t.channel.show(false);
    t.now.moving = true;
    t.now.shows = true;
    t.now.beat = {};
    const reply = entryOf(1, "reply", { from: "draft" });
    t.set({ entries: [...t.state.entries, reply, entryOf(2, "two")], current: 2, joined: reply });
    t.took();
    t.channel.show(false);
    const joined = mount.element.children[1]!.id;
    expect(t.sets("data-stream-from")).toEqual([[joined, t.draft.id]]);
    expect(t.owned.map(({ phase }) => phase)).toEqual(["leave", "arrive"]);
    t.sent.splice(0).forEach((work) => work());
    expect(t.took("follow", "set")).toEqual([
      ["follow", LINE],
      ["set", joined, { "data-stream-from": null }],
    ]);
  });
});

describe("a stream that empties and goes on", () => {
  test("keeps the elements of the entries it carries, and marks them", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    const mount = t.mount();
    t.channel.show(false);
    const kept = mount.element.children[1]!;
    t.took();
    t.clearTo([carry(entryOf(1, "two")), entryOf(2, "three")]);
    t.channel.show(false);
    expect(mount.element.children[0]).toBe(kept);
    const log = t.took();
    expect(log.filter(([kind]) => kind === "text").map(([, , words]) => words)).toEqual(["three"]);
    expect(log).toContainEqual(["set", kept.id, { "data-carried": "" }]);
  });

  test("draws every entry again when one it carries is not on the screen", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    const mount = t.mount();
    t.channel.show(false);
    const before = [...mount.element.children];
    t.took();
    t.clearTo([carry(entryOf(7, "seven")), carry(entryOf(1, "two")), entryOf(8, "eight")]);
    t.channel.show(false);
    expect(mount.element.children.some((el) => before.includes(el))).toBe(false);
    expect(t.wrote()).toEqual(["seven: whole", "two: whole", "eight: timed"]);
  });

  test("goes on in the elements of a carried entry whose words grow, and draws it again for another speaker", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    const mount = t.mount();
    t.channel.show(false);
    const kept = mount.element.children[1]!;
    t.took();
    t.clearTo([carry(entryOf(1, "two and more", { shown: { dialogue: 1 } }))], { current: 0 });
    t.channel.show(false, 3);
    expect(mount.element.children).toEqual([kept]);
    expect(t.took("text")).toEqual([["text", expect.any(String), "two and more", "timed", "3,0,true", 1]]);
    t.clearTo([carry(entryOf(1, "two and more yet", { speaker: "sam" }))], { current: 0 });
    t.channel.show(false, 4);
    expect(mount.element.children).toHaveLength(1);
    expect(mount.element.children[0]).not.toBe(kept);
    expect(t.wrote()).toEqual(["two and more yet: timed"]);
  });

  test("its new entries go in with the ones that leave, and its marks with them", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    const mount = t.mount();
    t.channel.show(false);
    t.now.moving = true;
    t.now.shows = true;
    t.now.hides = true;
    t.now.beat = {};
    const [one, kept] = mount.element.children as [Element, Element];
    t.took();
    t.clearTo([carry(entryOf(1, "two")), entryOf(2, "three")]);
    t.channel.show(false, 8);
    expect([t.leaving, t.turns, mount.awaitingLeave]).toEqual([[one], [], undefined]);
    expect(t.owned.map(({ phase, together }) => [phase, together])).toEqual([["arrive", true]]);
    const log = t.took();
    expect(log).toContainEqual(["set", kept.id, { "data-carried": "" }]);
    expect(log.filter(([kind]) => kind === "text").map(([, , words]) => words)).toEqual(["three"]);
  });

  test("where its page waits, its new entries are held until the page turns, and are shown as the latest line has them", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    const mount = t.mount();
    t.channel.show(false);
    t.now.moving = true;
    t.now.hides = true;
    t.now.beat = {};
    const kept = mount.element.children[1]!;
    t.now.waits = true;
    t.took();
    t.clearTo([carry(entryOf(1, "two")), entryOf(2, "three", { from: "draft" })]);
    t.channel.show(false, 8);
    expect(t.wrote()).toEqual([]);
    expect(mount.awaitingLeave).toBe(true);
    t.channel.show(false, 9);
    expect(mount.awaitingLeave).toBe(true);
    expect(t.turns).toHaveLength(1);
    t.turns[0]!(false);
    expect(mount.awaitingLeave).toBe(false);
    const log = t.took();
    expect(log).toContainEqual(["set", kept.id, { "data-carried": "" }]);
    expect(log.filter(([kind]) => kind === "text")).toEqual([["text", expect.any(String), "three", "timed", "9,0,true", 0]]);
  });

  test("a page settled before it turns is shown whole, and a stream that is gone by then stays gone", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    const mount = t.mount();
    t.channel.show(false);
    t.now.moving = true;
    t.now.hides = true;
    t.now.waits = true;
    t.now.beat = {};
    t.took();
    t.clearTo([entryOf(1, "two")]);
    t.channel.show(false);
    t.turns.splice(0)[0]!(true);
    expect(t.wrote()).toEqual(["two: whole"]);
    t.clearTo([entryOf(2, "three")]);
    t.channel.show(false);
    mount.element.remove();
    t.turns.splice(0)[0]!(false);
    expect(t.took("text")).toEqual([]);
  });

  test.each(["there", "gone"])("a page that waits marks the element its new entry comes from until the page turns, with its stream still %s", (stream) => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    const mount = t.mount();
    t.channel.show(false);
    Object.assign(t.now, { moving: true, hides: true, shows: true, waits: true, beat: {} });
    t.took();
    t.clearTo([entryOf(1, "two", { from: "draft" })]);
    t.channel.show(false);
    expect(t.sets("data-stream-origin")).toEqual([[t.draft.id, ""]]);
    if (stream === "gone") {
      mount.element.remove();
    }
    t.turns.splice(0)[0]!(false);
    t.sent.splice(0).forEach((work) => work());
    expect(t.sets("data-stream-origin")).toEqual([[t.draft.id, null]]);
  });
});

describe("the end of a story, and a layout that closes", () => {
  const joining = () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    const mount = t.mount();
    t.channel.show(false);
    t.took();
    const reply = entryOf(1, "reply", { from: "draft" });
    t.set({ entries: [entryOf(0, "one"), reply], current: 1, joined: reply, ended: true });
    return { ...t, mount };
  };

  test("the line that waited joins at once, after the emptied elements are cleared", () => {
    const t = joining();
    t.now.joined = [["phone/0", t.state]];
    t.now.clears = ["draft"];
    t.channel.end();
    expect(t.took()).toEqual([]);
    t.now.ended = true;
    t.channel.end();
    const log = t.took();
    expect(log.slice(0, 3)).toEqual([["end clears"], ["line clear", "draft"], ["finish", "text", true, false]]);
    expect(log.filter(([kind]) => kind === "text").map(([, , words, how]) => `${words}: ${how}`)).toContain("reply: whole");
    expect(t.mount.element.children).toHaveLength(2);
  });

  test("a closing layout joins it in the layout and moves it from the element it names", async () => {
    const t = joining();
    t.now.closing = [["phone/0", t.state]];
    t.now.clears = ["draft"];
    expect(t.channel.joinBeforeClose("phone", true)).toBeUndefined();
    expect(t.mount.element.children).toHaveLength(1);
    t.now.moving = true;
    t.now.beat = {};
    const moved = t.channel.joinBeforeClose("phone", false);
    expect(moved).toBeInstanceOf(Promise);
    const log = t.took();
    expect(log).toContainEqual(["empty", "draft", true, false]);
    expect(log).toContainEqual(["set", t.mount.element.children[1]!.id, { visibility: null, "data-stream-from": t.draft.id }]);
    expect(log.at(-1)).toEqual(["move layout"]);
    t.now.moving = false;
    expect(t.channel.joinBeforeClose("phone", false)).toBeUndefined();
    t.now.closing = [];
    expect(t.channel.joinBeforeClose("phone", false)).toBeUndefined();
  });

  test("an entry the joined stream no longer has goes as it joins", () => {
    const t = joining();
    t.now.ended = true;
    t.set({ entries: [entryOf(5, "five")], current: 0, joined: entryOf(5, "five"), ended: true });
    t.now.joined = [["phone/0", t.state]];
    t.channel.end();
    expect([t.mount.element.children.length, t.held()]).toEqual([1, 1]);
    expect(t.wrote()).toContain("five: whole");
  });
});

describe("elements that were replaced", () => {
  test("an entry with a replaced element is written again with its marks and its reveal, and no other is", () => {
    const t = streamOf({ entries: [entryOf(0, "one", { speaker: "mia" }), carry(entryOf(1, "two", { speaker: "mia" }))], current: 1 });
    const mount = t.mount();
    t.channel.show(false, 5);
    t.took();
    const second = mount.element.children[1]!;
    const within = (el: Element) => el === second || el.parent === second;
    t.channel.remounted(within, () => false, () => false);
    const log = t.took();
    expect(log.filter(([kind]) => kind === "text")).toEqual([["text", expect.any(String), "two", "timed", "5,0,false", 0]]);
    expect(log.filter(([kind]) => kind === "avatar")).toHaveLength(1);
    expect(log.filter(([kind]) => kind === "set").map(([, , patch]) => patch)).toEqual([
      { "data-latest": "" },
      { "data-carried": "" },
      { "data-speaker-repeated": "" },
      { "data-typing": "" },
    ]);
    t.channel.remounted((el) => el === mount.element, () => false, () => false);
    expect(t.took()).toEqual([]);
  });

  test("a rebuilt element gets its saved look back", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 1, styles: { 0: { dialogue: { opacity: "0.5" } } } });
    const mount = t.mount();
    t.took();
    const words = mount.element.children[0]!.children.find(({ name }) => name === "dialogue")!;
    t.channel.remounted(() => false, (el) => el === words, (el) => el === mount.element);
    expect(t.sets("opacity")).toEqual([[words.id, "0.5"]]);
    t.channel.remounted(() => false, () => false, (el) => el === mount.element);
    expect(t.sets("opacity")).toEqual([]);
  });

  test("words whose start moved are written again on the new clock", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 0 });
    t.mount();
    t.channel.show(false, 40);
    t.now.lag = 7;
    t.channel.retime(39, { line: 60, words: 60 });
    t.channel.retime(40, { line: 60, resize: 80, words: 80 });
    t.took();
    t.channel.remounted((el) => el.name === "dialogue", () => false, () => false);
    expect(t.took("text")).toEqual([["text", expect.any(String), "one", "timed", "60,7,false", 0, 80]]);
    t.streams.set("tablet/0", { entries: [entryOf(0, "one")], current: 0 });
    t.mount("tablet/0");
    expect(t.took("text")).toEqual([["text", expect.any(String), "one", "timed", "60,7,false", 0, 80]]);
  });

  test("an entry a rewind took back starts with the beat that adds it again", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    t.mount();
    t.channel.show(false, 5);
    t.set({ entries: [entryOf(0, "one")], current: 0 });
    t.channel.restore();
    t.took();
    t.set({ entries: [entryOf(0, "one"), entryOf(1, "two")], current: 1 });
    t.channel.show(false, 9);
    expect(t.took("text")).toEqual([["text", expect.any(String), "two", "timed", "9,0,true", 0]]);
  });
});

describe("which streams are drawn", () => {
  test("a simulated route draws nothing", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 1 });
    t.now.simulating = true;
    const mount = t.mount();
    t.channel.show(false);
    t.channel.restore();
    t.channel.end();
    expect([mount.entries, t.took("text")]).toEqual([[], []]);
    t.now.simulating = false;
    t.now.live = false;
    t.channel.show(false);
    expect(mount.entries).toEqual([]);
    t.now.live = true;
    t.channel.show(false);
    expect(mount.entries).toHaveLength(1);
  });

  test("a stream whose element is gone is dropped, and one set aside comes back", () => {
    const t = streamOf({ entries: [entryOf(0, "one")], current: 1 });
    const first = t.mount();
    const second = t.mount();
    expect(t.channel.mountedScope("phone/0")).toBe(first.scope);
    first.element.remove();
    expect(t.channel.mountedScope("phone/0")).toBe(second.scope);
    const back = t.channel.setMountsAside();
    expect(t.channel.active).toBe(false);
    back();
    expect(t.channel.active).toBe(true);
    second.element.remove();
    t.channel.show(false);
    expect([t.channel.active, t.channel.mountedScope("phone/0")]).toEqual([false, undefined]);
    t.mount();
    t.took();
    t.channel.forget();
    expect([t.channel.active, t.took()]).toEqual([false, [["forget closing"]]]);
  });

  test("words wait in the entry of the beat's own line, and anywhere outside a stream", () => {
    const t = streamOf({ entries: [entryOf(0, "one"), entryOf(1, "two"), entryOf(2, "three")], current: 1, reserved: 1 });
    const mount = t.mount();
    t.channel.show(false);
    const waits = mount.element.children.map((el) => t.channel.waits(el.children[0]!));
    expect(waits).toEqual([false, true, false]);
    expect(t.channel.waits(t.draft)).toBe(true);
    t.state.reserved = 2;
    expect(mount.element.children.map((el) => t.channel.waits(el))).toEqual([false, false, false]);
  });

  test("the rooms held for lines ahead are kept, held and written again through the stream", () => {
    const t = streamOf();
    t.channel.rewriteHeld((el) => el === t.draft);
    t.channel.hold(t.draft);
    expect(t.took()).toEqual([["rewrite rooms", true], ["hold", undefined], ["hold", t.draft.id]]);
    expect([t.channel.keepsRoom(t.draft), t.channel.keepsRoom(t.layout)]).toEqual([true, false]);
  });
});
