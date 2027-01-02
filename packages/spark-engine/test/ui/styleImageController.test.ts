import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { StyleImageController } from "../../src/game/modules/ui/media/StyleImageController";
import type { StyleBendsParams } from "../../src/game/modules/ui/classes/messages/StyleBendsMessage";
import type { UIContext } from "../../src/game/modules/ui/media/PictureResolver";
import type { StyleBend, StylePictureChannel } from "../../src/game/modules/ui/media/StyleImagePort";
import { UIStateStore, type UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { ElementTree } from "../../src/game/modules/ui/tree/ElementTree";
import type { OwnedMotion } from "../../src/game/modules/ui/types/OwnedMotion";

interface Beat {
  number: number;
}

interface Write {
  id: string;
  picture: string | undefined;
  from: string;
  instant: boolean;
  bends: boolean;
  beat: number | undefined;
  finish: () => void;
}

const pictureOf = (events: readonly { assets?: string[] }[]): string => events.at(-1)?.assets?.join(" ") ?? "";

function controllerOf(styleImages: SparkProgram["styleImages"], state: UIState = {}, prefix = "e") {
  const program = { styleImages } as unknown as SparkProgram;
  const store = new UIStateStore();
  store.state = state;
  const tree = new ElementTree(
    {
      nodePath: (node) => (node as { path?: string }).path,
      isSlotPath: () => false,
      isMarked: () => false,
    },
    { marks: () => false },
    () => false,
  );
  const writes: Write[] = [];
  const restored: { id: string; picture: string }[] = [];
  const motions: OwnedMotion[] = [];
  const samples: { ids: string[]; answer: (values?: Record<string, string>) => void }[] = [];
  const afterSent: (() => void)[] = [];
  const standing = new Map<string, string>();
  const bends: { params: StyleBendsParams; answer: (moved: string[]) => void }[] = [];
  const empty = new Set<Element>();
  const pictured: string[] = [];
  const now = {
    beat: undefined as Beat | undefined,
    composing: false,
    context: undefined as UIContext | undefined,
    bending: [] as Element[],
    leaving: new Set<Element>(),
    lost: new Set<Element>(),
    marks: new Map<string, boolean>(),
    showing: new Map<string, number>(),
    presence: undefined as StyleBend<Beat> | undefined,
  };
  const image: StylePictureChannel = {
    styleInstructions: (_element, picture, before) => [{ control: "show", content: { background: picture, imageNames: picture, srcs: [pictureOf(before)] } }],
    recorded: (_previous, sequence) => sequence.map(({ control, assets, speaker }) => ({ control, assets, speaker })),
    shownIn: (events) => (pictureOf(events) ? { assets: [pictureOf(events)] } : undefined),
    restoreOn: async (_target, element, shows) => {
      restored.push({ id: element.id, picture: pictureOf(shows ?? []) });
      standing.set(element.id, pictureOf(shows ?? []));
    },
    writeStyle: (_target, element, picture, before, instant, bends, _departing, beat) =>
      new Promise((finish) => {
        writes.push({ id: element.id, picture, from: pictureOf(before), instant, bends, beat, finish });
        standing.set(element.id, picture ?? "");
      }),
  };
  const styles = new StyleImageController<Beat>(
    store,
    tree,
    { contentSlots: () => new Set<string>(), drawnTree: () => [], placeKeys: () => new Map(), waits: () => false, refilledElement: (cleared) => [...cleared] },
    {
      program: () => program,
      context: () => now.context,
      replaying: () => false,
      image: () => image,
      beat: () => now.beat,
      moving: () => true,
      attached: (element) => tree.findElementById(element.id) === element,
      leaving: (element) => now.leaving.has(element),
      keepsLook: () => false,
      waitsWith: () => undefined,
      moves: () => false,
      ownsPresence: (bend, element) => now.presence === bend && !now.lost.has(element),
      pictureEmptied: () => false,
      showingClaims: () => now.showing,
      own: (_beat, motion) => motions.push(motion),
      noteBending: (elements) => now.bending.push(...elements),
      markHolder: (element, marks) => now.marks.set(element.id, marks),
      notePictured: (element) => pictured.push(element.id),
      empty: (element) => empty.has(element),
      keptHidden: () => false,
      composing: () => now.composing,
      afterSent: (work) => void (now.composing ? afterSent.push(work) : work()),
      bend: (params) => new Promise((answer) => bends.push({ params, answer })),
      sample: (ids) =>
        new Promise((answer) =>
          samples.push({
            ids,
            answer: (values) => answer(values && Object.fromEntries(Object.entries(values).map(([id, image]) => [id, { image, stands: standing.get(id) ?? "" }]))),
          }),
        ),
      scriptWaits: () => false,
    },
  );
  const root = tree.create(null, prefix, "div", "");
  tree.root = root;
  const holder = (name: string) => {
    const element = tree.create(root, `${prefix}-${name}-${root.nextChildIndex(name)}`, "div", name);
    tree.create(element, `${element.id}-image`, "div", "image");
    tree.notePath(element, { path: `/${name}` } as never, "main");
    return element;
  };
  const report = (element: Element, picture: string) => {
    styles.receiveStyleImage({ element: element.id, image: picture });
    writes.at(-1)?.finish();
  };
  const choose = (element: Element, image: string, bend: number | undefined, played = true, stands = standing.get(element.id) ?? "") => {
    if (played) {
      standing.set(element.id, image);
    }
    styles.receiveStyleImage({ element: element.id, image, bend: bend!, ...(played ? { stands: image, drew: true } : { stands }) });
  };
  const bend = (number: number) => {
    const beat = { number };
    now.beat = beat;
    const composition = { bending: now.bending.splice(0) };
    styles.registerStyleBends(beat, composition);
    const motion = motions.at(-1)!;
    const started = motion.start();
    const { params, answer } = bends.at(-1)!;
    const sample = {
      ids: params.choices.map(({ element }) => element),
      answer: (values: Record<string, string>) => {
        for (const [element, image] of Object.entries(values)) {
          choose(tree.findElementById(element)!, image, params.bend, false);
        }
        answer([]);
      },
    };
    return { motion, started, sample, params, answer };
  };
  const answered = () => new Promise((resolve) => setImmediate(resolve));
  const carriedPictures = (element: Element) => {
    styles.carryReportedStyleImages();
    delete store.state.styleImage?.[element.id];
    const before = writes.length;
    styles.replayCarriedStylePictures({}, () => {});
    return writes.slice(before).map(({ picture }) => picture);
  };
  const batchSent = () => {
    now.composing = false;
    afterSent.splice(0).forEach((work) => work());
  };
  return { choose, standing, carriedPictures, store, tree, root, styles, holder, report, bend, batchSent, answered, now, writes, restored, motions, samples, empty, pictured };
}

describe("a style whose picture depends on what the screen shows, the line's variant or its speaker", () => {
  test.each([
    ["showing", (t: ReturnType<typeof controllerOf>, on: boolean) => (t.now.showing = new Map(on ? [["menu", 1]] : []))],
    ["variant", (t: ReturnType<typeof controllerOf>, on: boolean) => (t.store.state.line = on ? { variant: "menu" } : {})],
    ["speaker", (t: ReturnType<typeof controllerOf>, on: boolean) => (t.store.state.line = on ? { speaker: "menu" } : {})],
  ] as const)("`@%s` bends its holder when it starts matching and back when it stops", async (kind, set) => {
    const t = controllerOf({ box: { [kind]: ["menu"] }, plain: { always: true } });
    const box = t.holder("box");
    const plain = t.holder("plain");
    t.report(box, "calm");
    t.report(plain, "still");
    expect(t.styles.noteStyleConditions()).toEqual([]);

    set(t, true);
    expect(t.styles.noteStyleConditions()).toEqual([box]);
    expect(t.store.state.styleConditions).toEqual({ [`${kind}:menu`]: true });
    const first = t.bend(1);
    expect(first.sample.ids).toEqual([box.id]);
    first.sample.answer({ [box.id]: "glad" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ id: box.id, picture: "glad", from: "calm", instant: false, bends: true, beat: 1 });
    expect(t.store.state.styleImage?.[box.id]).toMatchObject({ wrote: "glad" });
    t.writes.at(-1)!.finish();
    await first.started;
    first.motion.finish();

    set(t, false);
    expect(t.styles.noteStyleConditions()).toEqual([box]);
    const second = t.bend(2);
    second.sample.answer({ [box.id]: "calm" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ id: box.id, picture: "calm", from: "glad", instant: false, bends: true, beat: 2 });
    expect(t.writes.filter(({ id }) => id === plain.id)).toHaveLength(1);
    expect(t.styles.noteStyleConditions()).toEqual([]);
  });

  test("a picture an instruction wrote is held until the condition of its style changes", () => {
    const t = controllerOf({ box: { variant: ["left"] } });
    const box = t.holder("box");
    t.report(box, "calm");
    t.styles.holdStyleImageElements([box], [{ control: "show", assets: ["written"], speaker: "" }]);
    const before = t.writes.length;
    t.report(box, "calm");
    expect(t.writes).toHaveLength(before);
    expect(t.store.state.styleImage?.[box.id]).toMatchObject({ held: true });

    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    expect(t.store.state.styleImage?.[box.id]).toMatchObject({ due: true });
    expect(t.store.state.styleImage?.[box.id]).not.toHaveProperty("held");
    t.report(box, "calm");
    expect(t.writes.at(-1)).toMatchObject({ picture: "calm", from: "written" });
  });
});

describe("a bend another one interrupts", () => {
  const bending = () => {
    const t = controllerOf({ box: { variant: ["left", "right"] } });
    const box = t.holder("box");
    t.report(box, "calm");
    t.styles.noteStyleConditions();
    const turn = (number: number, variant: string) => {
      t.store.state.line = { variant };
      t.styles.noteStyleConditions();
      return t.bend(number);
    };
    return { ...t, box, turn };
  };

  test("draws its last picture whole when it settles, and the next bend starts from that picture", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    first.sample.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.restored).toEqual([]);

    first.motion.settle();
    expect(t.restored).toEqual([{ id: t.box.id, picture: "lefty" }]);
    const second = t.turn(2, "right");
    second.sample.answer({ [t.box.id]: "righty" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "righty", from: "lefty", instant: false, bends: true, beat: 2 });
    second.motion.settle();
    expect(t.restored).toEqual([
      { id: t.box.id, picture: "lefty" },
      { id: t.box.id, picture: "righty" },
    ]);
  });

  test("draws nothing for a picture the page answers after the next line's pictures were sent", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    first.motion.settle();
    const second = t.turn(2, "right");
    const before = t.writes.length;
    first.sample.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes).toHaveLength(before);
    second.sample.answer({ [t.box.id]: "righty" });
    await t.answered();
    expect(t.writes.slice(before)).toMatchObject([{ picture: "righty", from: "calm", instant: false, bends: true }]);
  });

  test.each([
    ["nothing", {}],
    ["its own picture", { box: "lefty" }],
  ])("drops a report kept for a line when the page answers it %s after the next line's pictures were sent", async (_, answer: { box?: string }) => {
    const t = bending();
    const first = t.turn(1, "left");
    t.styles.receiveStyleImage({ element: t.box.id, image: "stale" });
    const second = t.turn(2, "right");
    const before = t.writes.length;
    first.sample.answer(answer.box ? { [t.box.id]: answer.box } : {});
    await t.answered();
    expect(t.writes).toHaveLength(before);
    second.sample.answer({ [t.box.id]: "righty" });
    await t.answered();
    expect(t.writes.slice(before)).toMatchObject([{ picture: "righty", from: "calm", bends: true }]);
  });

  test("writes the picture at once when it settled in its own beat before the page answered", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    first.motion.settle();
    first.sample.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "lefty", from: "calm", instant: true, bends: false, beat: 1 });
  });

  test("bends the picture although a newer beat came before the page answered, and draws it whole once that settles (I-4966)", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    t.now.beat = { number: 2 };
    first.sample.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "lefty", from: "calm", instant: false, bends: true, beat: 1 });
    expect(t.restored).toEqual([]);
    first.motion.settle();
    expect(t.restored).toEqual([{ id: t.box.id, picture: "lefty" }]);
  });

  test("leaves the bend the page plays alone when a newer beat came before its report (I-4966)", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    const before = t.writes.length;
    t.now.beat = { number: 2 };
    t.choose(t.box, "lefty", first.params.bend);
    await t.answered();
    expect(t.writes).toHaveLength(before);
    expect(t.restored).toEqual([]);
    first.answer([t.box.id]);
    await first.started;
    first.motion.finish();
    await t.answered();
    expect(t.styles.bends.moving).toBe(false);
    expect(t.restored).toEqual([]);
  });

  test("asks which picture stands when the page never reported the line, and draws the one its style names", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    const before = t.writes.length;
    t.styles.receiveStyleImage({ element: t.box.id, image: "lefty" });
    expect(t.writes).toHaveLength(before);
    first.answer([]);
    await t.answered();
    expect(t.writes).toHaveLength(before);
    t.samples[0]!.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes.slice(before)).toMatchObject([{ picture: "lefty", from: "calm", bends: true }]);
  });

  test("plays the picture the page answers over a report that arrived while it waited", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    const before = t.writes.length;
    t.styles.receiveStyleImage({ element: t.box.id, image: "stale" });
    first.sample.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes.slice(before)).toMatchObject([{ picture: "lefty", from: "calm", bends: true }]);
  });

  test("ends when the page connects again, so the first report of the new page is written at once", async () => {
    const t = bending();
    const first = t.turn(1, "left");
    const before = t.writes.length;
    t.styles.connected();
    t.report(t.box, "lefty");
    expect(t.writes.slice(before)).toMatchObject([{ picture: "lefty", from: "calm", instant: true, bends: false }]);
    first.sample.answer({});
    await t.answered();
    expect(t.writes).toHaveLength(before + 1);
  });
});

