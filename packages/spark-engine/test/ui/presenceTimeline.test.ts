import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { DestroyElementMessage } from "../../src/game/modules/ui/classes/messages/DestroyElementMessage";
import { UpdateElementMessage } from "../../src/game/modules/ui/classes/messages/UpdateElementMessage";
import { BeatComposer } from "../../src/game/modules/ui/compose/BeatComposer";
import { BeatMotions } from "../../src/game/modules/ui/compose/BeatMotions";
import type { MessageWire } from "../../src/game/modules/ui/compose/ComposePort";
import { PresenceTimeline } from "../../src/game/modules/ui/compose/PresenceTimeline";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";
import { ElementTree } from "../../src/game/modules/ui/tree/ElementTree";
import { NO_SWAPS } from "./harness/noSwaps";

const FADES = { "(@initial)": { opacity: 0 }, "(@hide)": { opacity: 0 } };

const answered = async () => {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const updateOf = (element: Element) => UpdateElementMessage.type.request({ element: element.id, breakpoints: {} });

function timelineOf(styles: Record<string, unknown> = { main: FADES }) {
  const now = {
    epoch: 1,
    replaying: false,
    simulating: false,
    time: 1000,
    names: new Map<Element, string[]>(),
    keptHidden: new Set<Element>(),
    watched: new Set<string>(),
  };
  const log: string[] = [];
  const waiting: { request: RequestMessage<string, any>; answer: (result: unknown) => void }[] = [];
  const context = {
    style: styles,
    system: {
      composeBeats: true,
      now: () => now.time,
      get simulating() {
        return now.simulating;
      },
    },
  } as never;
  const program = { sparkle: { layouts: { main: { name: "main", children: [] }, phone: { name: "phone", children: [] } } } } as never;
  const nameOf = ({ method, params }: { method: string; params?: any }): string =>
    [
      method === "ui/batch" ? `[${params.messages.map(nameOf).join(", ")}]` : method.replace("ui/", ""),
      ...(params?.effects ?? []).map((e: any) =>
        [e.presence, e.element, ...["lifts", "removed", "returns"].filter((flag) => e[flag])].filter(Boolean).join(":"),
      ),
      params?.element ?? "",
      params?.attributes ? JSON.stringify(params.attributes) : "",
      params?.changes ? JSON.stringify(params.changes) : "",
      params?.settle ? "settle" : "",
      params?.retired ? "retired" : "",
    ]
      .filter(Boolean)
      .join(" ");
  const wire: MessageWire = {
    send: (message) => {
      const { method, params } = message as unknown as { method: string; params: any };
      log.push(nameOf({ method, params }));
    },
    expect: (request) => new Promise<never>((answer) => waiting.push({ request, answer: answer as never })),
    cancel: () => {},
  };
  const store = new UIStateStore();
  const tree = new ElementTree(
    { nodePath: () => undefined, isSlotPath: () => false, isMarked: () => false },
    { marks: () => false },
    (element): boolean => timeline.insideLeaving(element),
  );
  const composer: BeatComposer = new BeatComposer(
    store,
    { lineWatched: () => new Set(), showingWatched: () => now.watched },
    { registerStyleBends: () => false, styleImageElements: () => [], unreportedStyleElements: () => [] },
    { afterBeat: () => [], now: () => [] },
    {
      wire,
      context: () => context,
      replaying: () => now.replaying,
      beatPlaying: () => false,
      endsTransitions: () => timeline.endsTransitions(),
      breakpoints: () => ({}),
      beat: () => motions.beat,
      inside: (element, holders) => tree.inside(element, holders),
      showingClaims: () => new Map([...now.watched].filter((name) => timeline.exiting(name)).map((name) => [name, 1])),
      settlingElements: (beat) => timeline.settlingElements(beat),
      startMotions: (beat) => motions.startMotions(beat),
      settleBeat: (beat) => motions.settleBeat(beat),
      beatSent: (beat, waits) => motions.beatSent(beat, waits),
      retimePictures: () => {},
      linesSent: () => {},
      stand: () => {},
      locate: () => ({}) as never,
      mayResize: (elements) => timeline.mayResize(elements),
      resizesOnArrival: (elements) => timeline.resizesOnArrival(elements),
      settledStoryLag: () => 0,
      removedIds: () => new Set(),
      swaps: () => NO_SWAPS,
    },
  );
  const emitSettled = async <R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined> => {
    const taken = composer.take(request);
    if (taken) {
      return taken.by === "composition" ? (taken.result as R) : undefined;
    }
    const answer = wire.expect<R>(request);
    wire.send(request);
    return answer;
  };
  const motions: BeatMotions = new BeatMotions(composer, tree, {
    wire,
    context: () => context,
    storyLag: () => 0,
    settledStoryLag: () => 0,
    moving: () => timeline.moving(),
    transitionsLayout: () => timeline.transitionsLayout(),
    retiring: () => timeline.retiring,
    endAnimations: (elements) => timeline.endAnimations(elements),
    dropExits: (drops) => timeline.dropExits(drops),
    emitSettled,
    retimeWords: () => {},
  });
  const timeline: PresenceTimeline = new PresenceTimeline(
    composer,
    motions,
    {
      ask: () => Promise.resolve(),
      askSoon: () => {},
      carried: ({ id }) => ({ bend: id, choices: [] }),
      ended: () => Promise.resolve(),
      moving: false,
      owned: (bend) => bend,
      presence: () => undefined,
      settlePresence: () => () => {},
    },
    tree,
    NO_SWAPS,
    {
      program: () => program,
      context: () => context,
      replaying: () => now.replaying,
      reactive: () => true,
      beatPlaying: () => false,
      epoch: () => now.epoch,
      mountedScopes: () => [{ layout: "main" }],
      namesIn: (element) => new Set(now.names.get(element)),
      keepsRoom: () => false,
      keptHidden: (element) => now.keptHidden.has(element),
      updateElement: (element, { attributes, style }) =>
        composer.enqueue(UpdateElementMessage.type.request({ element: element.id, attributes, style, breakpoints: {} })),
      destroyElement: (element, retired) => {
        element.remove();
        composer.enqueue(DestroyElementMessage.type.request({ element: element.id, ...(retired ? { retired } : {}) }));
      },
      endRegionsWithin: (element) => log.push(`end regions ${element.id}`),
      releaseRetiredLayout: (pin) => log.push(`release ${pin}`),
      rewrite: (kind, element) => log.push(`rewrite ${kind} ${element.id}`),
      rewriteRemounted: (roots) => log.push(`remounted ${roots.map((root) => root.id).join(" ")}`),
      emitSettled,
      settled: (_method, answer) => answer,
    },
  );
  const root = tree.create(null, "root", "div", "main");
  tree.root = root;
  timeline.noteRoot(root, { layout: "main" });
  const add = (id: string, parent: Element = root) => tree.create(parent, id, "div", id);
  const answer = async (method: string, result: unknown = [], about = "") => {
    const due = waiting.filter(({ request }) => request.method === method && JSON.stringify(request.params).includes(about));
    for (const one of due) {
      waiting.splice(waiting.indexOf(one), 1);
      const effects = (one.request.params?.effects ?? []) as { element: string }[];
      one.answer(method === "ui/presence" ? effects.map(({ element }) => element) : result);
    }
    await answered();
    return due.length;
  };
  const said = () => log.splice(0);
  const line = async (work: () => void) => {
    const words = motions.beginBeat(now.time, undefined, 0);
    composer.begin("beat");
    work();
    void composer.end();
    motions.closeBeat();
    await answered();
    let time: number | null | undefined;
    void words?.then((at) => {
      time = at;
    });
    await answered();
    return { typesAt: () => time };
  };
  return { now, tree, root, composer, motions, timeline, add, answer, said, line, log, emitSettled };
}

describe("what a line removes, moves and adds", () => {
  test("starts in one batch, and the words wait for none of it", async () => {
    const t = timelineOf({ main: { ...FADES, transition: "layout 1s" } });
    t.timeline.setMotion(true);
    const old = t.add("old");
    const line = await t.line(() => {
      t.timeline.retireElement(old);
      t.timeline.arrive([t.add("new")]);
    });
    expect(t.said()).toEqual([
      '[[update new {"data-presence":"initial"}], presence hide:old:lifts:removed, presence show:new, layout]',
    ]);
    expect(line.typesAt()).toBe(1000);
    await t.answer("ui/layout");
    await t.answer("ui/presence", [], '"new"');
    expect(t.said()).toEqual([]);
    await t.answer("ui/presence", [], '"old"');
    expect(t.said()).toEqual(["[destroy old retired]"]);
  });

  test("a line with nothing to move says its words at once", async () => {
    const t = timelineOf({});
    t.timeline.setMotion(true);
    const line = await t.line(() => t.timeline.noteLayoutStyle({ color: "red" }));
    expect(line.typesAt()).toBe(1000);
    expect(t.said()).toEqual(["[]"]);
  });

  test("a transition of layout is played when a style on an element or in a mounted layout names it", () => {
    const styled = timelineOf({ main: { transition: "layout 1s" } });
    expect(styled.timeline.transitionsLayout()).toBe(true);
    const plain = timelineOf({});
    plain.timeline.noteLayoutStyle({ transition: "opacity 1s" });
    expect(plain.timeline.transitionsLayout()).toBe(false);
    plain.timeline.noteLayoutStyle({ transition: "opacity 1s, layout 1s" });
    expect(plain.timeline.transitionsLayout()).toBe(true);
    plain.timeline.reset();
    expect(plain.timeline.transitionsLayout()).toBe(false);
  });

  test("nothing moves while a beat is shown whole, held still or simulated", () => {
    const t = timelineOf();
    expect(t.timeline.moving()).toBe(false);
    t.timeline.setMotion(true);
    expect(t.timeline.moving()).toBe(true);
    t.now.simulating = true;
    expect(t.timeline.moving()).toBe(false);
    t.now.simulating = false;
    t.now.replaying = true;
    expect(t.timeline.moving()).toBe(false);
    t.now.replaying = false;
    t.timeline.setMotion(true, true);
    expect(t.timeline.moving()).toBe(false);
    expect(t.timeline.still).toBe(true);
  });

  test("nothing moves in a display that is shown whole, and what is drawn for a line does", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    t.composer.begin("display");
    expect(t.timeline.moving()).toBe(false);
    await t.composer.end();
    t.composer.begin("beat");
    expect(t.timeline.moving()).toBe(true);
  });

  test("an element is live while it is in the tree and neither it nor a layout around it leaves", () => {
    const t = timelineOf();
    const layout = t.add("phone");
    const inside = t.add("title", layout);
    const beside = t.add("note");
    expect([layout, inside, beside].map((element) => t.timeline.live(element))).toEqual([true, true, true]);
    t.timeline.noteLeavingRoot(layout);
    expect([layout, inside, beside].map((element) => t.timeline.live(element))).toEqual([false, false, true]);
    beside.remove();
    expect(t.timeline.live(beside)).toBe(false);
  });

  test("whether a stage shown whole ends its transitions is as it was last told, and a new screen's does", () => {
    const t = timelineOf();
    t.timeline.setMotion(false, false, false);
    expect(t.timeline.endsTransitions()).toBe(false);
    t.timeline.forget();
    expect(t.timeline.endsTransitions()).toBe(true);
    t.timeline.setMotion(true);
    expect([t.timeline.endsTransitions(), t.timeline.moving()]).toEqual([false, true]);
    t.timeline.forget();
    expect(t.timeline.moving()).toBe(false);
  });

  test("what arrives in two layouts is played for each, and the words wait for neither", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const phone = t.tree.create(t.root, "phone", "div", "phone");
    t.timeline.noteRoot(phone, { layout: "phone" });
    const line = await t.line(() => t.timeline.arrive([t.add("new"), t.add("message", phone)]));
    expect(t.said().join()).toContain("presence show:new, presence show:message");
    expect(line.typesAt()).toBe(1000);
  });

  test("only the element a layout starts at is its root", () => {
    const t = timelineOf();
    const box = t.add("box");
    const phone = t.add("phone", box);
    expect([t.root, box, phone].map((element) => t.timeline.isRoot(element))).toEqual([true, false, false]);
    t.timeline.noteRoot(phone, { layout: "phone" });
    expect([t.root, box, phone].map((element) => t.timeline.isRoot(element))).toEqual([true, false, true]);
  });

  test("the stage a line settles to leaves out what it removes", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const [gone, closing, within, stays] = ["gone", "closing", "within", "stays"].map((id) => t.add(id));
    const inner = t.add("inner", closing);
    t.timeline.noteLeavingRoot(closing!);
    t.now.keptHidden.add(within!);
    void t.motions.beginBeat(1000);
    const beat = t.motions.beat!;
    t.composer.begin("beat");
    t.timeline.retireElement(gone!);
    expect(t.timeline.settlingElements(beat)).toEqual({ gone: [gone, closing], hidden: [] });
    const hidden = t.timeline.hiddenOnceSettled(beat);
    expect([closing!, inner, t.add("deep", within!), stays!].map(hidden)).toEqual([true, true, true, false]);
  });
});

