import { describe, expect, test } from "vitest";
import type { ImageInstruction } from "../../src/game/core/types/Instruction";
import { ImageChannel } from "../../src/game/modules/ui/channels/ImageChannel";
import { pictureShown } from "../../src/game/modules/ui/utils/pictureSequence";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { PictureResolver, type UIContext } from "../../src/game/modules/ui/media/PictureResolver";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";
import type { ImageState } from "../../src/game/modules/ui/types/ImageState";
import { withTravels } from "./harness/pictureTravels";

const image = (name: string) => ({ $type: "image", $name: name, src: `/${name}.png` });

const show = (asset: string, more: Partial<ImageInstruction> = {}): ImageInstruction => ({ control: "show", assets: [asset], ...more });

const hide = (more: Partial<ImageInstruction> = {}): ImageInstruction => ({ control: "hide", ...more });

const answered = () => new Promise((resolve) => setImmediate(resolve));

function channelOf(places: Record<string, string[]>) {
  const store = new UIStateStore();
  const root = new Element(null, "root", "div", "ui");
  const elements = new Map<string, Element>();
  for (const id of Object.values(places).flat()) {
    if (!elements.has(id)) elements.set(id, new Element(root, id, "div", id));
  }
  const at = (id: string) => elements.get(id)!;
  const reach = (target: string) => (places[target] ?? []).map(at);
  const ids = (els: readonly Element[]) => els.map(({ id }) => id).join();
  const context = {
    system: { simulating: false as boolean, now: () => 0 },
    image: { sky: image("sky"), sea: image("sea") },
    framing: { left: { x: "25%", zoom: 2 } },
  };
  const log: string[] = [];
  const requests: any[] = [];
  const bent: any[] = [];
  const contents = new Map<Element, Set<string>>();
  const now = {
    moving: false,
    collecting: false,
    composing: false,
    leaving: new Set<string>(),
    arriving: new Set<string>(),
    fading: new Set<string>(),
    waiting: new Set<string>(),
    emptied: new Set<string>(),
    pinned: new Set<string>(),
    room: new Set<string>(),
    knownEmpty: false,
    names: false,
    hide: undefined as ((keepShown: boolean) => void) | undefined,
    note: undefined as (() => any) | undefined,
    report: undefined as (() => void) | undefined,
  };
  const pictures = new PictureResolver({
    context: () => context as unknown as UIContext,
    morphs: () => undefined,
    noteSources: () => {},
  });
  const images = new ImageChannel(
    {
      store,
      tree: { textElements: reach, clearReach: (target) => reach(target), findElements: (target) => reach(target), insideLeaving: () => false },
      catalog: {
        contentPlaces: (target: string) => new Map([[target, [target]]]),
        markedPaths: (target: string) => [target],
      } as never,
      clears: {
        fully: () => true,
        keysOf: (el: Element) => [el.id],
        livePaths: (_kind: string, target: string) => [target],
        paths: (_kind: string, target: string) => [target],
        refilled: (cleared: string[]) => cleared,
      } as never,
      pictures,
      morphs: { content: () => undefined },
      styleImages: {
        emptyStyleImageShows: () => {},
        followStyleImageShows: (target: string) => log.push(`follow ${target}`),
        forgetStyleImageShows: (target: string) => log.push(`forget style ${target}`),
        holdStyleImages: (target: string) => log.push(`hold ${target}`),
        redrawStyleImageHolders: (target: string) => log.push(`redraw ${target}`),
        restoreStyleImageShows: (target: string) => log.push(`restore style ${target}`),
        showsOwnStylePicture: () => false,
        styleImageReach: (target: string) => reach(target),
        stylePinned: (el: Element) => now.pinned.has(el.id),
      } as never,
      timeline: {
        aboutToLeave: () => false,
        arrives: (el: Element) => now.arriving.has(el.id),
        beginExit: (els: Element[]) => {
          log.push(`begin exit ${ids(els)}`);
          return { els };
        },
        endExit: () => log.push("end exit"),
        contentsOf: (el: Element) => {
          if (!contents.has(el)) contents.set(el, new Set());
          return contents.get(el)!;
        },
        dropExits: (inside: (el: Element) => boolean) => log.push(`drop exits ${ids([...elements.values()].filter(inside))}`),
        exiting: () => false,
        fadesFirst: () => false,
        fadesOut: (el: Element) => now.fading.has(el.id),
        leavesUndrawn: () => false,
        leaves: (el: Element, _kind: string, ends: (keepShown: boolean) => void) => {
          if (!now.leaving.has(el.id)) return false;
          now.hide = ends;
          return true;
        },
        moving: () => now.moving,
        presenceMark: (_el: Element, arrives: boolean, other?: string) => ({ presence: arrives ? "in" : (other ?? "none") }),
        settleMark: () => ({ presence: null }),
        present: async (els: Element[], phase: string) => {
          log.push(`present ${ids(els)} ${phase}`);
        },
        waitsToArrive: (el: Element) => now.waiting.has(el.id),
      } as never,
      standing: { fill: () => {} },
      motions: {
        get collectingPictures() {
          return now.collecting;
        },
        supersedeBeatPictures: (els: Element[]) => log.push(`supersede ${ids(els)}`),
        notePicture: (els: Element[], note: () => any) => {
          log.push(`note ${ids(els)}`);
          now.note = note;
        },
        wordsTime: (time?: number) => (time == null ? undefined : time + 5),
      } as never,
      composer: {
        get composing() {
          return now.composing;
        },
        composingBeat: () => undefined,
        dropLeftPictures: () => [],
        exitReport: () => new Promise<void>((resolve) => (now.report = resolve)),
        flush: () => log.push("flush"),
        knownEmpty: () => now.knownEmpty,
        noteContent: (_kind: string, els: Element[], empty: boolean) => log.push(`content ${ids(els)} ${empty ? "empty" : "full"}`),
        onBeat: (request: any, plays: boolean) => {
          requests.push({ ...request.params, plays });
          return request;
        },
        sendBend: async (request: any, beat?: number) => {
          bent.push([request.params.target, beat]);
        },
      } as never,
    },
    {
      context: () => context as unknown as UIContext,
      timedPicture: (e) => Boolean(e.over),
      showsMovieStill: () => false,
      placedElements: reach,
      picturePlace: (target) => target,
      noteCleared: () => {},
      noteWrote: () => {},
      pictureEmptied: (el, emptied) => (emptied ? emptied.includes(el.id) : now.emptied.has(el.id)),
      withoutEmptiedLive: (target) => reach(target).filter((el) => !now.emptied.has(el.id)),
      holdsRoom: (el) => now.room.has(el.id),
      showsPicture: (target) => pictureShown(store.state.image?.[target]),
      keptHidden: () => false,
      noteHidden: (el, hidden) => log.push(`${hidden ? "hidden" : "seen"} ${el.id}`),
      noteTaken: () => {},
      updateElementUncounted: (el, state) => log.push(`update ${el.id} ${JSON.stringify(state)}`),
      namesWriteElements: () => now.names,
      emitSettled: async (request) => {
        log.push(`send ${(request.params as { target: string }).target}`);
        return undefined;
      },
      settled: (_method, answer) => answer,
    },
  );
  return { images, store, log, requests, bent, now, at, context };
}