describe("an arrival whose element a newer line bends", () => {
  const arriving = (...presence: ("initial" | "show" | "hide")[]) => {
    const t = controllerOf({ box: { presence: presence.length > 0 ? presence : ["initial"], variant: ["left"] } });
    const box = t.holder("box");
    t.styles.noteStyleConditions();
    const arrival = t.styles.bends.presence([box], "show", () => false)!;
    t.now.presence = arrival;
    t.styles.bends.carried(arrival, () => false);
    const line = () => {
      t.store.state.line = { variant: "left" };
      t.styles.noteStyleConditions();
      return t.bend(2);
    };
    const report = (picture: string, bend?: number, played = true) =>
      bend === undefined ? t.styles.receiveStyleImage({ element: box.id, image: picture }) : t.choose(box, picture, bend, played);
    const record = () => t.store.state.styleImage?.[box.id];
    const saved = () => t.store.saved().styleImage?.[box.id];
    const settledPicture = async (picture: string, line?: { answer: (moved: string[]) => void }) => {
      const ended = t.styles.bends.ended(arrival);
      await t.answered();
      line?.answer([]);
      await t.answered();
      expect(t.samples).toHaveLength(1);
      t.samples[0]!.answer({ [box.id]: picture });
      await t.answered();
      t.writes.at(-1)?.finish();
      await ended;
    };
    return { ...t, box, arrival, line, report, record, saved, settledPicture };
  };

  test("leaves the `@show` picture a line passes through out of a save and out of the preview", async () => {
    const t = arriving("show");
    t.report("faint", t.arrival.id);
    const line = t.line();
    t.report("faint", line.params.bend);
    expect(t.saved()?.wrote).toBeUndefined();
    await t.settledPicture("lefty", line);
    expect(t.saved()).toMatchObject({ wrote: "lefty" });
    expect(t.carriedPictures(t.box)).toEqual(["lefty"]);
  });

  test("asks once about an element an arrival and a line shared, when the last of the two ends", async () => {
    const t = arriving();
    const { params, answer } = t.line();
    t.styles.bends.settlePresence([t.arrival])();
    t.report("lefty", params.bend);
    t.report("hovered");
    await t.answered();
    expect(t.samples).toEqual([]);
    expect(t.writes).toEqual([]);
    answer([]);
    await t.answered();
    expect(t.samples.map(({ ids }) => ids)).toEqual([[t.box.id]]);
    t.samples[0]!.answer({ [t.box.id]: "hovered" });
    await t.answered();
    expect(t.writes).toMatchObject([{ picture: "hovered", from: "lefty", bends: true }]);
    expect(t.record()).toMatchObject({ wrote: "hovered" });
  });

  test.each([
    ["with an `@hide` picture", true],
    ["without an `@hide` picture", false],
  ])("draws no late answer on an element that is leaving %s", async (_, hides) => {
    const t = hides ? arriving("initial", "hide") : arriving();
    t.styles.bends.settlePresence([t.arrival])();
    const departure = t.styles.bends.presence([t.box], "hide", () => false);
    expect(Boolean(departure)).toBe(hides);
    if (departure) {
      t.now.presence = departure;
      t.styles.bends.carried(departure, () => false);
    } else {
      t.now.leaving.add(t.box);
    }
    t.samples[0]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.writes).toEqual([]);
  });

  test("keeps the settled picture when the arrival's own report comes while that picture is drawn", async () => {
    const t = arriving("show");
    t.styles.bends.settlePresence([t.arrival])();
    t.samples[0]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.writes).toHaveLength(1);
    t.report("faint", t.arrival.id);
    expect(t.record()).toMatchObject({ wrote: "calm", shows: [{ assets: ["calm"] }] });
    expect(t.saved()).toMatchObject({ wrote: "calm" });
  });

  test("draws the later of two answers when an arrival settles while its end is already being asked about", async () => {
    const t = arriving("show");
    t.report("faint", t.arrival.id);
    const ended = t.styles.bends.ended(t.arrival);
    await t.answered();
    t.styles.bends.settlePresence([t.arrival])();
    t.samples[0]!.answer({ [t.box.id]: "hovered" });
    await t.answered();
    expect(t.writes).toEqual([]);
    t.samples[1]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.writes).toMatchObject([{ picture: "calm", from: "faint", instant: true }]);
    t.writes[0]!.finish();
    await ended;
    t.report("hovered");
    expect(t.record()).toMatchObject({ wrote: "hovered" });
  });

  test("carries the answer into the preview, not a report that waited behind the question", async () => {
    const t = arriving("show");
    t.report("stale");
    await t.settledPicture("calm");
    expect(t.carriedPictures(t.box)).toEqual(["calm"]);
  });

  test.each([
    ["is settled", true],
    ["still runs", false],
  ])("keeps the line's picture when the arrival %s and its report comes late", async (_, settles) => {
    const t = arriving();
    if (settles) {
      t.styles.bends.settlePresence([t.arrival])();
    }
    const { params } = t.line();
    t.report("lefty", params.bend);
    const before = structuredClone(t.record());
    t.report("calm", t.arrival.id);
    t.report("calm", t.arrival.id, false);
    await t.answered();
    expect(before).toMatchObject({ wrote: "lefty" });
    expect(t.record()).toEqual(before);
    expect(t.store.saved().styleImage?.[t.box.id]).toMatchObject({ wrote: "lefty" });
    expect(t.writes).toEqual([]);
  });

  test("keeps the line's picture when the page answered the arrival's question before it applied the line", async () => {
    const t = arriving();
    t.styles.bends.settlePresence([t.arrival])();
    const { params } = t.line();
    t.samples[0]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.writes).toEqual([]);
    t.report("lefty", params.bend);
    expect(t.record()).toMatchObject({ wrote: "lefty" });
    expect(t.saved()).toMatchObject({ wrote: "lefty" });
    expect(t.writes).toEqual([]);
    expect(t.carriedPictures(t.box)).toEqual(["lefty"]);
  });

  test("leaves the `@show` picture out of a save when the page applied the line before the arrival settled", async () => {
    const t = arriving("show");
    t.report("faint", t.arrival.id);
    const { params, answer } = t.line();
    t.styles.bends.settlePresence([t.arrival])();
    t.report("faint", params.bend);
    expect(t.saved()?.wrote).toBeUndefined();
    answer([]);
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.saved()).toMatchObject({ wrote: "lefty" });
    expect(t.writes).toMatchObject([{ picture: "lefty", from: "faint" }]);
    expect(t.carriedPictures(t.box)).toEqual(["lefty"]);
  });

  test("leaves the `@show` picture of a second arrival out of a save when the first one's question is answered during it", async () => {
    const t = arriving("show");
    t.styles.bends.settlePresence([t.arrival])();
    const second = t.styles.bends.presence([t.box], "show", () => false)!;
    t.now.presence = second;
    t.styles.bends.carried(second, () => false);
    t.report("faint", second.id);
    t.samples[0]!.answer({ [t.box.id]: "faint" });
    await t.answered();
    expect(t.saved()?.wrote).toBeUndefined();
    expect(t.writes).toEqual([]);
  });

  test("draws the settled picture once an arrival with an `@show` picture ends, also after the line's own", async () => {
    const t = arriving("show");
    const line = t.line();
    t.report("faint", line.params.bend);
    t.report("faint", t.arrival.id);
    await t.settledPicture("lefty", line);
    expect(t.writes).toMatchObject([{ picture: "lefty", from: "faint", bends: true }]);
  });

  test.each([
    ["played", true],
    ["could not play", false],
  ])("leaves a script's picture alone when an `@show` picture the page %s is reported after it", async (_, played) => {
    const t = arriving("show");
    t.styles.holdStyleImageElements([t.box], [{ control: "show", assets: ["written"], speaker: "" }]);
    t.report("faint", t.arrival.id, played);
    expect(t.store.saved().styleImage?.[t.box.id]).toMatchObject({ held: true });
    void t.styles.bends.ended(t.arrival);
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.record()).toMatchObject({ held: true, wrote: "calm", shows: [{ assets: ["written"] }] });
    expect(t.writes).toEqual([]);
  });
});