describe("content that leaves an element", () => {
  test("plays its leave, then hides the element, and catches up what it kept inside", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    const inner = t.add("inner", box);
    t.add("text", inner);
    expect(t.timeline.arrives(box, "text", true)).toBe(true);
    t.timeline.contentsOf(inner).add("text");
    expect(t.timeline.leaves(box, "text", (keepShown) => t.log.push(`hide box ${keepShown}`))).toBe(true);
    expect([t.timeline.aboutToLeave(box), t.timeline.losesContent(box), t.timeline.keepsLook(inner)]).toEqual([true, true, true]);
    await answered();
    expect(t.said()).toEqual(["[presence hide:box:lifts]"]);
    expect([t.timeline.aboutToLeave(box), t.timeline.losesContent(box), t.timeline.keepsLook(inner)]).toEqual([false, true, true]);
    await t.answer("ui/presence");
    expect(t.said()).toEqual(["hide box false", "rewrite text inner", "remounted inner"]);
    expect([t.timeline.losesContent(box), t.timeline.keepsLook(inner)]).toEqual([false, false]);
  });

  test("written again before its leave starts, it stays and plays nothing", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text");
    t.timeline.leaves(box, "text", (keepShown) => t.log.push(`hide ${keepShown}`));
    expect(t.timeline.arrives(box, "text", true)).toBe(false);
    expect(t.timeline.presenceMark(box, false)).toEqual({});
    await answered();
    expect(t.said()).toEqual(["hide true"]);
  });

  test("written again while it leaves, it comes back from where it is", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("image");
    t.timeline.leaves(box, "image", (keepShown) => t.log.push(`hide ${keepShown}`));
    await answered();
    t.said();
    expect(t.timeline.arrives(box, "image", true)).toBe(true);
    expect(t.timeline.presenceMark(box, true)).toEqual({});
    void t.timeline.present([box], "show");
    await answered();
    expect(t.said()).toEqual(["hide true", "[presence show:box:returns]"]);
    await t.answer("ui/presence");
    expect(t.said()).toEqual([]);
  });

  test("the other content it is given and loses while it leaves is hidden with it", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text");
    t.timeline.leaves(box, "text", (keepShown) => t.log.push(`hide text ${keepShown}`));
    await answered();
    t.timeline.contentsOf(box).add("image");
    expect(t.timeline.leaves(box, "image", (keepShown) => t.log.push(`hide image ${keepShown}`))).toBe(true);
    expect(t.timeline.contentsOf(box).size).toBe(0);
    expect(t.said()).toEqual(["[presence hide:box:lifts]"]);
    await t.answer("ui/presence");
    expect(t.said()).toEqual(["hide image true", "hide text false"]);
  });

  test("cleared at once, only that kind of content ends its leave, and only where it was cleared", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const leave = (id: string, kind: "text" | "image") => {
      const element = t.add(id);
      t.timeline.contentsOf(element).add(kind);
      t.timeline.leaves(element, kind, (keepShown) => t.log.push(`hide ${id} ${keepShown}`));
      return element;
    };
    const [playing, elsewhere, picture] = [leave("playing", "text"), leave("elsewhere", "text"), leave("picture", "image")];
    await answered();
    const waiting = [leave("waiting", "text"), leave("waiting elsewhere", "text"), leave("waiting picture", "image")];
    t.said();
    t.timeline.finishLeaves("text", (element) => element === playing || element === picture || element === waiting[0] || element === waiting[2]);
    expect(t.said()).toEqual(["hide waiting false", "hide playing false"]);
    expect([playing, elsewhere, picture, ...waiting].map((element) => t.timeline.losesContent(element!))).toEqual([false, true, true, false, true, true]);
  });

  test("with a style for its arrival and none for its leave, it is hidden without a motion", async () => {
    const t = timelineOf({ main: { "(@initial)": { opacity: 0 } } });
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text");
    expect(t.timeline.leaves(box, "text", (keepShown) => t.log.push(`hide ${keepShown}`))).toBe(true);
    expect(t.timeline.keepsLook(box)).toBe(false);
    await answered();
    expect(t.said()).toEqual(["hide false"]);
    expect(t.timeline.losesContent(box)).toBe(false);
  });

  test("with no style for either, it does not leave", () => {
    const t = timelineOf({});
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text");
    expect(t.timeline.leaves(box, "text", () => {})).toBe(false);
  });

  test("a leave that has not begun when the screen is replaced never begins", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text");
    t.timeline.leaves(box, "text", () => t.log.push("hide"));
    t.timeline.forget();
    await answered();
    expect(t.said()).toEqual([]);
    t.timeline.setMotion(true);
    t.timeline.contentsOf(box).add("text");
    t.timeline.leaves(box, "text", () => t.log.push("hide"));
    await answered();
    expect(t.said()).toEqual(["[presence hide:box:lifts]"]);
  });

  test("an element that waits to arrive is marked as waiting and has nothing to lose", () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    expect(t.timeline.presenceMark(box, false, "wait")).toEqual({ "data-presence": "waiting" });
    expect(t.timeline.waitsToArrive(box)).toBe(true);
    t.timeline.contentsOf(box).add("text");
    expect(t.timeline.leaves(box, "text", () => {})).toBe(false);
  });

  describe("an element that a later show waits to bring back while it leaves (#4960)", () => {
    const leaving = async (kind: "text" | "image" = "image") => {
      const t = timelineOf();
      t.timeline.setMotion(true);
      const box = t.add("box");
      t.timeline.contentsOf(box).add(kind);
      t.timeline.leaves(box, kind, (keepShown) => t.log.push(`hide ${keepShown}`));
      await answered();
      const mark = t.timeline.presenceMark(box, false, "wait");
      t.timeline.contentsOf(box).add("image");
      void t.timeline.present([box], "show", () => ({ arrival: 7 }));
      await answered();
      return { t, box, mark };
    };
    const hides = (t: ReturnType<typeof timelineOf>) => t.said().filter((entry) => entry.startsWith("hide"));

    test("goes on leaving with no new mark, and is not taken off the screen when its leave ends", async () => {
      const { t, box, mark } = await leaving();
      expect(mark).toEqual({});
      expect(t.timeline.waitsToArrive(box)).toBe(true);
      expect(t.timeline.fadesFirst(box)).toBe(true);
      expect(t.timeline.presenceMark(box, false)).toEqual({});
      t.said();
      await t.answer("ui/presence");
      expect(hides(t)).toEqual([]);
      expect(t.timeline.fadesFirst(box)).toBe(false);
    });

    test("gives up the words it was leaving with when its leave ends", async () => {
      const { t } = await leaving("text");
      t.said();
      await t.answer("ui/presence");
      expect(hides(t)).toEqual(["hide true"]);
    });

    test("is left shown when a click completes the line", async () => {
      const { t, box } = await leaving();
      t.said();
      t.timeline.setMotion(false);
      await answered();
      expect(hides(t)).toEqual([]);
      expect(t.timeline.waitsToArrive(box)).toBe(false);
      expect(t.timeline.losesContent(box)).toBe(false);
    });

    test("leaves for good when the next line hides it before the show has started", async () => {
      const { t, box } = await leaving();
      t.said();
      expect(t.timeline.leaves(box, "image", () => t.log.push("hide again"))).toBe(true);
      expect(t.timeline.waitsToArrive(box)).toBe(false);
      await t.answer("ui/presence");
      expect(hides(t)).toEqual(["hide false"]);
    });

    test("turns round at once when the next line shows it before the later show has started", async () => {
      const { t, box } = await leaving();
      t.said();
      expect(t.timeline.presenceMark(box, true)).toEqual({});
      expect(hides(t)).toEqual(["hide true"]);
      expect(t.timeline.waitsToArrive(box)).toBe(false);
    });
  });

  describe("an element that a plain hide meets while a hide with a clause still fades it (#4990)", () => {
    const fading = (styles?: Record<string, unknown>) => {
      const t = timelineOf(styles);
      t.timeline.setMotion(true);
      const box = t.add("box");
      t.timeline.beginExit([box]);
      const leaves = () => t.timeline.leaves(box, "image", (keepShown) => t.log.push(`hide ${keepShown}`));
      return { t, box, leaves };
    };

    test("leaves by its style from the look it has, and is hidden when that has ended", async () => {
      const { t, leaves } = fading();
      expect(leaves()).toBe(true);
      await answered();
      expect(t.said()).toEqual(["[presence hide:box:lifts:returns]"]);
      await t.answer("ui/presence");
      expect(t.said()).toContain("hide false");
    });

    test("gives up the show that waited behind the fade", async () => {
      const { t, box, leaves } = fading();
      expect(t.timeline.presenceMark(box, false, "wait")).toEqual({});
      t.timeline.contentsOf(box).add("image");
      expect(t.timeline.fadesFirst(box)).toBe(true);
      expect(leaves()).toBe(true);
      expect(t.timeline.waitsToArrive(box)).toBe(false);
      expect(t.timeline.contentsOf(box).size).toBe(0);
      await answered();
      expect(t.said()).toEqual(["[presence hide:box:lifts:returns]"]);
    });

    test("does not leave a second time when no style in its layout hides anything", () => {
      const { t, box, leaves } = fading({ main: {} });
      expect(leaves()).toBe(false);
      expect(t.timeline.fadesOut(box)).toBe(false);
    });

    test("does not leave when it still holds words", () => {
      const { t, box, leaves } = fading();
      t.timeline.contentsOf(box).add("text");
      expect(leaves()).toBe(false);
      expect([...t.timeline.contentsOf(box)]).toEqual(["text"]);
    });
  });

  test("shown again without arriving, it loses the mark of its leave", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const [box, arriving] = [t.add("box"), t.add("arriving")];
    t.timeline.contentsOf(box).add("text");
    t.timeline.leaves(box, "text", () => {});
    t.timeline.arrive([arriving]);
    await answered();
    expect(t.timeline.presenceMark(box, false)).toEqual({ "data-presence": null });
    expect(t.timeline.presenceMark(box, false)).toEqual({});
    expect(t.timeline.presenceMark(arriving, false)).toEqual({});
    expect(t.timeline.settleMark(arriving, true)).toEqual({});
    expect(t.timeline.settleMark(arriving)).toEqual({ "data-presence": null });
    expect(t.timeline.settleMark(arriving)).toEqual({});
  });

  test("an element that keeps its other content does not leave", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text").add("image");
    expect(t.timeline.leaves(box, "text", () => {})).toBe(false);
    expect([...t.timeline.contentsOf(box)]).toEqual(["image"]);
  });
});

