import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Element as Drawn } from "../../../../spark-engine/src/game/modules/ui/classes/helpers/Element";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { StyleBendsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleBendsMessage";
import type { StyleBendReport, StyleImageParams, StyleStanding } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";
import { StyleImagesMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleImagesMessage";
import { UpdateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteImageMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { BeatComposer } from "../../../../spark-engine/src/game/modules/ui/compose/BeatComposer";
import { BeatMotions } from "../../../../spark-engine/src/game/modules/ui/compose/BeatMotions";
import type { BeatWait } from "../../../../spark-engine/src/game/modules/ui/compose/Composition";
import { NO_SWAPS } from "../../../../spark-engine/test/ui/harness/noSwaps";
import { PresenceTimeline } from "../../../../spark-engine/src/game/modules/ui/compose/PresenceTimeline";
import { ShowingClaims } from "../../../../spark-engine/src/game/modules/ui/compose/ShowingClaims";
import type { UIContext } from "../../../../spark-engine/src/game/modules/ui/media/PictureResolver";
import { StyleImageController } from "../../../../spark-engine/src/game/modules/ui/media/StyleImageController";
import type { StylePictureChannel } from "../../../../spark-engine/src/game/modules/ui/media/StyleImagePort";
import { UIStateStore } from "../../../../spark-engine/src/game/modules/ui/state/UIStateStore";
import { ElementTree } from "../../../../spark-engine/src/game/modules/ui/tree/ElementTree";
import { PRESENCE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { StyleBends as PageStyleBends } from "../../../src/app/managers/StyleBends";

type Block = "initial" | "show" | "hide";

type Request = { id?: number | string; method: string; params: any };

type Step = { name: string; run: () => void };

export const ORDER_EVENTS = [
  "a line's picture carried and played",
  "a picture the page could not play",
  "a style with no picture",
  "two elements sharing one arrival",
  "a return during a departure",
  "a departure ended at once",
  "a return with no motion",
  "an arrival dropped before it was sent",
  "a group that arrives with no motion",
  "an element another motion took before its arrival was sent",
  "a script's picture",
  "a script's picture held until after the motion",
  "a script's hide",
  "a hover",
  "a hover that ends a script's picture",
  "a line skipped",
  "motion turned off",
  "two lines crossing",
  "a question",
  "a script's picture that has to stay",
  "a style's picture that has to stand",
] as const;

export type OrderEvent = (typeof ORDER_EVENTS)[number];

const GROUP_BLOCKS: Record<string, unknown>[] = [{ "@initial": { opacity: 0 }, "@hide": { opacity: 0 } }, { "@hide": { opacity: 0 } }];

const PICTURES: Record<Block, string> = { initial: "fold", show: "faint", hide: "away" };

const BLOCKS: Block[][] = [["initial"], ["show"], ["initial", "show"], ["hide"], ["initial", "hide"], ["show", "hide"], ["initial", "show", "hide"]];

const FIXED = ["a", "b", "c"];

const random = (seed: number) => {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

const pictureOf = (events: readonly { assets?: string[] }[] | null | undefined): string => events?.at(-1)?.assets?.join(" ") ?? "";

const quiet = async () => {
  for (let i = 0; i < 24; i += 1) {
    await null;
  }
};

export async function playOrder(seed: number, count: (event: OrderEvent) => void, log: string[] = []): Promise<{ problem: string | undefined; log: string[] }> {
  const next = random(seed);
  const pick = (n: number) => Math.floor(next() * n);
  const blocks = BLOCKS[pick(BLOCKS.length)]!;
  const base = next() < 0.3 ? "" : "calm";
  if (!base) {
    count("a style with no picture");
  }
  const boxStyle: Record<string, unknown> = { ...(base ? { image: base } : {}), "@hovered": { image: "hover" } };
  FIXED.forEach((name) => (boxStyle[`@variant(${name})`] = { image: name }));
  blocks.forEach((block) => (boxStyle[`@${block}`] = { image: PICTURES[block] }));
  const context = {
    style: { box: boxStyle, main: GROUP_BLOCKS[next() < 0.6 ? 0 : 1] },
    system: { composeBeats: true, now: () => 1000, simulating: false },
  } as unknown as UIContext;
  const program = {
    sparkle: { layouts: { main: { name: "main", children: [] } } },
    styleImages: { box: { always: true, presence: blocks, variant: [...FIXED, "none"] } },
  } as unknown as SparkProgram;

  const toPage: Step[] = [];
  const toEngine: Step[] = [];
  const running: (Step & { answers?: true })[] = [];
  const waiting = new Map<number | string, (result: unknown) => void>();

  const store = new UIStateStore();
  const tree: ElementTree = new ElementTree(
    { nodePath: (node) => (node as { path?: string }).path, isSlotPath: () => false, isMarked: () => false },
    { marks: () => false },
    (element): boolean => timeline.insideLeaving(element),
  );
  const wire = {
    send: (message: unknown) => {
      const sent = structuredClone(message) as Request;
      toPage.push({ name: sent.method, run: () => receive(sent) });
    },
    expect: <R>(request: { id: number | string }) => new Promise<R>((resolve) => waiting.set(request.id, resolve as (result: unknown) => void)),
    cancel: () => {},
  };
  const scriptWaits = (element: Drawn) =>
    Boolean(motions.beat?.held.some((message) => (message as unknown as Request).params?.elements?.includes(element.id)));
  const holds = (box: Drawn) => Boolean(styles.recordOf(box)?.held);
  const composer: BeatComposer = new BeatComposer(
    store,
    { lineWatched: () => new Set(), showingWatched: () => new Set() },
    { registerStyleBends: (beat, c) => styles.registerStyleBends(beat, c), styleImageElements: () => styles.styleImageElements(), unreportedStyleElements: () => styles.unreportedStyleElements() },
    { afterBeat: () => [], now: () => [] },
    {
      wire,
      context: () => context as never,
      replaying: () => false,
      beatPlaying: () => false,
      endsTransitions: () => timeline.endsTransitions(),
      breakpoints: () => ({}),
      beat: () => motions.beat,
      inside: (element, holders) => tree.inside(element, holders),
      showingClaims: () => new Map(),
      settlingElements: (beat) => timeline.settlingElements(beat),
      startMotions: (beat) => motions.startMotions(beat),
      settleBeat: (beat) => motions.settleBeat(beat),
      beatSent: (beat, waits) => motions.beatSent(beat, waits),
      retimePictures: () => {},
      linesSent: () => {},
      stand: () => {},
      locate: () => ({}) as never,
      mayResize: () => false,
      settledStoryLag: () => 0,
      removedIds: () => new Set(),
      resizesOnArrival: () => false,
      swaps: () => NO_SWAPS,
    },
  );
  const emitSettled = async <R>(request: unknown): Promise<R | undefined> => {
    const taken = composer.take(request as never);
    if (taken) {
      return taken.by === "composition" ? (taken.result as R) : undefined;
    }
    const answer = wire.expect<R>(request as { id: number });
    wire.send(request);
    return answer;
  };
  const motions: BeatMotions = new BeatMotions(composer, tree, {
    wire,
    context: () => context as never,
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

  const showing = new ShowingClaims({} as never, {} as never);
  const visible = (element: Drawn) => timeline.contentsOf(element).size > 0;
  const update = (element: Drawn, params: { attributes?: Record<string, string | null>; style?: Record<string, string | null> }) => {
    if (params.style && "display" in params.style) {
      showing.noteHidden(element, params.style["display"] === "none");
    }
    composer.enqueue(UpdateElementMessage.type.request({ element: element.id, ...params, breakpoints: {} } as never));
  };
  const written = (element: Drawn, picture: string, instant: boolean, timed = false) =>
    composer.onBeat(
      WriteImageMessage.type.request({
        target: "box",
        elements: [element.id],
        instant,
        instructions: picture ? [{ control: "show", content: { background: picture, imageNames: picture, srcs: [] } }] : [],
      }),
      timed,
    );
  const reveal = (element: Drawn, revealLayer: boolean, kind: "image" | "text" = "image"): Drawn[] => {
    const arrives = (revealLayer || !timeline.waitsToArrive(element)) && timeline.arrives(element, kind, timeline.moving());
    update(element, { style: { display: null }, attributes: timeline.presenceMark(element, arrives, revealLayer ? "drop" : undefined) });
    return arrives ? [element] : [];
  };
  const draw = (element: Drawn, picture: string, instant: boolean, timed = false, revealLayer = false): Promise<unknown> => {
    motions.supersedeBeatPictures([element]);
    if (!picture) {
      hide(element);
      return Promise.resolve();
    }
    const arriving = reveal(element, revealLayer);
    composer.flush();
    if (arriving.length > 0) {
      void timeline.present(arriving, "show");
    }
    return emitSettled(written(element, picture, instant, timed));
  };
  const image: StylePictureChannel = {
    styleInstructions: (_element, picture, before) => [{ control: "show", content: { background: picture, imageNames: picture, srcs: [pictureOf(before)] } }],
    recorded: (_previous, sequence) => sequence.map(({ control, assets, speaker }) => ({ control, assets, speaker })),
    shownIn: (events) => (pictureOf(events) ? { assets: [pictureOf(events)] } : undefined),
    restoreOn: async (_target, element, shows) => void (await draw(element, pictureOf(shows), true)),
    writeStyle: async (_target, element, picture, before, instant, _bends, departing) => {
      if (departing) {
        await emitSettled(written(element, picture ?? "", instant));
      } else if (picture || pictureOf(before)) {
        await draw(element, picture ?? "", instant);
      }
    },
  };
  const styles: StyleImageController<BeatWait> = new StyleImageController<BeatWait>(
    store,
    tree,
    { contentSlots: () => new Set<string>(), drawnTree: () => [], placeKeys: () => new Map(), waits: () => false, refilledElement: (cleared) => [...cleared] },
    {
      program: () => program,
      context: () => context,
      replaying: () => false,
      image: () => image,
      beat: () => motions.beat,
      moving: () => timeline.moving(),
      attached: (element) => tree.attached(element),
      leaving: (element) => timeline.insideLeavingRoot(element),
      keepsLook: (element) => timeline.keepsLook(element),
      waitsWith: () => undefined,
      moves: (element, presence) => timeline.moves(element, presence),
      ownsPresence: (bend, element) => timeline.ownsPresence(bend, element),
      pictureEmptied: () => false,
      showingClaims: () => new Map(),
      own: (beat, motion) => motions.own(beat, motion),
      noteBending: (elements) => composer.noteBending(elements),
      markHolder: () => {},
      notePictured: (element) => {
        motions.supersedeBeatPictures([element]);
        timeline.contentsOf(element).add("image");
        if (!showing.keptHidden(element)) {
          showing.noteHidden(element, false);
        }
      },
      empty: (element) => timeline.contentsOf(element).size === 0,
      keptHidden: (element) => showing.keptHidden(element),
      composing: () => composer.composing,
      afterSent: (work) => composer.afterSent(work),
      bend: (params) => {
        composer.flush();
        return emitSettled(StyleBendsMessage.type.request(params));
      },
      sample: (elements) => {
        count("a question");
        composer.flush();
        return emitSettled(StyleImagesMessage.type.request({ elements }));
      },
      scriptWaits,
    },
  );
  const timeline: PresenceTimeline = new PresenceTimeline(composer, motions, styles.bends, tree, NO_SWAPS, {
    program: () => program,
    context: () => context as never,
    replaying: () => false,
    reactive: () => true,
    beatPlaying: () => false,
    epoch: () => 1,
    mountedScopes: () => [{ layout: "main" }],
    namesIn: () => new Set(),
    keepsRoom: () => false,
    keptHidden: () => false,
    updateElement: update as never,
    destroyElement: () => {},
    endRegionsWithin: () => {},
    releaseRetiredLayout: () => {},
    rewrite: () => {},
    rewriteRemounted: () => {},
    emitSettled,
    settled: (_method: string, promise: Promise<unknown>) => promise.catch(() => undefined),
  } as never);

  const root = tree.create(null, "root", "div", "");
  tree.root = root;
  const main = tree.create(root, "main", "div", "main");
  timeline.noteRoot(main, { layout: "main" });
  const group = tree.create(main, "group", "div", "group");
  tree.notePath(group, { path: "/group" } as never, "main");
  const boxes = ["one", "two"].map((name) => {
    const box = tree.create(group, name, "div", "box");
    tree.create(box, `${name}-image`, "div", "image");
    tree.notePath(box, { path: "/group/box" } as never, "main");
    return box;
  });
  timeline.setMotion(true);
  const stirred = new Set<Drawn>();
  const owned = styles.bends.owned.bind(styles.bends);
  styles.bends.owned = (bend) => {
    const { size } = bend.elements;
    const kept = owned(bend);
    if (!bend.leaving && bend.elements.size < size) {
      count("an element another motion took before its arrival was sent");
    }
    return kept;
  };
  const appear = styles.bends.presence.bind(styles.bends);
  styles.bends.presence = (elements, presence, returns) => {
    const bend = appear(elements, presence, returns);
    if (bend && !bend.leaving) {
      bend.elements.forEach((element) => stirred.add(element));
    }
    return bend;
  };

  const overlay = document.createElement("div");
  overlay.innerHTML = `<div id="group"><div id="one"><div class="image"></div></div><div id="two"><div class="image"></div></div></div>`;
  document.body.replaceChildren(overlay);
  const at = (id: string) => overlay.querySelector<HTMLElement>(`#${id}`)!;
  ["group", "one", "two"].forEach((id) => Object.assign(at(id), { __sdId: id }));
  const page = { variant: "none", hovered: new Set<string>(), asked: new Map<string, number>(), sampled: new Map<string, string>(), turns: new Map<string, () => void>(), appeared: new Set<string>(), strays: new Set<string>(), overtaken: new Set<string>(), applying: false };
  const named = (holder: HTMLElement): string => {
    const mark = holder.closest(`[${PRESENCE_ATTRIBUTE}]`)?.getAttribute(PRESENCE_ATTRIBUTE) as Block | null | undefined;
    if (mark && blocks.includes(mark)) {
      return PICTURES[mark];
    }
    return page.hovered.has(holder.id) ? "hover" : FIXED.includes(page.variant) ? page.variant : base;
  };
  const sample = (holder: HTMLElement): string => {
    if (page.sampled.get(holder.id) !== named(holder)) {
      page.appeared.delete(holder.id);
    }
    page.sampled.set(holder.id, named(holder));
    return named(holder);
  };
  const stand = (id: string, picture: string) => {
    at(id).querySelector(".image")!.innerHTML = picture ? `<span image="${picture}"></span>` : "";
  };
  const later = (name: string): Promise<void> => new Promise((resolve) => running.push({ name, run: resolve }));
  const tell = (params: StyleImageParams | StyleBendReport) =>
    toEngine.push({
      name: `report ${JSON.stringify(params)}`,
      run: () => {
        const box = boxes.find(({ id }) => id === params.element)!;
        const waits = !("bend" in params) && holds(box) && scriptWaits(box);
        styles.receiveStyleImage(params);
        if (waits && !holds(box)) {
          page.overtaken.add(box.id);
        }
      },
    });
  const player = new PageStyleBends({
    overlay: () => overlay,
    element: at,
    holder: at,
    picture: named,
    sample,
    applying: () => page.applying,
    drawn: () => {
      const drawn = next() < 0.75;
      count(drawn ? "a line's picture carried and played" : "a picture the page could not play");
      return drawn;
    },
    discard: () => {},
    write: (_target, instructions, [id]) => {
      stand(id!, instructions.at(-1)?.content?.imageNames ?? "");
      return later(`drawn on ${id}`);
    },
    show: (holder) => {
      holder.style.display = "";
    },
    refit: () => {},
    report: tell,
  });
  const present = async (effects: { element: string; presence: "show" | "hide"; returns?: boolean }[]): Promise<string[]> => {
    const ends = effects.map(async ({ element: id, presence, returns }) => {
      const element = at(id);
      const mark = element.getAttribute(PRESENCE_ATTRIBUTE);
      if (presence === "show" && mark !== "initial" && !(returns && mark === "hide")) {
        return;
      }
      page.turns.get(id)?.();
      if (presence === "show") {
        player.before(element);
      }
      element.setAttribute(PRESENCE_ATTRIBUTE, presence);
      if (presence === "show") {
        for (const holder of boxes.map((box) => at(box.id)).filter((each) => element.contains(each) && !player.choosing(each))) {
          tell({ element: holder.id, image: sample(holder), presence: "show" });
          page.appeared.add(holder.id);
          if (holder.getAttribute(PRESENCE_ATTRIBUTE) === "hide") {
            page.strays.add(holder.id);
          }
        }
        player.after(element);
      }
      let end!: () => void;
      const ended = new Promise<void>((resolve) => (end = resolve));
      page.turns.set(id, end);
      running.push({ name: `${presence} of ${id} ends`, run: end });
      await ended;
      if (page.turns.get(id) === end) {
        page.turns.delete(id);
        if (presence === "show" && element.getAttribute(PRESENCE_ATTRIBUTE) === "show") {
          element.removeAttribute(PRESENCE_ATTRIBUTE);
        }
      }
    });
    await Promise.all(ends);
    return effects.map(({ element }) => element);
  };
  const answer = (request: Request, result: unknown) =>
    toEngine.push({ name: `answer to ${request.method} ${JSON.stringify(result)}`, run: () => waiting.get(request.id!)?.(result) });
  const reply = (request: Request, result: Promise<unknown>) => void result.then((value) => answer(request, value));
  const apply = (message: Request): void => {
    const { method, params } = message;
    if (method === "ui/batch") {
      early ||= (params.messages as Request[]).some((each) => StyleImagesMessage.type.isRequest(each as never));
      (params.messages as Request[]).forEach(apply);
    } else if (UpdateElementMessage.type.isRequest(message as never)) {
      if (params.element === "root") {
        page.variant = params.attributes.variant;
        return;
      }
      const element = at(params.element);
      if (params.style && "display" in params.style) {
        element.style.display = params.style.display ?? "";
      }
      const mark = params.attributes?.[PRESENCE_ATTRIBUTE];
      if (mark !== undefined) {
        page.turns.get(element.id)?.();
        page.turns.delete(element.id);
        if (mark === null) {
          element.removeAttribute(PRESENCE_ATTRIBUTE);
        } else {
          element.setAttribute(PRESENCE_ATTRIBUTE, mark);
        }
      }
    } else if (WriteImageMessage.type.isRequest(message as never)) {
      for (const id of params.elements) {
        stand(id, params.instructions.at(-1)?.content?.imageNames ?? "");
      }
      reply(message, params.instant ? Promise.resolve([]) : later(`written on ${params.elements}`));
    } else if (StyleBendsMessage.type.isRequest(message as never)) {
      reply(message, player.bend(params));
    } else if (PresenceElementsMessage.type.isRequest(message as never)) {
      reply(message, player.present(params, () => present(params.effects)));
    } else if (StyleImagesMessage.type.isRequest(message as never)) {
      const ids = params.elements as string[];
      ids.forEach((id) => page.asked.set(id, (page.asked.get(id) ?? 0) + 1));
      running.push({
        name: `answer about ${ids}`,
        answers: true,
        run: () => {
          ids.forEach((id) => page.asked.set(id, page.asked.get(id)! - 1));
          answer(message, Object.fromEntries(ids.map((id): [string, StyleStanding] => [id, { image: sample(at(id)), stands: player.standing(id) ?? "" }])));
        },
      });
    }
  };
  const receive = (message: Request) => {
    page.applying = true;
    apply(message);
    page.applying = false;
    player.run();
  };
  const frame = (): boolean => {
    const changed = boxes.map((box) => at(box.id)).filter((holder) => !page.asked.get(holder.id) && page.sampled.get(holder.id) !== named(holder));
    for (const holder of changed) {
      if (holder.closest(`[${PRESENCE_ATTRIBUTE}]`)?.getAttribute(PRESENCE_ATTRIBUTE) === "hide") {
        page.strays.add(holder.id);
      }
      tell({ element: holder.id, image: sample(holder) });
      if (page.strays.has(holder.id) && named(holder) !== PICTURES.hide) {
        toEngine.push({ name: `${holder.id} put right`, run: () => void page.strays.delete(holder.id) });
      }
    }
    return changed.length > 0;
  };

  let line = 0;
  let scripts = 0;
  let early = false;
  const kept = new Map<Drawn, string>();
  const hovers = new Set<Drawn>();
  const hide = (element: Drawn, kind: "image" | "text" = "image") => {
    const clear = () => {
      if (kind === "image" && element !== group) {
        void emitSettled(written(element, "", true));
      }
    };
    const settle = (keepShown: boolean) => {
      if (!keepShown) {
        update(element, { style: { display: "none" }, attributes: { [PRESENCE_ATTRIBUTE]: null } });
      }
      composer.flush();
      clear();
    };
    if (kind === "image") {
      motions.supersedeBeatPictures([element]);
    }
    if (!timeline.leaves(element, kind, settle)) {
      timeline.contentsOf(element).delete(kind);
      if (!visible(element)) {
        update(element, { style: { display: "none" }, attributes: timeline.settleMark(element) });
      }
      composer.flush();
      clear();
    }
  };
  const hideByScript = (element: Drawn) => {
    count("a script's hide");
    styles.holdStyleImageElements([element], [{ control: "hide" }]);
    kept.set(element, "");
    if (hovers.has(element)) {
      stirred.add(element);
    }
    hide(element);
  };
  const scripted = next() < 0.5;
  const script = (element: Drawn, timed: boolean) => {
    if (!scripted) {
      return;
    }
    scripts += 1;
    count(timed ? "a script's picture held until after the motion" : "a script's picture");
    const picture = `W${scripts}`;
    styles.holdStyleImageElements([element], [{ control: "show", assets: [picture], speaker: "" }]);
    kept.set(element, picture);
    if (hovers.has(element)) {
      stirred.add(element);
    }
    void draw(element, picture, false, timed, true);
    motions.notePicture([element], () => written(element, picture, true) as never);
  };
  const showAtOnce = (element: Drawn) => {
    count("a return with no motion");
    update(element, { style: { display: null }, attributes: timeline.presenceMark(element, timeline.arrives(element, "image", false), "drop") });
  };
  const showAndDrop = (element: Drawn) => {
    count("an arrival dropped before it was sent");
    show(element);
    timeline.contentsOf(element).delete("image");
    update(element, { style: { display: "none" }, attributes: timeline.settleMark(element) });
  };
  const show = (element: Drawn) => {
    if (timeline.keepsLook(element) && next() < 0.3) {
      showAtOnce(element);
      return;
    }
    if (timeline.keepsLook(element)) {
      count("a return during a departure");
    }
    const arriving = reveal(element, true);
    if (arriving.length > 0) {
      composer.flush();
      void timeline.present(arriving, "show");
    } else {
      count("a group that arrives with no motion");
    }
  };
  const hideAtOnce = (element: Drawn) => {
    count("a departure ended at once");
    update(element, { style: { display: "none" }, attributes: timeline.settleMark(element) });
  };
  const callOff = () => {
    count("a departure ended at once");
    timeline.finishLeaves(next() < 0.5 ? "image" : "text", () => true);
  };
  const speakTogether = () => {
    if (boxes.every((box) => timeline.contentsOf(box).has("text"))) {
      boxes.forEach((box) => hide(box, "text"));
      return;
    }
    const arriving = boxes.flatMap((box) => reveal(box, true, "text"));
    if (arriving.length === 2) {
      count("two elements sharing one arrival");
    }
    composer.flush();
    if (arriving.length > 0) {
      void timeline.present(arriving, "show");
    }
  };
  const toggle = () => (visible(group) ? hide(group) : !timeline.keepsLook(group) && next() < 0.4 ? showAndDrop(group) : show(group));
  const skip = () => {
    count("a line skipped");
    timeline.setMotion(false);
    motions.settleBeatPictures();
  };
  const speak = (work: () => void, variant = store.state.line?.variant ?? "none") => {
    line += 1;
    if (motions.beat || boxes.some((box) => holds(box) && timeline.keepsLook(box))) {
      skip();
    }
    timeline.setMotion(true);
    void motions.beginBeat(1000);
    composer.begin("beat");
    if (variant !== (store.state.line?.variant ?? "none")) {
      if (toEngine.some(({ name }) => name.includes("bend")) || toPage.length > 0) {
        count("two lines crossing");
      }
      store.state.line = { variant };
      update(root, { attributes: { variant } });
    }
    const changed = variant !== spoken;
    spoken = variant;
    work();
    if (changed) {
      kept.clear();
      boxes.filter((box) => timeline.keepsLook(box)).forEach((box) => stirred.add(box));
    }
    void composer.end();
    motions.closeBeat();
  };
  let spoken = "none";
  let rushed = false;
  const actions: (() => string)[] = [
    () => {
      if (line > 6 || rushed) return "";
      const now = store.state.line?.variant ?? "none";
      const variant = next() < 0.5 ? now : [...FIXED, "none"][pick(4)]!;
      const works = Array.from({ length: 1 + pick(2) }, () => ({ work: pick(6), box: boxes[pick(2)]! }));
      const timed = variant === now && next() < 0.6;
      speak(() => {
        for (const { work, box } of works) {
          if (work < 2 && (variant === now || visible(group))) script(box, timed);
          else if (work === 2 && scripted && !timed && variant === now && visible(box) && visible(group)) hideByScript(box);
          else if (work === 3 && visible(group) && (variant === now || !boxes.some(holds))) speakTogether();
          else if (work === 4 && (variant === now || !boxes.some(holds))) toggle();
        }
      }, variant);
      return `line ${variant} ${works.map(({ work, box }) => `${work} ${box.id}`)}`;
    },
    () => {
      if (visible(group)) return "";
      show(group);
      return "show";
    },
    () => {
      if (!visible(group) || (rushed && boxes.some(holds)) || next() < 0.5) return "";
      if (composer.composing) boxes.forEach((box) => stirred.add(box));
      hide(group);
      return "hide";
    },
    () => {
      if (![group, ...boxes].some((element) => timeline.keepsLook(element))) return "";
      callOff();
      return "call off";
    },
    () => {
      if (!motions.beat || rushed) return "";
      skip();
      return "skip";
    },
    () => {
      if (next() > 0.2 || rushed) return "";
      count("motion turned off");
      timeline.setMotion(false);
      motions.settleBeatPictures();
      timeline.setMotion(true);
      return "motion off";
    },
    () => {
      const box = boxes[pick(2)]!;
      const { id } = box;
      count("a hover");
      if (hovers.has(box) || scriptWaits(box) || composer.composing || toPage.length > 0) {
        stirred.add(box);
      } else if (kept.delete(box)) {
        count("a hover that ends a script's picture");
      }
      hovers.add(box);
      if (!page.hovered.delete(id)) page.hovered.add(id);
      return `hover ${id}`;
    },
  ];
  const deliver = (queue: Step[]) => {
    const step = queue.shift();
    if (step) {
      log.push(`  ${queue === toPage ? "page takes" : "engine takes"} ${step.name}`);
      step.run();
    }
  };
  const finishOne = () => {
    if (running.length === 0) return;
    const chosen = pick(running.length);
    const index = running[chosen]!.answers ? running.findIndex(({ answers }) => answers) : chosen;
    const [step] = running.splice(index, 1);
    log.push(`  page: ${step!.name}`);
    step!.run();
  };
  const passed = (): string | undefined => {
    const saved = store.saved().styleImage ?? {};
    const wrong = boxes.find((box) => !page.strays.has(box.id) && !saved[box.id]?.passing && Object.values(PICTURES).includes(saved[box.id]?.wrote ?? ""));
    return wrong ? `a save names ${saved[wrong.id]!.wrote} on ${wrong.id}` : undefined;
  };
  const atRest = (): string | undefined => {
    const left = [...(styles.bends as unknown as { _open: Map<number, unknown> })._open.keys()];
    if (left.length > 0) {
      return `bends ${left} stay open`;
    }
    const doubted = [...(styles.bends as unknown as { _doubted: Set<Drawn> })._doubted].map(({ id }) => id);
    if (doubted.length > 0) {
      return `${doubted} stay in doubt`;
    }
    if (early) {
      return "a question goes out before the motion of its line";
    }
    for (const box of boxes.filter(({ id }) => !page.overtaken.has(id))) {
      const record = styles.recordOf(box);
      if (!stirred.has(box)) {
        count(kept.has(box) ? "a script's picture that has to stay" : "a style's picture that has to stand");
        const held = record?.held ? pictureOf(record.shows) : undefined;
        if (held !== kept.get(box)) {
          return `${box.id} holds ${held} instead of ${kept.get(box)}`;
        }
      }
      if (visible(box) !== (at(box.id).style.display !== "none")) {
        return `${box.id} is ${visible(box) ? "hidden" : "shown"} on the page only`;
      }
      const saved = store.saved().styleImage?.[box.id];
      const seen = { wants: named(at(box.id)), stands: player.standing(box.id) ?? "", wrote: record?.wrote, shows: pictureOf(record?.shows), saved: saved?.wrote, savedShows: pictureOf(saved?.shows) };
      const picture = record?.held ? seen.shows : seen.wants;
      if (seen.stands !== picture || seen.shows !== picture || seen.savedShows !== picture || seen.wrote !== seen.wants || seen.saved !== seen.wants) {
        return `${box.id}${record?.held ? " (held)" : ""} ${JSON.stringify(seen)}`;
      }
    }
    return undefined;
  };
  const settle = async (): Promise<string | undefined> => {
    for (let i = 0; i < 900; i += 1) {
      if (toPage.length + toEngine.length + running.length === 0) {
        if (!frame()) {
          const problem = atRest();
          boxes.filter((box) => !holds(box)).forEach((box) => {
            kept.delete(box);
            hovers.delete(box);
            stirred.delete(box);
          });
          return problem;
        }
        log.push("  frame");
      } else {
        const turn = pick(3);
        if (turn === 0) deliver(toPage);
        else if (turn === 1) deliver(toEngine);
        else finishOne();
      }
      await quiet();
      const problem = passed();
      if (problem) return problem;
    }
    return "never settles";
  };

  const deliverAll = async (queue: Step[]) => {
    await quiet();
    while (queue.length > 0) {
      deliver(queue);
      await quiet();
    }
  };
  const cutShort = async (): Promise<string | undefined> => {
    speak(() => {}, [...FIXED, "none"].filter((variant) => variant !== (store.state.line?.variant ?? "none"))[pick(3)]!);
    await deliverAll(toPage);
    hide(group);
    await deliverAll(toEngine);
    if (timeline.keepsLook(group)) {
      [callOff, () => showAtOnce(group), () => hideAtOnce(group)][pick(3)]!();
    }
    await quiet();
    return passed();
  };

  frame();
  toEngine.splice(0).forEach(({ run }) => run());
  for (const box of boxes) {
    if (base) {
      timeline.contentsOf(box).add("image");
    } else {
      at(box.id).style.display = "none";
    }
  }
  timeline.contentsOf(group).add("image");
  styles.noteStyleConditions();
  await quiet();
  let problem = await settle();
  for (let i = 0; i < 45 && !problem; i += 1) {
    if (!rushed && next() < 0.04) {
      log.push("rest");
      problem = await settle();
      continue;
    }
    if (!rushed && next() < 0.04 && line <= 6 && visible(group) && !boxes.some(holds)) {
      log.push("a line, then a departure cut short");
      problem = await cutShort();
      continue;
    }
    const turn = pick(10);
    if (turn < 2) deliver(toPage);
    else if (turn < 4) deliver(toEngine);
    else if (turn < 6) finishOne();
    else if (turn < 7) {
      if (frame()) log.push("  frame");
    } else {
      const done = actions[pick(actions.length)]!();
      if (done) log.push(done);
      rushed = next() < 0.2;
      if (rushed) continue;
    }
    await quiet();
    rushed = false;
    problem = passed();
  }
  await quiet();
  problem ??= await settle();
  if (!problem && !visible(group)) {
    speak(() => show(group));
    log.push("shown at last");
    await quiet();
    problem = await settle();
  }
  if (problem) {
    return { problem, log };
  }
  styles.carryReportedStyleImages();
  for (const box of boxes) {
    const { held } = styles.recordOf(box) ?? {};
    const carried = (styles as unknown as { _carriedStylePictures: Map<string, string> })._carriedStylePictures.get(box.id);
    if (!held && !page.appeared.has(box.id) && carried !== named(at(box.id))) {
      return { problem: `the preview carries ${carried} on ${box.id} for ${named(at(box.id))}`, log };
    }
  }
  return { problem: undefined, log };
}