const drawn = (requests: any[]) =>
  requests.map(({ target, instructions, elements }) => [target, instructions.map((i: any) => `${i.control} ${i.content?.imageNames ?? ""}`.trim()), elements]);

describe("pictures written to the screen", () => {
  test("a picture is saved, changes the element, flushes and then sends, all before its promise is awaited", () => {
    const t = channelOf({ backdrop: ["a", "b"] });
    t.now.arriving.add("b");
    void t.images.write("backdrop", [show("sky", { at: "left" })], false, 100, "MIA");
    expect(t.log).toEqual([
      "hold backdrop",
      "supersede a,b",
      "seen a",
      'update a {"style":{"display":null},"attributes":{"presence":"drop"}}',
      "seen b",
      'update b {"style":{"display":null},"attributes":{"presence":"in"}}',
      "content a,b full",
      "flush",
      "present b show",
      "send backdrop",
    ]);
    expect(t.requests).toEqual([
      {
        target: "backdrop",
        instructions: [
          expect.objectContaining({
            control: "show",
            content: expect.objectContaining({ imageNames: "sky", src: "/sky.png", srcs: ["/sky.png"] }),
            framing: { x: 0.25, y: 0.5, zoom: 2 },
          }),
        ],
        instant: false,
        time: 105,
        plays: true,
      },
    ]);
    expect(t.store.state.image).toEqual({ backdrop: [{ control: "show", assets: ["sky"], over: 0, at: "left", speaker: "MIA", with: undefined }] });
    expect(t.images.shown("backdrop")).toEqual({ assets: ["sky"], at: "left" });
  });

  test("a simulated picture is saved and stays off the screen", async () => {
    const t = channelOf({ backdrop: ["a"] });
    t.context.system.simulating = true;
    await t.images.write("backdrop", [show("sky")]);
    await t.images.clearMarked(["backdrop"]);
    await t.images.clear("backdrop");
    expect(t.requests).toEqual([]);
    expect(t.log).toEqual(["hold backdrop", "forget style backdrop", "forget style backdrop"]);
  });

  test("a target named like a member of every object keeps its own picture", async () => {
    const t = channelOf({ constructor: ["a"] });
    expect(t.images.shown("constructor")).toBeUndefined();
    await t.images.write("constructor", [show("sky")]);
    expect(Object.keys(t.store.state.image!)).toEqual(["constructor"]);
    expect(t.images.shown("constructor")).toEqual({ assets: ["sky"] });
  });

  test("a timed hide of the picture on the screen reports its end, and the exit ends with the report", async () => {
    const t = channelOf({ backdrop: ["a"] });
    await t.images.write("backdrop", [show("sky")], true);
    t.log.length = 0;
    t.requests.length = 0;
    await t.images.write("backdrop", [hide({ over: 1 })]);
    expect(t.requests).toEqual([expect.objectContaining({ reportsExit: true, plays: true })]);
    expect(t.log).toEqual([
      "hold backdrop",
      "supersede a",
      "seen a",
      'update a {"style":{"display":null},"attributes":{"presence":null}}',
      "content a full",
      "begin exit a",
      "flush",
      "send backdrop",
    ]);
    t.now.report!();
    await answered();
    expect(t.log.at(-1)).toBe("end exit");
    expect(t.images.shown("backdrop")).toBeUndefined();
  });

  test("a show names the elements that a timed hide still fades and that arrive, once and only on the part that shows", async () => {
    const t = channelOf({ backdrop: ["a", "b", "c"] });
    t.now.arriving = new Set(["a", "b"]);
    t.now.fading = new Set(["b", "c"]);
    await t.images.write("backdrop", [show("sky"), show("sea", { over: 1 })]);
    expect(t.requests.map(({ returns }) => returns).filter(Boolean)).toEqual([["b"]]);
    expect(t.requests.find(({ returns }) => returns).instructions[0].content.imageNames).toBe("sky");
    t.requests.length = 0;
    await t.images.write("backdrop", [hide({ over: 1 })]);
    expect(t.requests.map(({ returns }) => returns)).toEqual([undefined]);
  });

  test("a plain hide leaves an element with a transition its picture until the hide ends", async () => {
    const t = channelOf({ backdrop: ["a", "b"] });
    await t.images.write("backdrop", [show("sky")], true);
    t.now.leaving.add("a");
    t.requests.length = 0;
    t.log.length = 0;
    await t.images.write("backdrop", [hide()]);
    expect(t.log.slice(0, 4)).toEqual(["hold backdrop", "supersede a,b", "seen a", "seen b"]);
    expect(drawn(t.requests)).toEqual([["backdrop", ["hide"], ["b"]]]);
    t.log.length = 0;
    t.now.hide!(false);
    expect(t.log).toEqual([expect.stringContaining('update a {"style":{"display":"none"}'), "content a empty", "flush", "send backdrop"]);
  });

  test("while a beat collects its pictures, one that takes time is noted and one that does not replaces it", async () => {
    const t = channelOf({ backdrop: ["a"] });
    t.now.collecting = true;
    await t.images.write("backdrop", [show("sky")]);
    expect(t.log).toContain("note a");
    expect(t.now.note!().params).toMatchObject({ target: "backdrop", instant: true, instructions: [{ control: "show" }] });
    t.log.length = 0;
    await t.images.write("backdrop", [show("sea")], true);
    expect(t.log.filter((entry) => /^(note|supersede)/.test(entry))).toEqual(["supersede ", "supersede a"]);
  });

  test("a travel moves the picture there is, and does nothing where there is none", async () => {
    const t = channelOf({ backdrop: ["a"] });
    await t.images.write("backdrop", [{ control: "animate", to: "left" }]);
    expect(t.log).toEqual([]);
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.write("backdrop", [{ control: "animate", to: "left", over: 2 }]);
    expect(withTravels(t.requests.at(-1)).instructions[0]!.travel).toMatchObject({ framing: { x: 0.25, y: 0.5, zoom: 2 }, timing: { duration: "2s" } });
    expect(t.images.shown("backdrop")).toEqual({ assets: ["sky"], at: "left" });
    expect(t.log).toContain("follow backdrop");
  });
});