describe("an element that is removed", () => {
  test("stands until its exit ends, then goes, and its layout's files are released", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const menu = t.add("menu");
    t.now.names.set(menu, ["choice"]);
    t.timeline.retireLayout(menu, { pins: ["pin"], styled: true, effects: [] });
    await answered();
    expect(t.said()).toEqual(["[presence hide:menu:lifts:removed]"]);
    expect(t.tree.attached(menu)).toBe(false);
    expect([...t.timeline.retiring].map((r) => r.element)).toEqual([menu]);
    expect(t.timeline.retiringNames()).toEqual([]);
    await t.answer("ui/presence");
    expect(t.said()).toEqual(["[destroy menu retired]", "release pin"]);
    expect(t.timeline.retiring.size).toBe(0);
  });

  test("with an animation beside its exit, it goes when both have ended", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const menu = t.add("menu");
    t.timeline.retireLayout(menu, { styled: true, effects: [{ element: menu, animations: [] }] });
    await answered();
    t.said();
    await t.answer("ui/presence");
    expect(t.said()).toEqual([]);
    expect(t.timeline.retiring.size).toBe(1);
    await t.answer("ui/animate");
    expect(t.said()).toEqual(["[destroy menu retired]"]);
  });

  test("with an animation beside its exit in a line, it goes when both have ended", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const menu = t.add("menu");
    await t.line(() => t.timeline.retireLayout(menu, { styled: true, effects: [{ element: menu, animations: [] }] }));
    t.said();
    await t.answer("ui/animate");
    expect(t.timeline.retiring.size).toBe(1);
    expect(t.said().join()).not.toContain("destroy");
    await t.answer("ui/presence");
    expect(t.said().join()).toContain("destroy menu retired");
    expect(t.timeline.retiring.size).toBe(0);
  });

  test.each([
    ["the one inside it", ["inner", "travel"]],
    ["what it closes after", ["travel", "inner"]],
  ])("around one that is leaving, after something in the line, it goes when both have ended, first %s", async (_, order) => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const menu = t.add("menu");
    t.timeline.retireLayout(t.add("pause", menu), { styled: true, effects: [] });
    await answered();
    let travelled = () => {};
    const after = new Promise<void>((resolve) => {
      travelled = resolve;
    });
    const end: Record<string, () => unknown> = { inner: () => t.answer("ui/presence"), travel: () => travelled() };
    await t.line(() =>
      t.timeline.retireLayout(menu, { styled: false, effects: [], after, inside: t.timeline.layoutsLeavingWithin(menu) }),
    );
    t.said();
    await end[order[0]!]!();
    await answered();
    expect(t.said().join()).not.toContain("destroy menu");
    expect([...t.timeline.retiring].map(({ element }) => element)).toContain(menu);
    await end[order[1]!]!();
    await t.answer("ui/animate");
    await answered();
    expect(t.said().join()).toContain("destroy menu retired");
    expect(t.timeline.retiring.size).toBe(0);
  });

  test("no animation is asked for while the story is played again", async () => {
    const t = timelineOf();
    const effects = [{ element: t.add("menu"), animations: [] }];
    t.now.replaying = true;
    expect(await t.timeline.animateElements(effects)).toEqual([]);
    t.now.replaying = false;
    expect(await t.timeline.animateElements([])).toEqual([]);
    expect(t.said()).toEqual([]);
  });

  test("a picture that is replaced ends its exit, and the page is told that it is no longer shown", async () => {
    const t = timelineOf();
    const [box, other] = [t.add("box"), t.add("other")];
    t.now.watched.add("box");
    const exit = t.timeline.beginExit([box]);
    t.composer.flush();
    expect(t.said()).toEqual(['[showing {"box":1}]']);
    t.timeline.dropExits((element) => element === other);
    await answered();
    expect(t.said()).toEqual([]);
    t.timeline.dropExits((element) => element === box);
    await answered();
    expect(t.said()).toEqual(['[showing {"box":-1}]']);
    t.composer.enqueue(updateOf(box));
    t.timeline.endExit(exit);
    expect(t.said()).toEqual([]);
  });

  test("a layout with nothing to play goes at once, also when it closes after something outside a line", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    for (const after of [undefined, new Promise(() => {})]) {
      t.timeline.retireLayout(t.add("menu"), { pins: ["pin"], styled: false, effects: [], after });
      expect(t.said()).toEqual(["[destroy menu retired]", "release pin"]);
      expect(t.timeline.retiring.size).toBe(0);
    }
  });

  test("what was waiting to be sent goes first, and the removal goes in a batch of its own", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const [menu, box] = [t.add("menu"), t.add("box")];
    t.timeline.retireLayout(menu, { pins: ["pin"], styled: true, effects: [] });
    await answered();
    t.said();
    t.composer.enqueue(updateOf(box));
    t.timeline.retireNow([...t.timeline.retiring][0]!);
    expect(t.said()).toEqual(["[update box]", "[destroy menu retired]", "release pin"]);
  });

  test("a picture's exit that ends sends what was waiting, then that its element is no longer shown", () => {
    const t = timelineOf();
    const box = t.add("box");
    t.now.watched.add("box");
    const exit = t.timeline.beginExit([box]);
    t.composer.enqueue(updateOf(box));
    t.timeline.endExit(exit);
    expect(t.said()).toEqual(['[update box, showing {"box":1}]', '[showing {"box":-1} retired]']);
  });

  test("a picture's exit that ends after the page was drawn anew sends nothing by itself", async () => {
    const t = timelineOf();
    const box = t.add("box");
    const exit = t.timeline.beginExit([box]);
    t.composer.enqueue(updateOf(box));
    t.now.epoch += 1;
    t.timeline.endExit(exit);
    expect(t.said()).toEqual([]);
    expect(t.timeline.exiting("box")).toBe(false);
    await answered();
    expect(t.said()).toEqual(["[update box]"]);
  });

  test("an element that leaves while a picture inside it still fades goes on from the look the picture has (I-5005)", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const [card, other] = [t.add("card"), t.add("other")];
    t.timeline.beginExit([t.add("portrait", card)]);
    t.timeline.retireElement(card);
    t.timeline.retireElement(other);
    await answered();
    expect(t.said()).toEqual(["[presence hide:card:lifts:removed:returns, presence hide:other:lifts:removed]"]);
  });

  test("work that waits for the exits inside an element runs once, when the last of them ends or is cut short (I-4090)", async () => {
    const t = timelineOf();
    const [card, other] = [t.add("card"), t.add("other")];
    const [portrait, badge] = [t.add("portrait", card), t.add("badge", card)];
    const ran: unknown[] = [];
    const wait = () => t.timeline.afterExits([card], (cut) => void ran.push(Boolean(cut)));
    t.timeline.beginExit([other]);
    expect(wait()).toBe(false);
    const exits = [portrait, badge].map((element) => t.timeline.beginExit([element]));
    expect(wait()).toBe(true);
    t.timeline.endExit(exits[0]!);
    expect(ran).toEqual([]);
    t.timeline.endExit(exits[1]!);
    expect(ran).toEqual([false]);
    t.timeline.beginExit([portrait]);
    expect(wait()).toBe(true);
    t.timeline.dropExits((element) => element === portrait);
    expect(ran).toEqual([false]);
    await answered();
    expect(ran).toEqual([false, true]);
  });

  test("a picture's exit holds its element until the page reports the end", () => {
    const t = timelineOf();
    const portrait = t.add("portrait");
    const other = t.add("other");
    const exit = t.timeline.beginExit([portrait, other]);
    expect([t.timeline.exiting("portrait"), t.timeline.exiting("backdrop")]).toEqual([true, false]);
    t.timeline.dropExits((element) => element === other);
    expect(t.timeline.exitingElements()).toEqual([portrait]);
    t.timeline.endExit(exit);
    expect(t.timeline.exiting("portrait")).toBe(false);
    t.timeline.beginExit([portrait]);
    t.now.epoch += 1;
    expect(t.timeline.exitingElements()).toEqual([]);
    expect(t.timeline.exiting("portrait")).toBe(false);
  });
});