test.each([
  ["played", true],
  ["could not play", false],
])("a script's picture written after a line's pictures were sent stays when the page %s the line's", async (_, played) => {
  const t = controllerOf({ box: { variant: ["left"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  t.styles.noteStyleConditions();
  t.store.state.line = { variant: "left" };
  t.styles.noteStyleConditions();
  const { params, motion } = t.bend(1);
  t.styles.holdStyleImageElements([box], [{ control: "show", assets: ["written"], speaker: "" }]);
  const before = t.writes.length;
  t.choose(box, "lefty", params.bend, played);
  motion.settle();
  await t.answered();
  expect(t.writes).toHaveLength(before);
  expect(t.restored).toEqual([]);
  expect(t.store.state.styleImage?.[box.id]).toMatchObject({ held: true, wrote: "lefty", shows: [{ assets: ["written"] }] });
});

test("an element that returns before its departure ends is asked about, and gets the picture its style names now", async () => {
  const t = controllerOf({ box: { presence: ["hide"], variant: ["left"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  const departure = t.styles.bends.presence([box], "hide", () => false)!;
  t.now.presence = departure;
  t.styles.bends.carried(departure, () => false);
  t.now.presence = undefined;
  t.choose(box, "away", departure.id);
  const ended = t.styles.bends.ended(departure);
  await t.answered();
  t.samples[0]!.answer({ [box.id]: "calm" });
  await t.answered();
  expect(t.writes.at(-1)).toMatchObject({ picture: "calm", from: "away" });
  expect(t.store.saved().styleImage?.[box.id]).toMatchObject({ wrote: "calm" });
  t.writes.at(-1)!.finish();
  await ended;
});

test.each([
  ["draws nothing on a box a script hid before", true, []],
  ["draws the `@hide` picture on a box that is still shown", false, ["away"]],
])("a group that leaves %s", (_, hidden, drawn) => {
  const t = controllerOf({ box: { presence: ["hide"] } });
  t.now.context = { style: { box: { image: "calm", "@hide": { image: "away" } } } } as unknown as UIContext;
  const box = t.holder("box");
  t.report(box, "calm");
  if (hidden) {
    t.styles.holdStyleImageElements([box], [{ control: "hide" }]);
    t.empty.add(box);
    t.standing.set(box.id, "");
  }
  const departure = t.styles.bends.presence([t.root], "hide", () => false)!;
  t.now.presence = departure;
  const { choices } = t.styles.bends.carried(departure, () => false);
  expect(choices.flatMap(({ writes }) => writes.map(({ picture }) => picture))).toEqual(drawn);
  const before = t.writes.length;
  t.choose(box, "away", departure.id, false);
  expect(t.writes.slice(before).map(({ picture }) => picture)).toEqual(drawn);
});

test("a line that settles before its pictures were sent is asked about, and draws the picture its style names", async () => {
  const t = controllerOf({ box: { variant: ["left"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  t.styles.noteStyleConditions();
  t.store.state.line = { variant: "left" };
  t.styles.noteStyleConditions();
  t.now.beat = { number: 1 };
  t.styles.registerStyleBends(t.now.beat, { bending: t.now.bending.splice(0) });
  t.motions.at(-1)!.settle();
  await t.answered();
  expect(t.samples.map(({ ids }) => ids)).toEqual([[box.id]]);
  t.samples[0]!.answer({ [box.id]: "lefty" });
  await t.answered();
  expect(t.writes.at(-1)).toMatchObject({ picture: "lefty", from: "calm" });
});

test("a report about an element the page no longer answers for is drawn", async () => {
  const t = controllerOf({ box: { presence: ["initial"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  const arrival = t.styles.bends.presence([box], "show", () => false)!;
  expect(t.styles.bends.owned(arrival)).toBeUndefined();
  await t.answered();
  t.samples[0]!.answer({});
  await t.answered();
  t.report(box, "hovered");
  expect(t.writes.at(-1)).toMatchObject({ picture: "hovered", from: "calm" });
});

describe("an element nobody can say the picture of", () => {
  const doubted = () => {
    const t = controllerOf({ box: { variant: ["left"], presence: ["hide"] } });
    const box = t.holder("box");
    t.report(box, "calm");
    t.styles.noteStyleConditions();
    const written = () => {
      t.styles.holdStyleImageElements([box], [{ control: "show", assets: ["written"], speaker: "" }]);
      t.standing.set(box.id, "written");
    };
    const lose = () => {
      expect(t.styles.bends.owned(t.styles.bends.presence([box], "hide", () => false)!)).toBeUndefined();
    };
    return { ...t, box, lose, written };
  };

  test("keeps a picture the script writes on it, and lets the style's next change take it back", async () => {
    const t = doubted();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    t.lose();
    t.written();
    const before = t.writes.length;
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes).toHaveLength(before);
    expect(t.store.saved().styleImage?.[t.box.id]).toMatchObject({ held: true, wrote: "lefty", shows: [{ assets: ["written"] }] });
    t.report(t.box, "hovered");
    expect(t.writes.at(-1)).toMatchObject({ picture: "hovered", from: "written" });
  });

  test.each([
    ["hovered", 1],
    ["calm", 0],
  ])("whose style names %s once the page answers gives its style %i writes over the script's picture", async (named, writes) => {
    const t = doubted();
    t.lose();
    t.written();
    const before = t.writes.length;
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: named });
    await t.answered();
    expect(t.writes.slice(before).map(({ picture }) => picture)).toEqual(Array(writes).fill(named));
  });

  test("is asked about again when the script writes during the question and the style has changed too", async () => {
    const t = doubted();
    t.lose();
    await t.answered();
    t.written();
    t.samples[0]!.answer({ [t.box.id]: "hovered" });
    await t.answered();
    expect(t.samples).toHaveLength(2);
    t.samples[1]!.answer({ [t.box.id]: "hovered" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "hovered", from: "written" });
  });

  test("remembers what a line's late report says its style names", async () => {
    const t = doubted();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    const line = t.bend(1);
    t.now.presence = t.styles.bends.presence([t.box], "hide", () => false)!;
    t.styles.bends.carried(t.now.presence, () => false);
    t.choose(t.box, "lefty", line.params.bend, false);
    t.written();
    expect(t.styles.recordOf(t.box)).toMatchObject({ held: true, wrote: "lefty" });
  });

  test("forgets what a line's report says its style names when a newer line changed that before the report came", async () => {
    const t = doubted();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    const line = t.bend(1);
    t.store.state.line = {};
    t.styles.noteStyleConditions();
    const newer = t.bend(2);
    t.choose(t.box, "lefty", line.params.bend, false);
    t.written();
    const before = t.writes.length;
    line.answer([]);
    newer.answer([]);
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.writes).toHaveLength(before);
    expect(t.styles.recordOf(t.box)).toMatchObject({ held: true, wrote: "calm" });
  });

  test("gets its style's picture when the script's picture on it is cleared before the page answers", async () => {
    const t = doubted();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    t.lose();
    t.styles.holdStyleImageElements([t.box], [{ control: "show", assets: ["written"], speaker: "" }]);
    t.tree.clearReach = () => [t.box];
    t.styles.redrawStylePictures(["box"]);
    t.standing.set(t.box.id, "");
    t.empty.add(t.box);
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "lefty" });
    expect(t.store.state.styleImage?.[t.box.id]).not.toHaveProperty("held");
  });

  test("is asked about only once the batch being composed has been sent", async () => {
    const t = doubted();
    t.now.composing = true;
    t.lose();
    await t.answered();
    void t.styles.bends.ask();
    await t.answered();
    expect(t.samples).toEqual([]);
    t.batchSent();
    await t.answered();
    expect(t.samples.map(({ ids }) => ids)).toEqual([[t.box.id]]);
  });

  test("is asked about again when the page never got the question", async () => {
    const t = doubted();
    t.lose();
    await t.answered();
    t.samples[0]!.answer();
    await t.answered();
    t.report(t.box, "hovered");
    await t.answered();
    expect(t.samples).toHaveLength(2);
    t.samples[1]!.answer({ [t.box.id]: "hovered" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "hovered", from: "calm" });
  });

  test("does not come back when it left on its `@hide` picture and its style names none", async () => {
    const t = doubted();
    t.report(t.box, "");
    t.standing.set(t.box.id, "away");
    t.empty.add(t.box);
    t.lose();
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "" });
    await t.answered();
    expect(t.pictured).toEqual([]);
    expect(t.writes.at(-1)).toMatchObject({ picture: undefined, from: "away", instant: true });
    expect(t.store.state.styleImage?.[t.box.id]).toMatchObject({ wrote: "", shows: [] });
  });

  test("is drawn when a line reports that its picture stands in an element that was hidden with what else it held", async () => {
    const t = doubted();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    t.standing.set(t.box.id, "lefty");
    t.empty.add(t.box);
    const line = t.bend(1);
    const before = t.writes.length;
    t.choose(t.box, "lefty", line.params.bend, false);
    expect(t.writes.slice(before)).toMatchObject([{ picture: "lefty" }]);
  });

  test("is drawn whole when the page answers after its line's motion that the picture its style names stands", async () => {
    const t = doubted();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    const line = t.bend(1);
    t.standing.set(t.box.id, "lefty");
    line.answer([]);
    await t.answered();
    expect(t.restored).toEqual([]);
    t.samples[0]!.answer({ [t.box.id]: "lefty" });
    await t.answered();
    expect(t.restored).toEqual([{ id: t.box.id, picture: "lefty" }]);
  });

  test("is drawn again when its picture stands but the element was hidden with what else it held", async () => {
    const t = doubted();
    t.standing.set(t.box.id, "calm");
    t.empty.add(t.box);
    t.lose();
    const before = t.writes.length;
    await t.answered();
    t.samples[0]!.answer({ [t.box.id]: "calm" });
    await t.answered();
    expect(t.writes.slice(before)).toMatchObject([{ picture: "calm", instant: true }]);
  });
});

test("an arrival that loses one of its elements before it is sent carries only the others, and that one is asked about", async () => {
  const t = controllerOf({ box: { presence: ["initial"] } });
  const [lost, kept] = [t.holder("box"), t.holder("box")];
  t.report(lost!, "calm");
  const arrival = t.styles.bends.presence([lost!, kept!], "show", () => false)!;
  t.now.presence = arrival;
  t.now.lost.add(lost!);
  expect(t.styles.bends.owned(arrival)).toBe(arrival);
  expect(t.styles.bends.carried(arrival, () => false).choices.map(({ element }) => element)).toEqual([kept!.id]);
  await t.answered();
  expect(t.samples.map(({ ids }) => ids)).toEqual([[lost!.id]]);
  t.samples[0]!.answer({ [lost!.id]: "hovered" });
  await t.answered();
  expect(t.writes.at(-1)).toMatchObject({ id: lost!.id, picture: "hovered" });
});

test("an element that arrives again takes its style's picture back from the script, also when the page could draw only the first of the two", () => {
  const t = controllerOf({ box: { presence: ["initial"] } });
  t.now.context = { style: { box: { image: "calm", "@initial": { image: "folded" } } } } as unknown as UIContext;
  const box = t.holder("box");
  t.report(box, "calm");
  t.styles.holdStyleImageElements([box], [{ control: "show", assets: ["written"], speaker: "" }]);
  const arrival = t.styles.bends.presence([box], "show", () => false)!;
  t.now.presence = arrival;
  expect(t.styles.bends.carried(arrival, () => false).choices[0]!.initial!.map(({ picture }) => picture)).toEqual(["folded"]);
  t.styles.receiveStyleImage({ element: box.id, image: "calm", bend: arrival.id, stands: "folded", drew: true });
  expect(t.writes.at(-1)).toMatchObject({ picture: "calm", from: "folded", bends: true });
  expect(t.store.state.styleImage?.[box.id]?.held).toBeUndefined();
});

test("the settled picture is drawn when the page stands on one the record did not know", async () => {
  const t = controllerOf({ box: { presence: ["show"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  const arrival = t.styles.bends.presence([box], "show", () => false)!;
  t.now.presence = arrival;
  t.styles.bends.carried(arrival, () => false);
  t.styles.bends.settlePresence([arrival])();
  t.choose(box, "faint", arrival.id);
  t.samples[0]!.answer({ [box.id]: "calm" });
  await t.answered();
  expect(t.writes.at(-1)).toMatchObject({ picture: "calm", from: "faint", instant: true });
  expect(t.store.saved().styleImage?.[box.id]).toMatchObject({ wrote: "calm" });
});

describe("a script's picture on an element the page has not reported", () => {
  const written = (presence: ("initial" | "show")[]) => {
    const t = controllerOf({ box: { presence, variant: ["left"] } });
    t.now.context = { style: { box: { image: "calm", "@variant(left)": { image: "folded" }, "@initial": { image: "folded" } } } } as unknown as UIContext;
    const box = t.holder("box");
    t.styles.noteStyleConditions();
    return { ...t, box, hold: () => t.styles.holdStyleImageElements([box], [{ control: "show", assets: ["written"], speaker: "" }]) };
  };

  test("gets no picture from a line whose styles changed before the script wrote it", () => {
    const t = written([]);
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    t.hold();
    const { params } = t.bend(1);
    expect(params.choices).toMatchObject([{ element: t.box.id, writes: [] }]);
    t.choose(t.box, "folded", params.bend, false);
    expect(t.writes).toEqual([]);
    expect(t.store.state.styleImage?.[t.box.id]).toMatchObject({ held: true, wrote: "folded", shows: [{ assets: ["written"] }] });
  });

  test("gets no `@initial` picture when it arrives", () => {
    const t = written(["initial"]);
    t.hold();
    const arrival = t.styles.bends.presence([t.box], "show", () => false)!;
    t.now.presence = arrival;
    expect(t.styles.bends.carried(arrival, () => false).choices).toMatchObject([{ element: t.box.id, initial: [], writes: [] }]);
  });
});

test("a report that waited behind a line a newer line replaced is not carried into the preview", async () => {
  const t = controllerOf({ box: { variant: ["left", "right"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  t.styles.noteStyleConditions();
  const turn = (number: number, variant: string) => {
    t.store.state.line = { variant };
    t.styles.noteStyleConditions();
    return t.bend(number);
  };
  const first = turn(1, "left");
  t.styles.receiveStyleImage({ element: box.id, image: "stale" });
  turn(2, "right");
  first.answer([]);
  await t.answered();
  t.store.state.line = { variant: "left" };
  expect(t.carriedPictures(box)).not.toContain("stale");
  expect(t.writes.map(({ picture }) => picture)).not.toContain("stale");
});

test("a report for a line that a newer line replaced is not carried into the preview", () => {
  const t = controllerOf({ box: { variant: ["left", "right"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  t.styles.noteStyleConditions();
  const [first, second] = ["left", "right"].map((variant, i) => {
    t.store.state.line = { variant };
    t.styles.noteStyleConditions();
    return t.bend(i + 1).params.bend;
  });
  t.choose(box, "righty", second);
  t.choose(box, "lefty", first);
  t.styles.carryReportedStyleImages();
  delete t.store.state.styleImage![box.id];
  const before = t.writes.length;
  t.styles.replayCarriedStylePictures({}, () => {});
  expect(t.writes.slice(before).map(({ picture }) => picture)).toEqual(["righty"]);
});

test("a line that settles after the next line's pictures were sent does not draw its own again", async () => {
  const t = controllerOf({ box: { variant: ["left", "right"] } });
  const box = t.holder("box");
  t.report(box, "calm");
  t.styles.noteStyleConditions();
  const turn = (number: number, variant: string) => {
    t.store.state.line = { variant };
    t.styles.noteStyleConditions();
    return t.bend(number);
  };
  const first = turn(1, "left");
  t.choose(box, "lefty", first.params.bend);
  turn(2, "right");
  first.motion.settle();
  await t.answered();
  expect(t.restored).toEqual([]);
});

describe("a checkpoint in the middle of a bend", () => {
  const STYLES = { box: { variant: ["left"], presence: ["initial" as const, "show" as const] } };

  test("holds the picture the bend is on its way to, and restores it on the element at the same place", async () => {
    const t = controllerOf(STYLES);
    const box = t.holder("box");
    t.report(box, "calm");
    t.styles.noteStyleConditions();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    t.bend(1).sample.answer({ [box.id]: "lefty" });
    await t.answered();
    expect(t.writes.at(-1)).toMatchObject({ picture: "lefty", bends: true });
    const saved = structuredClone(t.store.saved());
    expect(saved.styleImage?.[box.id]).toMatchObject({ at: "main/box@0", wrote: "lefty" });

    const after = controllerOf(STYLES, saved, "f");
    const drawnAgain = after.holder("box");
    after.styles.adoptStyleImageRecords();
    await Promise.all(after.styles.restoreStyleImages());
    after.styles.noteRestoredStyleImages();
    expect(after.restored).toEqual([{ id: drawnAgain.id, picture: "lefty" }]);
    expect(Object.keys(after.store.state.styleImage ?? {})).toEqual([drawnAgain.id]);
    after.report(drawnAgain, "lefty");
    expect(after.writes).toEqual([]);
    after.report(drawnAgain, "calm");
    expect(after.writes.at(-1)).toMatchObject({ picture: "calm", from: "lefty", instant: false, bends: true });
  });

  test("is drawn again on a page that connects after the restore", async () => {
    const t = controllerOf(STYLES);
    const box = t.holder("box");
    t.report(box, "calm");
    t.styles.noteRestoredStyleImages();
    const before = t.writes.length;
    t.styles.connected();
    t.report(box, "calm");
    expect(t.writes.slice(before)).toMatchObject([{ picture: "calm", instant: true, bends: false }]);
  });

  test("leaves out the picture an arriving element only passes through", async () => {
    const t = controllerOf(STYLES);
    const box = t.holder("box");
    const bend = t.styles.bends.presence([box], "show", () => false)!;
    t.now.presence = bend;
    t.styles.bends.carried(bend, () => false);
    t.choose(box, "faint", bend.id, false);
    expect(t.writes.at(-1)).toMatchObject({ picture: "faint", instant: true });
    expect(t.store.state.styleImage?.[box.id]).toMatchObject({ wrote: "faint", passing: true });
    expect(t.store.saved().styleImage).toEqual({});
  });

  test("puts back the picture it saved on the screen that kept its elements", async () => {
    const t = controllerOf(STYLES);
    const box = t.holder("box");
    t.report(box, "calm");
    t.styles.noteStyleConditions();
    const saved = t.store.styleImageRecords();
    t.store.state.line = { variant: "left" };
    t.styles.noteStyleConditions();
    const running = t.bend(1);
    running.sample.answer({ [box.id]: "lefty" });
    await t.answered();

    t.styles.keepStyleImageRecords(saved);
    expect(t.restored).toEqual([{ id: box.id, picture: "calm" }]);
    expect(t.store.styleImageRecords()).toEqual(saved);
    t.report(box, "lefty");
    expect(t.writes.at(-1)).toMatchObject({ picture: "lefty", from: "calm", instant: false, bends: true });
  });
});

describe("the holders whose style picture the page has not told of", () => {
  test("are those that still take the picture their style chooses", () => {
    const always = { always: true } as const;
    const t = controllerOf({ fresh: always, told: always, scripted: always, going: always });
    const fresh = t.holder("fresh");
    const told = t.holder("told");
    const scripted = t.holder("scripted");
    const going = t.holder("going");
    expect(t.styles.unreportedStyleElements()).toEqual([fresh, told, scripted, going]);

    t.report(told, "calm");
    t.styles.holdStyleImageElements([scripted], [{ control: "show", assets: ["written"], speaker: "" }]);
    t.now.leaving.add(going);
    expect(t.styles.unreportedStyleElements()).toEqual([fresh]);
  });

  test("leave out a new holder whose picture the script set by its name before it opened again", () => {
    const t = controllerOf({ box: { always: true } }, { styleImageNames: { box: { holds: { "*": [] } } } });
    t.holder("box");
    expect(t.styles.unreportedStyleElements()).toEqual([]);
  });

  test("leave out a holder that waits for the answer of a style change", () => {
    const t = controllerOf({ box: { variant: ["left"] } });
    const box = t.holder("box");
    expect(t.styles.unreportedStyleElements()).toEqual([box]);
    t.now.bending.push(box);
    t.bend(1);
    expect(t.styles.unreportedStyleElements()).toEqual([]);
  });
});

describe("the mark on an element whose style gives a picture", () => {
  test("follows a sibling rule as an element moves, and takes the picture off with the mark", () => {
    const t = controllerOf({ "lamp + box": { always: true } });
    const lamp = t.holder("lamp");
    const box = t.holder("box");
    expect(t.styles.styleMatchesSiblings()).toBe(true);
    expect(t.styles.markStyleImage(box)).toBe(true);
    expect(t.styles.markStyleImage(lamp)).toBe(false);
    t.report(box, "lit");
    t.root.moveChildBefore(box, lamp);
    t.styles.remarkStyleImages(t.root.children);
    expect([...t.now.marks]).toEqual([[box.id, false]]);
    expect(t.writes.at(-1)).toMatchObject({ id: box.id, picture: undefined, from: "lit" });
    expect(t.store.state.styleImage).toEqual({});
  });
});