describe("pictures given by a style", () => {
  test("a bend is sent on its beat, unless the beat is being composed", async () => {
    const t = channelOf({ card: ["a"] });
    const before: ImageState[] = [{ control: "show", assets: ["sky"] }];
    await t.images.writeStyle("card", t.at("a"), "sea", before, false, true, false, 7);
    expect(t.bent).toEqual([["card", 7]]);
    expect(t.requests).toEqual([expect.objectContaining({ bends: true })]);
    t.now.composing = true;
    await t.images.writeStyle("card", t.at("a"), "sky", before, false, true);
    expect(t.bent).toHaveLength(1);
    expect(t.log.at(-1)).toBe("send card");
  });

  test("a departing element gets its picture and nothing else about it changes", async () => {
    const t = channelOf({ card: ["a"] });
    await t.images.writeStyle("card", t.at("a"), "sea", [], false, false, true);
    expect(t.log).toEqual(["supersede a", "flush", "send card"]);
    expect(drawn(t.requests)).toEqual([["card", ["show sea"], ["a"]]]);
  });

  test("a style that names no picture empties an element that showed one", async () => {
    const t = channelOf({ card: ["a"] });
    await t.images.writeStyle("card", t.at("a"), undefined, [], false, false);
    expect(t.log).toEqual([]);
    await t.images.writeStyle("card", t.at("a"), undefined, [{ control: "show", assets: ["sky"] }], false, false);
    expect(drawn(t.requests)).toEqual([["card", [], undefined]]);
    expect(t.log).toContain("content a empty");
  });
});