describe("what still leaves or arrives when a line is cut short or followed by another", () => {
  test("shown whole, everything still leaving or arriving ends at once, and only once", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const old = t.add("old");
    const box = t.add("box");
    t.timeline.contentsOf(box).add("text");
    const line = await t.line(() => {
      t.timeline.retireElement(old);
      t.timeline.leaves(box, "text", (keepShown) => t.log.push(`hide box ${keepShown}`));
      t.timeline.arrive([t.add("new")]);
    });
    t.said();
    t.timeline.setMotion(false);
    await answered();
    expect(line.typesAt()).toBe(1000);
    expect(t.motions.beat).toBeUndefined();
    expect(t.timeline.retiring.size).toBe(0);
    const ended = t.said();
    expect(ended).toContain("hide box false");
    expect(ended.join()).toContain("destroy old retired");
    expect(ended.join()).toContain('update new {"data-presence":null}');
    await t.answer("ui/presence");
    expect(t.said()).toEqual([]);
  });

  test("shown whole, content that leaves by itself ends too, whether its leave has started or not", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const [playing, waiting] = [t.add("playing"), t.add("waiting")];
    for (const element of [playing, waiting]) {
      t.timeline.contentsOf(element).add("text");
    }
    t.timeline.leaves(playing, "text", (keepShown) => t.log.push(`hide playing ${keepShown}`));
    await answered();
    t.timeline.leaves(waiting, "text", (keepShown) => t.log.push(`hide waiting ${keepShown}`));
    expect(t.said()).toEqual(["[presence hide:playing:lifts]"]);
    t.timeline.setMotion(false);
    expect(t.said()).toEqual(["hide waiting false", "hide playing false"]);
    expect([t.timeline.losesContent(playing), t.timeline.losesContent(waiting)]).toEqual([false, false]);
    await t.answer("ui/presence");
    expect(t.said()).toEqual([]);
  });

  test("when the game resets, what the line was bringing in stands at once", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const line = await t.line(() => t.timeline.arrive([t.add("new")]));
    t.said();
    t.timeline.reset();
    await answered();
    expect(line.typesAt()).toBe(1000);
    expect(t.said()).toEqual(['[update new {"data-presence":null}]']);
  });

  test("followed by another line, what leaves plays its exit to the end", async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const old = t.add("old");
    const first = await t.line(() => t.timeline.retireElement(old));
    const next = await t.line(() => t.timeline.arrive([t.add("new")]));
    expect(t.said()).toEqual([
      "[presence hide:old:lifts:removed]",
      '[[update new {"data-presence":"initial"}], presence show:new]',
    ]);
    expect(first.typesAt()).toBe(1000);
    expect(next.typesAt()).toBe(1000);
    expect(t.timeline.retiring.size).toBe(1);
    await t.answer("ui/presence");
    expect(t.said()).toEqual(["[destroy old retired]"]);
  });
});

