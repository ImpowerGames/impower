import type { BodyNode, ComponentNode, ElementNode, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { TableId, ValueRef, Vm } from "@impower/sparkdown/src/vm";
import { describe, expect, test } from "vitest";
import type { ImageInstruction, TextInstruction } from "../../src/game/core/types/Instruction";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { CastChannel } from "../../src/game/modules/ui/channels/CastChannel";
import type { CastRecorder, CastWrite } from "../../src/game/modules/ui/channels/CastRecorder";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { ControlFlow } from "../../src/game/modules/ui/reactive/ControlFlow";
import { PropResolver } from "../../src/game/modules/ui/reactive/PropResolver";
import { makeScope, type MountedCast, type ReactiveScope } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { ReactiveTreeReconciler } from "../../src/game/modules/ui/reactive/ReactiveTreeReconciler";
import { SparkleDomRenderer } from "../../src/game/modules/ui/reactive/SparkleDomRenderer";
import { VmBindingRuntime } from "../../src/game/modules/ui/reactive/VmBindingRuntime";
import type { CastEntry, CastState } from "../../src/game/modules/ui/types/CastState";

const hero = { kind: "binding", binding: { exprId: "hero", source: "hero", params: [], span: { line: 0, from: 0, to: 0 } } };

const element = (tag: string, rest: object = {}): ElementNode =>
  ({ kind: "element", tag, classes: [], props: {}, events: [], children: [], ...rest }) as unknown as ElementNode;

const badge = { kind: "component", name: "badge", params: ["who"], children: [element("label")] } as unknown as ComponentNode;

const ACTOR = element("box", {
  children: [element("portrait"), element("portrait"), element("dialogue"), element("badge", { params: [hero] })],
});

const NODE = { templates: [ACTOR] } as unknown as StreamNode;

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

const show = (asset: string): ImageInstruction => ({ control: "show", assets: [asset] });

const says = (text: string) => [{ control: "show", text }] as TextInstruction[];

const cardOf = (id: number, speaker: string, more: Partial<CastEntry> = {}): CastEntry =>
  ({ id, speaker, template: 0, image: { portrait: [show(`${speaker}@happy`)] }, ...more }) as CastEntry;

function castOf(entries: CastEntry[] = []) {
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
  const names = new Map<Element, string>();
  const log: unknown[][] = [];
  const now = { simulating: false, moving: false, exiting: false, shows: false, hides: false, queued: [] as CastWrite[], recorded: 0, marked: new Set<Element>() };
  const leaving: Element[] = [];
  const exits: ((cut?: boolean) => void)[] = [];
  let ids = 0;
  const dom = new SparkleDomRenderer<ReactiveScope>(bindings, props, {
    createElement: (parent, { type = "div", name = "" }, before) => {
      const el = new Element(parent, String((ids += 1)), type, name, before);
      names.set(el, name);
      return el;
    },
    updateElement: () => {},
    createImage: (parent) => parent,
    mountChildren: (parent: Element, children: BodyNode[], scope: ReactiveScope) =>
      void reconciler.mountChildren(parent, children, scope, null),
    created: () => {},
    mounted: () => {},
    listen: () => {},
  });
  const withDescendants = (el: Element): Element[] => [el, ...el.children.flatMap(withDescendants)];
  const destroy = (el: Element) => {
    reconciler.elementsGone(withDescendants(el));
    el.remove();
  };
  const timeline = {
    afterExits: (_roots: readonly Element[], work: (cut?: boolean) => void) => {
      if (now.exiting) {
        exits.push(work);
      }
      return now.exiting;
    },
    exitsWithin: () => now.exiting,
    moving: () => now.moving,
    styled: (event: string) => (event === "show" ? now.shows : now.hides),
    arrive: (elements: Element[]) => void log.push(["arrive", ...elements.map(({ id }) => id)]),
    arrivesInGroup: () => {},
    comesBack: () => {},
    dropHeldBack: () => false,
    dropExits: () => void exits.splice(0).forEach((work) => queueMicrotask(() => work(true))),
    leavesAtOnce: () => false,
    retireElement: (el: Element) => {
      el.remove();
      leaving.push(el);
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
  const root = new Element(null, "root", "div", "");
  const state: CastState = { entries, next: 9, beat: 1 };
  const casts = new Map([["main/0", state]]);
  const recorder = {
    cast: (key: string) => casts.get(key),
    entries: (layout: string, index: number) => casts.get(`${layout}/${index}`)?.entries ?? [],
    record: () => {
      now.recorded += 1;
      return now.queued;
    },
    templateOf: () => ACTOR,
    ownerOf: (asset: string) => asset.split("@")[0],
    holdsPicture: (_key: string, _owner: string, target: string) => target === "portrait",
  } as unknown as CastRecorder;
  const where = (elements: readonly Element[]) => elements.map((el) => `${names.get(el)}${el.parent!.children.indexOf(el)}`).join();
  const plain: string[] = [];
  const channel = new CastChannel(
    {
      recorder,
      tree: {
        attached: (el) => root.children.includes(el),
        entryTargets: (roots, target) => roots.flatMap(withDescendants).filter((el) => names.get(el) === target),
        writeCandidates: (name) => (plain.includes(name) ? [root] : []),
      },
      reconciler,
      timeline,

      clears: { drawingOf: () => "", emptiedCast: (_entry, _written, el) => now.marked.has(el) },
      styleImages: {
        followStyleImageElements: (elements, events) => void log.push(["follow", where(elements), events]),
        holdStyleImageElements: (elements, events) => void log.push(["hold", where(elements), events]),
      },
      image: {
        shown: (target) => ({ assets: [`plain ${target}`] }),
        shownIn: (events) => ({ assets: events.flatMap(({ assets }) => assets ?? []) }),
        writeTo: (target, elements, events, instant, time, view, exits) => {
          log.push(["image", target, where(elements), events && events.flatMap(({ assets }) => assets ?? []).join(), instant, time, view, exits]);
          return undefined as never;
        },
      },
      text: {
        writeElements: (id, elements, events, instant, time, shown) => {
          log.push(["text", id === elements[0]!.id, where(elements), events && events.map(({ text }) => text).join(""), instant, time, shown]);
          return undefined as never;
        },
      },
    },
    {
      simulating: () => now.simulating,
      timedPicture: ({ after, over }) => Boolean(after || over),
      updateElement: (el, { attributes }) => void log.push(["mark", el.id, attributes]),
    },
  );
  const mount = (key = "main/0"): MountedCast => {
    const at = new Element(root, String((ids += 1)), "div", "cast");
    const mounted: MountedCast = { key, element: at, node: NODE, scope: makeScope({}), views: new Map() };
    channel.mounted(mounted);
    return mounted;
  };
  const took = (...kinds: string[]) => log.splice(0).filter(([kind]) => kinds.length === 0 || kinds.includes(kind as string));
  const record = (image: Instructions["image"]) => {
    now.queued = [];
    channel.record({ image } as Instructions);
  };
  const queue = (...writes: Partial<CastWrite>[]) => {
    now.queued = writes.map((write) => ({ key: "main/0", id: 0, kind: "image", target: "portrait", ...write }) as CastWrite);
    channel.record({} as Instructions);
  };
  return { channel, state, casts, now, plain, root, mount, took, queue, record, endExits: (cut = false) => exits.splice(0).forEach((work) => work(cut)), leave: () => leaving.splice(0).forEach(destroy), leaving, held: story.held };
}

const drawn = (asset: string | null, at = "portrait0,portrait1") => ["image", "portrait", at, asset, true, undefined, undefined, undefined];

const emptied = ["text", true, "dialogue2", null, true, undefined, undefined];

const spoken = (words: string) => [emptied, ["text", true, "dialogue2", words, true, undefined, 0]];

describe("a card that leaves the cast", () => {
  test("releases every value its scope holds once its exit has ended, and not before", () => {
    const t = castOf([cardOf(0, "mia"), cardOf(1, "sam")]);
    const mount = t.mount();
    expect(t.held()).toBe(2);
    t.now.hides = true;
    t.now.moving = true;
    const [mia] = mount.element.children;
    t.state.entries.shift();
    t.channel.show(false);
    expect([...mount.views.keys()]).toEqual([1]);
    expect(t.leaving).toEqual([mia]);
    expect(t.held()).toBe(2);
    t.leave();
    expect(t.held()).toBe(1);
    t.state.entries.shift();
    t.channel.show(false);
    expect(t.held()).toBe(1);
    t.leave();
    expect(t.held()).toBe(0);
    expect(mount.element.children).toEqual([]);
  });

  test("releases them at once when nothing animates, and holds them twice when the character returns meanwhile", () => {
    const t = castOf([cardOf(0, "mia")]);
    t.mount();
    t.state.entries.shift();
    t.channel.show(false);
    expect(t.held()).toBe(0);
    t.state.entries.push(cardOf(1, "mia"));
    t.channel.show(false);
    expect(t.held()).toBe(1);
    t.now.hides = true;
    t.now.moving = true;
    t.state.entries.splice(0, 1, cardOf(2, "mia"));
    t.channel.show(false);
    expect(t.held()).toBe(2);
    t.leave();
    expect(t.held()).toBe(1);
  });
});

describe("a card whose picture a timed hide takes away (I-4090)", () => {
  const hides = (more: object = { after: 0.5 }): ImageInstruction[] => [{ control: "hide", ...more }];

  const hiding = (image = hides()) => {
    const mia = cardOf(0, "mia", { text: { dialogue: says("Hello.") } });
    const t = castOf([mia, cardOf(1, "sam")]);
    t.state.latest = "mia";
    const mount = t.mount();
    t.took();
    t.now.exiting = true;
    t.state.entries.shift();
    t.state.latest = "sam";
    mia.image = { portrait: hides({}) };
    t.queue({ image, exits: true, dropped: mia });
    t.record({ portrait: image });
    t.channel.show(false, 40);
    return { t, mia, mount, shown: () => [...mount.views.keys()] };
  };

  test("stays with its words and takes the hide with the line's time, until the exit ends", () => {
    const { t, mount, shown } = hiding();
    const card = mount.element.children[0]!;
    expect(t.took("image", "text")).toEqual([["image", "portrait", "portrait0,portrait1", "", false, 40, undefined, true]]);
    expect(shown()).toEqual([0, 1]);
    t.channel.show(false);
    expect(t.took("image", "text")).toEqual([]);
    expect(shown()).toEqual([0, 1]);
    t.endExits();
    expect(shown()).toEqual([1]);
    expect(mount.element.children).not.toContain(card);
    expect(t.held()).toBe(1);
  });

  test("is no longer marked as the latest speaker's when another speaks", () => {
    const { t, mount } = hiding();
    expect(t.took("mark")).toContainEqual(["mark", mount.element.children[0]!.id, { "data-speaker": "mia", "data-variant": null, "data-latest": null }]);
  });

  test("leaves by its own style once the exit has ended, and at once when the exit is cut short", () => {
    for (const cut of [false, true]) {
      const { t, shown } = hiding();
      t.now.hides = true;
      t.now.moving = true;
      t.endExits(cut);
      expect(shown()).toEqual([1]);
      expect(t.leaving.length).toBe(cut ? 0 : 1);
    }
  });

  test("goes at once when the hide has no time of its own, when nothing exits, and when the cast is drawn at once", () => {
    expect(hiding(hides({})).shown()).toEqual([1]);
    const still = hiding();
    still.t.channel.restore();
    expect(still.shown()).toEqual([1]);
    still.t.endExits();
    expect(still.shown()).toEqual([1]);
    const { t, mia, mount } = hiding(hides({}));
    t.state.entries.push({ ...mia, id: 2 });
    t.channel.show(false);
    t.now.exiting = false;
    const again = t.state.entries.pop()!;
    t.queue({ id: 2, image: hides(), exits: true, dropped: again });
    t.channel.show(false);
    expect([...mount.views.keys()]).toEqual([1]);
  });

  test("makes room at once for a new card of the same character, and for a cast drawn at once, whatever its style", () => {
    const drawnAtOnce = hiding();
    drawnAtOnce.t.now.hides = true;
    drawnAtOnce.t.now.moving = true;
    drawnAtOnce.t.channel.show(true);
    expect([drawnAtOnce.shown(), drawnAtOnce.t.leaving]).toEqual([[1], []]);
    const { t, shown } = hiding();
    t.now.hides = true;
    t.now.moving = true;
    t.state.entries.push(cardOf(2, "mia"));
    t.channel.show(false);
    expect(shown()).toEqual([1, 2]);
    expect(t.leaving).toEqual([]);
    t.endExits();
    expect(shown()).toEqual([1, 2]);
  });

  test("goes when a later line hides it again with no time, by its element or its character, and stays for any other hide", () => {
    for (const [target, image, cards] of [
      ["portrait", hides({}), [1]],
      ["mia", hides({}), [1]],
      ["mia", hides(), [0, 1]],
      ["sam", hides({}), [0, 1]],
      ["portrait", [...hides({}), show("sam@sad")], [1]],
      ["badge", hides({}), [0, 1]],
    ] as const) {
      const { t, shown } = hiding();
      t.record({ [target]: [...image] });
      t.channel.show(false);
      expect(shown()).toEqual(cards);
    }
  });

  test("stays until its exit ends when its words kept it for a line and a later line drops it, and goes at once when the hide had no time", () => {
    for (const [image, exiting, stays] of [
      [hides(), true, true],
      [hides(), false, false],
      [hides({}), true, false],
    ] as const) {
      const mia = cardOf(0, "mia", { text: { dialogue: says("Goodbye.") } });
      const t = castOf([mia]);
      const mount = t.mount();
      mia.image = { portrait: hides({}) };
      t.queue({ image, exits: true });
      t.record({ portrait: image });
      t.now.exiting = true;
      t.channel.show(false);
      t.took();
      delete mia.text;
      t.state.entries.splice(0, 1, cardOf(1, "sam"));
      t.queue({ kind: "text", target: "dialogue", text: null, dropped: mia });
      t.now.exiting = exiting;
      t.channel.show(false);
      expect([...mount.views.keys()].sort()).toEqual(stays ? [0, 1] : [1]);
      expect(t.took("text")).toEqual(stays ? [["text", true, "dialogue2", null, false, undefined, 0]] : []);
      t.endExits();
      expect([...mount.views.keys()]).toEqual([1]);
    }
  });

  test("takes a later line's hide in time in place of the one that is running", async () => {
    for (const target of ["portrait", "mia"]) {
      const { t, shown } = hiding();
      t.took();
      t.record({ [target]: hides({ over: 1 }) });
      t.channel.show(false, 50);
      expect(t.took("image")).toEqual([["image", "portrait", "portrait0,portrait1", "", false, 50, { picture: true }, true]]);
      await Promise.resolve();
      expect(shown()).toEqual([0, 1]);
      t.endExits();
      expect(shown()).toEqual([1]);
    }
  });

  test("is given a second hide in time once when its words kept it, and holds for it whether the line keeps or drops it", () => {
    for (const drops of [true, false]) {
      const mia = cardOf(0, "mia", { text: { dialogue: says("Goodbye.") } });
      const t = castOf([mia]);
      const mount = t.mount();
      mia.image = { portrait: hides({}) };
      t.queue({ image: hides({ over: 4 }), exits: true });
      t.now.exiting = true;
      t.channel.show(false);
      t.took();
      if (drops) {
        t.state.entries.shift();
      }
      t.queue({ image: hides({ over: 1 }), exits: false, ...(drops ? { dropped: mia } : {}) });
      t.record({ portrait: hides({ over: 1 }) });
      t.channel.show(false);
      expect(t.took("image").map((write) => write.at(-1))).toEqual([true]);
      if (!drops) {
        t.state.entries.shift();
        t.channel.show(false);
      }
      expect([...mount.views.keys()]).toEqual([0]);
      t.endExits();
      expect([...mount.views.keys()]).toEqual([]);
    }
  });

  test("takes a hide of its character while its words keep it in the cast", () => {
    for (const [image, exits] of [
      [hides({ over: 1 }), true],
      [hides({}), false],
    ] as const) {
      const mia = cardOf(0, "mia", { text: { dialogue: says("Goodbye.") } });
      const t = castOf([mia]);
      const mount = t.mount();
      mia.image = { portrait: hides({}) };
      t.queue({ image: hides({ over: 4 }), exits: true });
      t.now.exiting = true;
      t.channel.show(false);
      t.took();
      t.record({ mia: image });
      t.channel.show(false, 50);
      expect(t.took("image")).toEqual([["image", "portrait", "portrait0,portrait1", "", false, 50, { picture: true }, exits]]);
      expect([...mount.views.keys()]).toEqual([0]);
    }
  });

  test("gives way to a card that a later line shows and hides in time for the same character", () => {
    const { t, shown } = hiding();
    t.queue({ id: 2, image: [show("mia@sad"), ...hides()], exits: true, dropped: cardOf(2, "mia") });
    t.channel.show(false);
    expect(shown()).toEqual([1, 2]);
  });

  test("is drawn for a picture that the same line shows and hides in time", () => {
    const t = castOf([cardOf(1, "sam")]);
    const mount = t.mount();
    t.took();
    const image = [show("mia@happy"), ...hides()];
    t.now.exiting = true;
    t.queue({ image, exits: true, dropped: cardOf(0, "mia", { image: { portrait: hides({}) } }) });
    t.channel.show(false);
    expect([...mount.views.keys()]).toEqual([1, 0]);
    expect(t.took("image")).toEqual([["image", "portrait", "portrait0,portrait1", "mia@happy", false, undefined, undefined, true]]);
    t.endExits();
    expect([...mount.views.keys()]).toEqual([1]);
  });

  test("is not ended by a hide with no time that was queued and then dropped, and is ended by one queued before another line", () => {
    for (const drop of ["forget", "restore", "showText", undefined] as const) {
      const mia = cardOf(0, "mia");
      const t = castOf([mia]);
      const mount = t.mount();
      t.queue({ image: hides(), exits: true });
      t.channel.show(false);
      t.record({ portrait: hides({}) });
      if (drop) {
        t.channel[drop]();
      }
      t.record({});
      t.now.exiting = true;
      t.state.entries.shift();
      t.channel.show(false);
      expect([...mount.views.keys()], drop).toEqual(drop ? [0] : []);
    }
  });

  test("stays when its entry comes back before the exit ends", () => {
    const { t, mia, shown } = hiding();
    t.state.entries.push({ ...mia, image: { portrait: [show("mia@sad")] } });
    t.channel.show(false);
    t.endExits();
    expect(shown()).toEqual([0, 1]);
  });

  test("gets its words again when the story redraws a part of it, and its picture keeps leaving", () => {
    const { t, mount } = hiding();
    t.took();
    t.channel.rewrite(mount, 0, mount.views.get(0)!);
    expect(t.took("image", "text")).toEqual(spoken("Hello."));
  });
});

describe("what a cast draws", () => {
  test("a cast that mounts draws each card with its marks, its picture and its words at once", () => {
    const t = castOf([cardOf(0, "mia", { variant: "left", text: { dialogue: says("Hello.") } })]);
    t.state.latest = "mia";
    const mount = t.mount();
    const [card] = mount.element.children;
    expect(t.took()).toEqual([
      ["mark", card!.id, { "data-speaker": "mia", "data-variant": "left", "data-latest": "" }],
      drawn("mia@happy"),
      ...spoken("Hello."),
    ]);
    expect(mount.views.get(0)!.scope.place).toEqual({ outer: undefined, entry: true });
    t.channel.show(false);
    expect(t.took()).toEqual([]);
    t.state.latest = "sam";
    t.channel.show(false);
    expect(t.took()).toEqual([["mark", card!.id, { "data-speaker": "mia", "data-variant": "left", "data-latest": null }]]);
  });

  test("a beat's writes reach the card with the beat's time, its view and its words so far, and only once", () => {
    const t = castOf([cardOf(0, "mia", { text: { dialogue: says("Hello.") } })]);
    t.mount();
    t.took();
    const view = { picture: true };
    t.queue({ image: [show("mia@sad")], view, exits: false }, { kind: "text", target: "dialogue", text: says("Hello."), shown: 3 });
    t.channel.show(false, 40);
    expect(t.took()).toEqual([
      ["hold", "portrait0,portrait1", [show("mia@happy")]],
      ["image", "portrait", "portrait0,portrait1", "mia@sad", false, 40, view, false],
      emptied,
      ["text", true, "dialogue2", "Hello.", false, 40, 3],
    ]);
    t.channel.show(false, 41);
    expect(t.took()).toEqual([]);
    t.queue({ kind: "text", target: "dialogue", text: says("Hello."), shown: 3 });
    t.channel.show(true);
    expect(t.took()).toEqual(spoken("Hello."));
  });

  test("a later write of one element replaces the queued one, and each cast and card takes its own", () => {
    const t = castOf([cardOf(0, "mia"), cardOf(1, "sam")]);
    t.casts.set("side/0", { entries: [cardOf(0, "kit")], next: 1, beat: 1 });
    t.mount();
    t.mount("side/0");
    t.took();
    t.queue({ image: [show("a")] }, { image: [show("b")] }, { id: 1, image: [show("c")] }, { key: "side/0", image: [show("d")] });
    t.channel.show(false);
    expect(t.took("image").map(([, , , asset]) => asset)).toEqual(["b", "c", "d"]);
  });

  test("a move that shows no picture follows the picture its elements have", () => {
    const t = castOf([cardOf(0, "mia")]);
    t.mount();
    t.took();
    const move = [{ control: "animate", to: "left" }] as unknown as ImageInstruction[];
    t.queue({ image: move });
    t.channel.show(false);
    expect(t.took("follow", "hold")).toEqual([["follow", "portrait0,portrait1", move]]);
    delete t.state.entries[0]!.image;
    t.queue({ image: [{ control: "hide" }], exits: true });
    t.channel.show(false);
    expect(t.took("follow", "hold", "image")).toEqual([
      ["hold", "portrait0,portrait1", null],
      ["image", "portrait", "portrait0,portrait1", "", false, undefined, undefined, true],
    ]);
  });

  test("what a card no longer holds is taken off its elements", () => {
    const t = castOf([cardOf(0, "mia", { text: { dialogue: says("Hello.") } })]);
    t.mount();
    t.took();
    delete t.state.entries[0]!.image;
    delete t.state.entries[0]!.text;
    t.channel.show(false);
    expect(t.took()).toEqual([drawn(null), ["text", true, "dialogue2", null, true, undefined, 0]]);
    t.channel.show(false);
    expect(t.took()).toEqual([]);
  });

  test("an emptied element is written apart from one that keeps its picture", () => {
    const t = castOf([cardOf(0, "mia")]);
    const mount = t.mount();
    t.took();
    t.now.marked.add(mount.element.children[0]!.children[1]!);
    t.state.entries[0]!.emptied = ["image|portrait"];
    t.channel.show(false);
    expect(t.took()).toEqual([drawn("mia@happy", "portrait0"), drawn(null, "portrait1")]);
    t.queue({ image: null, only: "marked" });
    t.channel.show(false);
    expect(t.took("image").map(([, , at, asset]) => [at, asset])).toEqual([["portrait1", null]]);
    delete t.state.entries[0]!.emptied;
    t.state.entries[0]!.places = { "image|portrait": ["here"] };
    t.channel.show(false);
    expect(t.took("image").map(([, , at, asset]) => [at, asset])).toEqual([["portrait0", "mia@happy"], ["portrait1", null]]);
    t.now.marked.add(mount.element.children[0]!.children[0]!);
    t.state.entries[0]!.places = { "image|portrait": ["here", "there"] };
    t.channel.show(false);
    expect(t.took("image").map(([, , at, asset]) => [at, asset])).toEqual([["portrait0,portrait1", null]]);
  });

  test("a card added by a beat arrives when its cast has a motion for it, and one drawn at once does not", () => {
    const t = castOf();
    const mount = t.mount();
    const add = (instant: boolean) => {
      t.state.entries.push(cardOf(t.state.entries.length, "mia"));
      t.channel.show(instant);
      return t.took("arrive");
    };
    t.now.shows = true;
    expect(add(false)).toEqual([]);
    t.now.moving = true;
    expect(add(true)).toEqual([]);
    expect(add(false)).toEqual([["arrive", mount.element.children[2]!.id]]);
    t.now.shows = false;
    expect(add(false)).toEqual([]);
  });
});

describe("when a cast draws", () => {
  test("a simulated route is recorded, and nothing is drawn or queued", () => {
    const t = castOf([cardOf(0, "mia")]);
    t.now.simulating = true;
    const mount = t.mount();
    t.queue({ image: [show("mia@sad")] });
    t.channel.show(false);
    t.channel.showText();
    t.channel.restore();
    expect([t.took(), mount.views.size, t.now.recorded]).toEqual([[], 0, 1]);
    t.now.simulating = false;
    t.channel.show(false);
    expect(t.took("image")).toEqual([drawn("mia@happy")]);
    t.now.simulating = true;
    t.queue({ image: [show("mia@sad")] });
    t.now.simulating = false;
    t.channel.show(false);
    expect(t.took()).toEqual([]);
  });

  test("only the words of a cut line are drawn, and the pictures it queued are dropped", () => {
    const t = castOf([cardOf(0, "mia", { text: { dialogue: says("Hel") } })]);
    t.mount();
    t.took();
    t.state.entries[0]!.text = { dialogue: says("Hello.") };
    t.state.entries.push(cardOf(1, "sam"));
    t.queue({ image: [show("mia@sad")] }, { kind: "text", target: "dialogue", text: says("Hello."), shown: 3 });
    t.channel.showText();
    expect(t.took()).toEqual(spoken("Hello."));
    t.channel.show(false);
    expect(t.took("image", "text")).toEqual([drawn("sam@happy")]);
  });

  test("a restored cast writes all it holds again and drops what was queued", () => {
    const t = castOf([cardOf(0, "mia", { text: { dialogue: says("Hello.") } })]);
    t.mount();
    t.took();
    t.queue({ image: [show("mia@sad")] });
    t.channel.restore();
    expect(t.took()).toEqual([drawn("mia@happy"), ...spoken("Hello.")]);
    t.channel.show(false);
    expect(t.took()).toEqual([]);
  });

  test("a card whose elements changed is marked and written again, and no other card is", () => {
    const t = castOf([cardOf(0, "mia"), cardOf(1, "sam")]);
    const mount = t.mount();
    t.took();
    const view = mount.views.get(1)!;
    view.marks = "";
    t.channel.rewrite(mount, 1, view);
    expect(t.took().map(([kind]) => kind)).toEqual(["mark", "image"]);
    t.channel.rewrite(mount, 7, view);
    expect(t.took()).toEqual([]);
  });

  test("forgetting drops the queued writes, and unmounting drops the casts too", () => {
    const t = castOf([cardOf(0, "mia")]);
    t.mount();
    t.took();
    t.queue({ image: [show("mia@sad")] });
    t.channel.forget();
    t.channel.show(false);
    expect([t.took(), t.channel.active]).toEqual([[], true]);
    t.queue({ image: [show("mia@sad")] });
    t.channel.unmount();
    expect(t.channel.active).toBe(false);
    t.mount();
    t.took();
    t.channel.show(false);
    expect(t.took()).toEqual([]);
  });

  test("a cast whose element is gone is left alone", () => {
    const t = castOf([cardOf(0, "mia")]);
    const first = t.mount();
    first.scope.env["who"] = "first";
    const second = t.mount();
    second.scope.env["who"] = "second";
    t.took();
    expect(t.channel.mountedEnv("main/0")).toEqual({ who: "first" });
    first.element.remove();
    expect(t.channel.mountedEnv("main/0")).toEqual({ who: "second" });
    t.channel.restore();
    expect(t.took("image")).toHaveLength(1);
    second.element.remove();
    t.channel.restore();
    expect([t.took(), t.channel.active, t.channel.mountedEnv("main/0")]).toEqual([[], false, undefined]);
  });

  test("casts set aside come back as they were", () => {
    const t = castOf([cardOf(0, "mia")]);
    t.mount();
    t.took();
    const back = t.channel.setMountsAside();
    expect(t.channel.active).toBe(false);
    t.mount();
    t.mount();
    back();
    t.took();
    t.channel.restore();
    expect(t.took("image")).toHaveLength(1);
  });
});

describe("where a picture would stand", () => {
  test("in the card of its character, beside the plain element of that name when there is one", () => {
    const t = castOf([cardOf(0, "mia")]);
    t.mount();
    expect(t.channel.standing("portrait", "mia@sad")).toEqual([{ key: "main/0", owner: "mia", shown: { assets: ["mia@happy"] } }]);
    expect(t.channel.standing("portrait", "sam@calm")).toEqual([{ key: "main/0", owner: "sam", shown: { assets: [] } }]);
    t.plain.push("portrait");
    expect(t.channel.standing("portrait", "mia@sad").at(-1)).toEqual({ key: "", owner: "", shown: { assets: ["plain portrait"] } });
    expect(t.channel.standing("backdrop", "sky")).toEqual([{ key: "", owner: "", shown: { assets: ["plain backdrop"] } }]);
    expect(t.channel.entries("main").map(({ speaker }) => speaker)).toEqual(["mia"]);
  });
});