describe("pictures cleared from the screen", () => {
  test("a cleared picture is forgotten, its place recorded, and the next one takes the place back", async () => {
    const t = channelOf({ backdrop: ["a"] });
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.clearMarked(["backdrop"]);
    expect(t.store.state.image).toEqual({});
    expect(t.store.state.pictureCleared).toEqual(["backdrop"]);
    await t.images.write("backdrop", [show("sea")], true);
    expect(t.store.state).not.toHaveProperty("pictureCleared");
  });

  test("a clear that finds the elements empty sends nothing", async () => {
    const t = channelOf({ backdrop: ["a"] });
    t.now.knownEmpty = true;
    await t.images.clear("backdrop");
    expect(t.log).toEqual(["forget style backdrop", "supersede a", "drop exits a"]);
  });

  test("an element that keeps its room stays when its picture goes", async () => {
    const t = channelOf({ backdrop: ["a", "b"] });
    t.now.room.add("a");
    await t.images.clear("backdrop");
    expect(t.log.filter((entry) => /^(hidden|update)/.test(entry))).toEqual(["hidden b", expect.stringContaining("update b")]);
  });

  test("pictures cleared for a beat come back when the beat does not show others there", async () => {
    const t = channelOf({ backdrop: ["a"], portrait: ["b"] });
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.write("portrait", [show("sea")], true);
    await t.images.clearTransient(["backdrop", "portrait"]);
    expect(t.store.state.image).toEqual({});
    const beat = { extended: {}, image: { portrait: [show("sky")] } };
    expect(t.images.clearedNames(beat)).toEqual(["sky"]);
    t.requests.length = 0;
    await t.images.restoreCleared(beat);
    expect(drawn(t.requests)).toEqual([["backdrop", ["show sky"], undefined]]);
    expect(Object.keys(t.store.state.image!)).toEqual(["backdrop"]);
    expect(t.images.clearedNames(beat)).toEqual([]);
    expect(t.images.clearedStyleShows).toBeUndefined();
  });

  test("a played beat brings back the picture it replaces, and no picture it leaves alone", async () => {
    const t = channelOf({ backdrop: ["a"], portrait: ["b"] });
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.write("portrait", [show("sea")], true);
    await t.images.clearTransient(["backdrop", "portrait"]);
    const beat = { image: { portrait: [show("sky")] } };
    expect(t.images.clearedNames(beat)).toEqual([]);
    expect(t.images.clearedNames(beat, true)).toEqual(["sea"]);
    t.requests.length = 0;
    await t.images.restoreCleared(beat, true);
    expect(drawn(t.requests)).toEqual([["portrait", ["show sea"], undefined]]);
    expect(Object.keys(t.store.state.image!)).toEqual(["portrait"]);
  });

  test("pictures put back before the beat are still named for its wait, and the beat does not draw them again", async () => {
    const t = channelOf({ backdrop: ["a"], portrait: ["b"] });
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.write("portrait", [show("sea")], true);
    await t.images.clearTransient(["backdrop", "portrait"]);
    const beat = { image: { portrait: [show("fog")] } };
    t.requests.length = 0;
    await t.images.restoreClearedBeforeBeat(beat, ["backdrop"]);
    expect(drawn(t.requests)).toEqual([
      ["backdrop", ["show sky"], undefined],
      ["portrait", ["show sea"], undefined],
    ]);
    expect(t.images.clearedNames(beat, true, ["backdrop"])).toEqual(["sky", "sea"]);
    t.requests.length = 0;
    await t.images.restoreCleared(beat, true, ["backdrop"]);
    expect(t.requests).toEqual([]);
    expect(t.images.clearedNames(beat, true, ["backdrop"])).toEqual([]);
  });

  test("a picture shown by number is cleared with its name, and its pending picture is taken back", async () => {
    const t = channelOf({ box: ["a", "b"], "box#1": ["b"], boxes: ["c"] });
    await t.images.write("box#1", [show("sky", { after: 5 })]);
    await t.images.write("boxes", [show("sea")], true);
    t.requests.length = 0;
    await t.images.clearMarked(["box"]);
    expect(Object.keys(t.store.state.image!)).toEqual(["boxes"]);
    expect(drawn(t.requests)).toEqual([["box#1", [], undefined], ["box", [], undefined]]);
  });

  test("pictures shown by number and cleared for a beat come back in the order they were shown", async () => {
    const t = channelOf({ box: ["a", "b"], "box#0": ["a"], "box#1": ["b"] });
    await t.images.write("box#1", [show("sky")], true);
    await t.images.write("box#0", [show("sea")], true);
    await t.images.clearTransient(["box"]);
    expect(t.store.state.image).toEqual({});
    t.requests.length = 0;
    await t.images.restoreCleared({ extended: {} });
    expect(drawn(t.requests)).toEqual([["box#1", ["show sky"], undefined], ["box#0", ["show sea"], undefined]]);
    expect(Object.keys(t.store.state.image!)).toEqual(["box#1", "box#0"]);
  });

  test("a beat that shows one numbered element keeps the picture of another, as play does", async () => {
    const t = channelOf({ box: ["a", "b"], "box#0": ["a"], "box#1": ["b"] });
    await t.images.write("box#1", [show("sky")], true);
    await t.images.write("box#0", [show("sea")], true);
    await t.images.clearTransient(["box"]);
    const beat = { image: { "box#0": [show("sky")] } };
    expect(t.images.clearedNames(beat)).toEqual(["sky"]);
    expect(t.images.clearedNames({ image: { box: [show("sky")] } })).toEqual([]);
    expect(t.images.clearedNames({ image: { other: [show("sky")] } })).toEqual([]);
    await t.images.restoreCleared(beat);
    expect(Object.keys(t.store.state.image!)).toEqual(["box#1"]);
  });

  test("a forgotten clear brings nothing back", async () => {
    const t = channelOf({ backdrop: ["a"] });
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.clearTransient(["backdrop"]);
    t.images.forgetCleared();
    t.requests.length = 0;
    await t.images.restoreCleared({ extended: {} });
    expect(t.requests).toEqual([]);
    await t.images.write("backdrop", [show("sky")], true);
    await t.images.clearTransient(["backdrop"]);
    t.images.forget(["backdrop"], ["backdrop|x"]);
    expect(t.images.clearedNames({ extended: {} })).toEqual([]);
    expect(t.store.state.pictureCleared).toEqual(["backdrop", "backdrop|x"]);
  });

  test("a restore passes over elements emptied by the story or pinned to a style's picture", async () => {
    const t = channelOf({ backdrop: ["a", "b", "c"] });
    await t.images.write("backdrop", [show("sky")], true);
    t.now.emptied.add("a");
    t.now.pinned.add("b");
    t.now.names = true;
    t.requests.length = 0;
    await t.images.restore("backdrop");
    expect(drawn(t.requests)).toEqual([["backdrop", ["show sky"], ["c"]]]);
  });

  test("written over and emptied are kept apart, and an animation counts as neither", async () => {
    const t = channelOf({ backdrop: ["a"], portrait: ["b"], prop: ["c"] });
    await t.images.write("backdrop", [show("sky")]);
    await t.images.clear("portrait");
    await t.images.write("prop", [{ control: "animate", with: [{ name: "shake" }] as never }]);
    expect(["a", "b", "c"].map((id) => t.images.overwritten.has(t.at(id)))).toEqual([true, false, false]);
    const emptied = t.images.emptied.notRedrawn(t.at("a").parent!, new Set(["a", "b", "c"]), {}, (el) => el.id, () => [], () => false);
    expect([...emptied].map(({ id }) => id)).toEqual(["b"]);
  });
});