describe("a checkpoint taken and restored while something leaves", () => {
  const leaving = async () => {
    const t = timelineOf();
    t.timeline.setMotion(true);
    const old = t.add("old");
    const box = t.add("box");
    const [panel, aside, stays] = [t.add("panel"), t.add("aside"), t.add("stays")];
    for (const element of [box, aside, stays]) {
      t.timeline.contentsOf(element).add("text");
    }
    await t.line(() => {
      t.timeline.retireLayout(old, { pins: ["pin"], styled: true, effects: [] });
      t.timeline.leaves(box, "text", (keepShown) => t.log.push(`hide box ${keepShown}`));
    });
    t.timeline.retireLayout(panel, { pins: ["panel pin"], styled: true, effects: [] });
    t.timeline.leaves(aside, "text", (keepShown) => t.log.push(`hide aside ${keepShown}`));
    await answered();
    t.timeline.beginExit([box]);
    expect(t.timeline.retiring.size).toBe(2);
    expect([t.timeline.losesContent(box), t.timeline.losesContent(aside)]).toEqual([true, true]);
    t.said();
    return { ...t, old, box, aside, stays };
  };

  test("on the same screen, all of it is over before the checkpoint's content is written", async () => {
    const t = await leaving();
    t.timeline.setMotion(false);
    t.timeline.forgetContents();
    await answered();
    const ended = t.said().join();
    for (const end of ["destroy old retired", "destroy panel retired", "hide box false", "hide aside false"]) {
      expect(ended).toContain(end);
    }
    expect([t.timeline.retiring.size, t.timeline.losesContent(t.box), t.timeline.losesContent(t.aside)]).toEqual([0, false, false]);
    expect(t.timeline.contentsOf(t.stays).size).toBe(0);
    expect(t.timeline.moving()).toBe(false);
    await t.answer("ui/presence");
    expect(t.said()).toEqual([]);
  });

  test("on a new connection, nothing of it is left and late answers change nothing", async () => {
    const t = await leaving();
    t.now.epoch += 1;
    t.timeline.forget();
    t.timeline.dropRetired();
    await answered();
    expect(t.said()).toEqual(["release pin", "release panel pin", "[destroy old, destroy panel]"]);
    expect([t.timeline.retiring.size, t.timeline.exiting("box")]).toEqual([0, false]);
    expect([t.timeline.losesContent(t.box), t.timeline.losesContent(t.aside)]).toEqual([false, false]);
    expect(t.timeline.retiringNames()).toEqual([]);
    const root = t.tree.create(null, "next", "div", "main");
    t.tree.root = root;
    await t.answer("ui/presence");
    expect(t.said()).toEqual([]);
  });

  test("an exit that outlives its screen ends without a message to the new one", async () => {
    const t = await leaving();
    const [retiring] = [...t.timeline.retiring];
    t.now.epoch += 1;
    t.tree.root = t.tree.create(null, "next", "div", "main");
    t.timeline.retireNow(retiring!);
    await answered();
    expect(t.said()).toEqual(["end regions old", "release pin"]);
  });
});
