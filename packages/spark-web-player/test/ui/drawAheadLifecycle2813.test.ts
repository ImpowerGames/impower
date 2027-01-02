import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { talk, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { createStubApp, installJSDOM } from "./domTestHarness";

let beatNumber = 0;

vi.setConfig({ testTimeout: 60_000 });

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function until(check: () => boolean, what: string) {
  for (let n = 0; n < 1000; n++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const picture = (name: string) => ({
  background: `url("/${name}.svg")`,
  imageNames: name,
  srcs: [`/${name}.svg`],
  pictures: [{ layer: 0, span: 1, name, vector: true as const, files: [{ src: `/${name}.svg`, name: `${name}.svg` }] }],
});

async function setup(options: { hold?: boolean; art?: string; host?: boolean; shadow?: boolean; perFile?: boolean } = {}) {
  const { overlay, win, restore } = installJSDOM();
  overlay.innerHTML = `<div class="backdrop">${options.shadow ? '<div class="mask"></div>' : ""}<div class="image"></div></div>`;
  (overlay.firstElementChild as HTMLElement & { __sdId?: string }).__sdId = "backdrop";
  const app = createStubApp(overlay, () => {});
  (app as unknown as { answer: () => void }).answer = () => {};
  const ui = new UIManager(app);
  await ui.onInit();
  const style = win.document.createElement("style");
  style.textContent = options.perFile
    ? ".instance { width: 100px; height: 100px; background-size: 100% 100%, 100% 100%; background-position: 0% 0%, 0% 0%; background-repeat: no-repeat, no-repeat; }"
    : ".instance { width: 100px; height: 100px; background-size: 100% 100%; background-position: 0% 0%; background-repeat: no-repeat; }";
  win.document.head.appendChild(style);
  const playback = MorphPlayback.for(overlay);
  const source = { text: options.art ?? '<svg viewBox="0 0 100 100"/>', viewBox: true };
  const sources = new Map<string, typeof source>();
  const sourceOf = (src: string) => {
    if (!options.perFile) return source;
    let own = sources.get(src);
    if (!own) sources.set(src, (own = { text: `<svg viewBox="0 0 100 100"><path id="${src}"/></svg>`, viewBox: true }));
    return own;
  };
  const requests: { text: string; width: number; resolve: (value: unknown) => void; release: ReturnType<typeof vi.fn>; resolved: boolean }[] = [];
  const outlines: { width: number; height: number; release: ReturnType<typeof vi.fn> }[] = [];
  let hold = !!options.hold;
  playback.configure({
    requestFrame: (callback) => win.setTimeout(() => callback(0), 16) as unknown as number,
    cancelFrame: (handle) => win.clearTimeout(handle),
    loadPicture: async (src) => ({ image: {} as never, width: 100, height: 100, vector: sourceOf(src) }),
    pictureCanvas: () => ({ globalAlpha: 1, imageSmoothingEnabled: true, setTransform() {}, clearRect() {}, drawImage() {} }),
    rasterizeSvgLayer: (raster, _natural, width) =>
      new Promise((resolve) => {
        const request = {
          text: raster.text,
          width,
          release: vi.fn(),
          resolved: false,
          resolve: (value: unknown) => {
            request.resolved = true;
            resolve(value as never);
          },
        };
        requests.push(request);
        if (!hold) request.resolve({ image: {} as never, release: request.release });
      }),
    encodeOutline: async (canvas) => {
      const release = vi.fn();
      outlines.push({ width: canvas.width, height: canvas.height, release });
      return { url: `blob:outline-${outlines.length}`, release };
    },
    ...(options.host
      ? {
          host: createMorphHost({
            service: new MorphBakeService(),
            channel: () => ({ recipes: { talk: serializeMorphRecipe(talk({ clips: [] })) }, variants: {} }) as never,
            readSource: async () => ({ text: options.art ?? "" }),
          }),
        }
      : {}),
  });
  playback.frameBudget = () => 1_000_000;
  const draw = (pictures: unknown[]) => ui.onReceiveNotification({ jsonrpc: "2.0", method: "assets/draw", params: { pictures } } as never);
  const ahead = (name: string, distance = 1, content: unknown = picture(name)) => ({ target: "backdrop", distance, zoom: 1, scale: 1, content });
  const instances = () => Array.from(overlay.ownerDocument.querySelectorAll(".instance"));
  const layers = () => [...(playback as unknown as { layers: Set<MorphLayer> }).layers];
  cleanups.push(restore, () => {
    ui.onDispose();
    win.close();
  });
  const holdDrawings = (next: boolean) => {
    hold = next;
  };
  return { ui, playback, overlay, win, requests, outlines, draw, ahead, instances, layers, holdDrawings };
}

describe("drawing ahead keeps to its budget, its layout and its owner (#2813)", () => {
  test("a layout update while a picture is drawn ahead puts it away and goes on with the same drawing", async () => {
    const t = await setup({ hold: true });
    t.draw([t.ahead("a")]);
    await until(() => t.requests.length === 1, "the drawing ahead");
    const [first] = t.instances();
    expect(first).toBeDefined();
    await t.ui.onReceiveRequest({ jsonrpc: "2.0", id: "update", method: "ui/update", params: { element: "backdrop", style: { width: "200px" } } } as never);
    expect(first!.isConnected).toBe(false);
    await until(() => t.instances().length === 1 && t.instances()[0] !== first, "the picture mounted again");
    t.requests[0]!.resolve({ image: {} as never, release: t.requests[0]!.release });
    await until(() => t.instances().length === 0, "the drawing to finish");
    expect(t.playback.drawnAheadBytes()).toBe(100 * 100 * 4);
  });

  test("disposing the player releases the drawings kept only for drawing ahead", async () => {
    const t = await setup();
    t.draw([t.ahead("a")]);
    await until(() => t.requests.length === 1 && t.instances().length === 0, "the drawing ahead");
    expect(t.playback.drawnAheadBytes()).toBe(100 * 100 * 4);
    t.ui.onDispose();
    expect(t.playback.drawnAheadBytes()).toBe(0);
    expect(t.requests[0]!.release).toHaveBeenCalledOnce();
  });

  test("drawings kept ahead are dropped when the room prediction leaves them shrinks", async () => {
    const t = await setup();
    t.draw([t.ahead("a")]);
    await until(() => t.requests.length === 1 && t.instances().length === 0, "the drawing ahead");
    t.playback.frameBudget = () => 0;
    t.draw([t.ahead("a")]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.playback.drawnAheadBytes()).toBe(0);
    expect(t.requests[0]!.release).toHaveBeenCalledOnce();
  });

  test("a picture refused for lack of room is drawn ahead once there is room", async () => {
    const t = await setup();
    t.playback.frameBudget = () => 0;
    t.draw([t.ahead("a")]);
    await until(() => (t.ui as unknown as { _drawAhead: { drawn: Map<string, unknown> } })._drawAhead.drawn.size === 1, "the refused picture");
    expect(t.requests).toHaveLength(0);
    t.playback.frameBudget = () => 1_000_000;
    t.draw([t.ahead("a")]);
    await until(() => t.requests.length === 1, "the picture drawn once there is room");
  });

  test("a picture drawn ahead before its element had a shadow has its outline drawn ahead once the element has one", async () => {
    const t = await setup();
    t.draw([t.ahead("a")]);
    await until(() => t.requests.length === 1 && t.instances().length === 0, "the picture drawn ahead");
    expect(t.outlines).toHaveLength(0);
    const mask = t.overlay.ownerDocument.createElement("div");
    mask.className = "mask";
    t.overlay.querySelector(".backdrop")!.prepend(mask);
    t.draw([t.ahead("a")]);
    await until(() => t.outlines.length === 1 && t.instances().length === 0, "the outline drawn ahead");
    expect(t.requests).toHaveLength(1);
  });

  test("a shadow outline drawn ahead counts against the same room as the drawings, and goes when the player is disposed", async () => {
    const t = await setup({ shadow: true });
    t.playback.frameBudget = () => 100 * 100 * 4 * 2;
    t.draw([t.ahead("a")]);
    await until(() => t.outlines.length === 1 && t.instances().length === 0, "the picture and its outline drawn ahead");
    expect(t.playback.drawnAheadBytes()).toBe(100 * 100 * 4 * 2);
    t.playback.frameBudget = () => 100 * 100 * 4;
    t.draw([t.ahead("a")]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.playback.drawnAheadBytes()).toBeLessThanOrEqual(100 * 100 * 4);
    t.playback.frameBudget = () => 1_000_000;
    const before = t.outlines.length;
    t.draw([t.ahead("b")]);
    await until(() => t.outlines.length === before + 1 && t.instances().length === 0, "a second picture drawn ahead");
    const kept = t.outlines.at(-1)!;
    expect(kept.release).not.toHaveBeenCalled();
    t.ui.onDispose();
    expect(kept.release).toHaveBeenCalledOnce();
    expect(t.playback.drawnAheadBytes()).toBe(0);
  });

  test("a shadow outline that does not fit is not made, keeps the drawing that fits, and is not tried again until there is room", async () => {
    const t = await setup({ shadow: true });
    t.playback.frameBudget = () => 100 * 100 * 4;
    t.draw([t.ahead("a")]);
    await until(() => t.requests.length === 1 && t.instances().length === 0, "the drawing that fits");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.outlines).toHaveLength(0);
    expect(t.playback.drawnAheadBytes()).toBe(100 * 100 * 4);
    let mounted = 0;
    const observer = new t.win.MutationObserver((records: MutationRecord[]) => {
      for (const record of records) mounted += Array.from(record.addedNodes).filter((node) => (node as HTMLElement).classList?.contains("instance")).length;
    });
    observer.observe(t.overlay, { childList: true, subtree: true });
    t.draw([t.ahead("a")]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    observer.disconnect();
    expect(mounted).toBe(0);
    expect(t.requests).toHaveLength(1);
    expect(t.outlines).toHaveLength(0);
    expect(t.requests[0]!.release).not.toHaveBeenCalled();
    t.playback.frameBudget = () => 100 * 100 * 4 * 2;
    t.draw([t.ahead("a")]);
    await until(() => t.outlines.length === 1 && t.instances().length === 0, "the outline once there is room");
    expect(t.requests).toHaveLength(1);
    expect(t.playback.drawnAheadBytes()).toBe(100 * 100 * 4 * 2);
  });

  test("a shadow outline counts while a picture drawn ahead still holds it, so one that does not fit is not made and the beat finds every drawing made ahead", async () => {
    const t = await setup({ shadow: true, perFile: true });
    t.playback.frameBudget = () => 100 * 100 * 4 * 3;
    const both = {
      background: 'url("/a.svg"), url("/b.svg")',
      imageNames: "a b",
      srcs: ["/a.svg", "/b.svg"],
      pictures: ["a", "b"].map((name, layer) => ({ layer, span: 1, name, vector: true as const, files: [{ src: `/${name}.svg`, name: `${name}.svg` }] })),
    };
    t.draw([t.ahead("a", 1, both)]);
    await until(() => t.requests.length === 2 && t.instances().length === 0, "both drawings made ahead");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.outlines).toHaveLength(1);
    expect(t.requests.filter((request) => request.release.mock.calls.length > 0)).toHaveLength(0);
    expect(t.playback.drawnAheadBytes()).toBe(100 * 100 * 4 * 3);
    t.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content: both }], instant: true } }] },
    } as never);
    await until(() => t.layers().some((layer) => layer.forecast === undefined && layer.drawn), "the beat's picture");
    expect(t.requests).toHaveLength(2);
  });

  test("a portrait's morph frames drawn ahead are the frames its beat plans and shows, with nothing drawn again", async () => {
    const art = talkingPortrait();
    const t = await setup({ art, host: true });
    t.playback.frameBudget = () => 40_000 * 12;
    const content = {
      ...picture("nova"),
      morph: {
        epoch: 0,
        plays: [
          {
            layer: 0,
            ref: { morphs: ["talk"], key: "nova-talk", image: "nova", selection: "{}", groups: ["mouth"] },
            morph: "talk",
            owner: "nova",
            timing: { trigger: "speech", duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" },
            definition: "d",
          },
        ],
      },
    };
    const grids = (layer: MorphLayer) => (layer as unknown as { images: { poses?: { sets: { grids: unknown }[] } }[] }).images[0]?.poses?.sets[0]?.grids;
    let ahead: unknown;
    const mount = t.playback.mount.bind(t.playback);
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      const layer = mount(...args);
      if (layer.forecast !== undefined) {
        const dispose = layer.dispose.bind(layer);
        layer.dispose = () => {
          ahead = grids(layer);
          dispose();
        };
      }
      return layer;
    };
    t.draw([t.ahead("nova", 1, content)]);
    await until(() => ahead !== undefined, "the frames drawn ahead");
    const drawnAhead = t.requests.length;
    t.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content }], instant: true } }] },
    } as never);
    await until(() => t.layers().some((layer) => layer.forecast === undefined && layer.drawn), "the beat's portrait");
    const shown = t.layers().find((layer) => layer.forecast === undefined)!;
    expect(grids(shown)).toEqual(ahead);
    expect(t.requests).toHaveLength(drawnAhead);
  });

  test("a beat showing a portrait drawn ahead builds none of its poses' markup again", async () => {
    const t = await setup({ art: talkingPortrait(), host: true });
    t.playback.frameBudget = () => 40_000 * 12;
    const content = portrait();
    const built = { ahead: 0, shown: 0 };
    const mount = t.playback.mount.bind(t.playback);
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      const layer = mount(...args) as MorphLayer & { poseMarkup: (owner: unknown, artifact: unknown, frame: unknown) => string | undefined };
      const build = layer.poseMarkup.bind(layer);
      const forecast = layer.forecast !== undefined;
      layer.poseMarkup = (owner, artifact, frame) => {
        if (forecast) built.ahead += 1;
        else built.shown += 1;
        return build(owner, artifact, frame);
      };
      return layer;
    };
    const forecast = (t.ui as unknown as { _drawAhead: { current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
    t.draw([t.ahead("nova", 1, content)]);
    await until(() => built.ahead > 0 && !forecast.current && forecast.queue.length === 0 && !forecast.unlisten, "the portrait drawn ahead");
    const drawnAhead = t.requests.length;
    t.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content }], instant: true } }] },
    } as never);
    await until(() => t.layers().some((layer) => layer.forecast === undefined && layer.drawn), "the beat's portrait");
    expect(t.requests).toHaveLength(drawnAhead);
    expect(built.shown).toBe(0);
  });

  test("a beat showing a portrait drawn ahead builds none of its poses' markup again when its changes are counted differently and a list without it arrives while a beat waits (I-5179)", async () => {
    const t = await setup({ art: talkingPortrait(), host: true });
    t.playback.frameBudget = () => 40_000 * 12;
    const content = portrait();
    const built = { ahead: 0, shown: 0 };
    const mount = t.playback.mount.bind(t.playback);
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      const layer = mount(...args) as MorphLayer & { poseMarkup: (owner: unknown, artifact: unknown, frame: unknown) => string | undefined };
      const build = layer.poseMarkup.bind(layer);
      const forecast = layer.forecast !== undefined;
      layer.poseMarkup = (owner, artifact, frame) => {
        if (forecast) built.ahead += 1;
        else built.shown += 1;
        return build(owner, artifact, frame);
      };
      return layer;
    };
    const forecast = (t.ui as unknown as { _drawAhead: { current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
    t.draw([t.ahead("nova", 1, content)]);
    await until(() => built.ahead > 0 && !forecast.current && forecast.queue.length === 0 && !forecast.unlisten, "the portrait drawn ahead");
    const drawnAhead = t.requests.length;
    const recounted = { ...content, morph: { ...content.morph, plays: content.morph.plays.map((play) => ({ ...play, definition: "d2" })) } };
    const { host } = (t.ui as unknown as { _drawAhead: { host: { busy: () => boolean } } })._drawAhead;
    const busy = host.busy;
    host.busy = () => true;
    t.draw([]);
    host.busy = busy;
    t.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content: recounted }], instant: true } }] },
    } as never);
    await until(() => t.layers().some((layer) => layer.forecast === undefined && layer.drawn), "the beat's portrait");
    expect(t.requests).toHaveLength(drawnAhead);
    expect(built.shown).toBe(0);
  });

  test("a beat showing a portrait drawn ahead builds its poses' markup again when a label's movement was edited (I-5179)", async () => {
    const t = await setup({ art: talkingPortrait(), host: true });
    t.playback.frameBudget = () => 40_000 * 12;
    const content = moving("10px");
    const built = { ahead: 0, shown: 0 };
    const mount = t.playback.mount.bind(t.playback);
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      const layer = mount(...args) as MorphLayer & { poseMarkup: (owner: unknown, artifact: unknown, frame: unknown) => string | undefined };
      const build = layer.poseMarkup.bind(layer);
      const forecast = layer.forecast !== undefined;
      layer.poseMarkup = (owner, artifact, frame) => {
        if (forecast) built.ahead += 1;
        else built.shown += 1;
        return build(owner, artifact, frame);
      };
      return layer;
    };
    const forecast = (t.ui as unknown as { _drawAhead: { current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
    t.draw([t.ahead("nova", 1, content)]);
    await until(() => built.ahead > 0 && !forecast.current && forecast.queue.length === 0 && !forecast.unlisten, "the portrait drawn ahead");
    t.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content: moving("20px") }], instant: true } }] },
    } as never);
    await until(() => t.layers().some((layer) => layer.forecast === undefined && layer.drawn), "the beat's portrait");
    expect(built.shown).toBeGreaterThan(0);
  });
});

const portrait = (name = "nova") => ({
  ...picture(name),
  morph: {
    epoch: 0,
    plays: [
      {
        layer: 0,
        ref: { morphs: ["talk"], key: `${name}-talk`, image: name, selection: "{}", groups: ["mouth"] },
        morph: "talk",
        owner: name,
        timing: { trigger: "speech", duration: 0.4, delay: 0, easing: "linear", iterations: 1, direction: "normal" },
        definition: "d",
      },
    ],
  },
});

const moving = (by: string) => {
  const still = portrait();
  const motion = { mouth: [{ offset: 0, values: { translate: "0px 0px" } }, { offset: 1, values: { translate: `0px ${by}` } }] };
  return { ...still, morph: { ...still.morph, plays: still.morph.plays.map((play) => ({ ...play, motion })) } };
};

const ONE = 100 * 100 * 4;

async function portraitAhead(options: { hold?: boolean; fillers?: number } = {}) {
  const t = await setup({ art: talkingPortrait(), host: true, perFile: true, ...options });
  const counts = { mounts: 0, markups: new Map<string, number>() };
  const state = { room: 4_000_000, onMount: () => {}, onBuild: () => {} };
  t.playback.frameBudget = () => state.room;
  const mount = t.playback.mount.bind(t.playback);
  t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
    const layer = mount(...args) as MorphLayer & { poseMarkup: (owner: unknown, artifact: unknown, frame: { offsets: unknown }) => string | undefined };
    if (layer.forecast === undefined) return layer;
    if ((args[1] as { plays: unknown[] }).plays.length === 0) return layer;
    counts.mounts += 1;
    const build = layer.poseMarkup.bind(layer);
    layer.poseMarkup = (owner, artifact, frame) => {
      const pose = JSON.stringify(frame.offsets);
      counts.markups.set(pose, (counts.markups.get(pose) ?? 0) + 1);
      state.onBuild();
      return build(owner, artifact, frame);
    };
    state.onMount();
    return layer;
  };
  const pictures = [...Array.from({ length: options.fillers ?? 1 }, (_, i) => t.ahead(`a${i}`, 1 + i)), t.ahead("nova", 20, portrait())];
  const forecast = (t.ui as unknown as { _drawAhead: { abort?: unknown; current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
  const pass = async (list: unknown[] = pictures) => {
    t.draw(list);
    await until(() => !forecast.current && forecast.queue.length === 0 && !forecast.unlisten, "the list to be drawn");
  };
  const built = () => [...counts.markups.values()].reduce((sum, n) => sum + n, 0);
  const live = () => t.requests.filter((request) => request.release.mock.calls.length === 0).length;
  return { ...t, counts, state, pictures, pass, built, live };
}

const twoFiles = (a: string, b: string) => ({
  background: `url("/${a}.svg"), url("/${b}.svg")`,
  imageNames: `${a} ${b}`,
  srcs: [`/${a}.svg`, `/${b}.svg`],
  pictures: [
    { layer: 0, span: 1, name: a, vector: true as const, files: [{ src: `/${a}.svg`, name: `${a}.svg` }] },
    { layer: 1, span: 1, name: b, vector: true as const, files: [{ src: `/${b}.svg`, name: `${b}.svg` }] },
  ],
});

async function twoTargets(options: Parameters<typeof setup>[0] = {}) {
  const t = await setup({ perFile: true, ...options });
  t.overlay.insertAdjacentHTML("beforeend", '<div class="side"><div class="image"></div></div>');
  (t.overlay.lastElementChild as HTMLElement & { __sdId?: string }).__sdId = "side";
  const sizes: Record<string, number> = { backdrop: 100, side: 100 };
  const sheet = t.win.document.createElement("style");
  t.win.document.head.appendChild(sheet);
  const sizeOf = {
    configurable: true,
    get(this: HTMLElement) {
      return Object.entries(sizes).find(([name]) => this.closest(`.${name}`))?.[1] ?? 0;
    },
  };
  Object.defineProperties(t.win.HTMLElement.prototype, { offsetWidth: sizeOf, offsetHeight: sizeOf });
  const resize = (target: string, size: number) => {
    sizes[target] = size;
    sheet.textContent = Object.entries(sizes).map(([name, px]) => `.${name} .instance { width: ${px}px; height: ${px}px; }`).join("");
  };
  const forecast = (t.ui as unknown as { _drawAhead: { current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
  const pass = async (list: unknown[]) => {
    t.draw(list);
    await until(() => !forecast.current && forecast.queue.length === 0 && !forecast.unlisten, "the list to be drawn");
  };
  const nameOf = (text: string) => text.slice(text.indexOf("/") + 1, text.indexOf(".svg"));
  const named = (requests: typeof t.requests) => requests.map((request) => `${nameOf(request.text.slice(request.text.indexOf("id=")))} ${request.width}`);
  const live = () => named(t.requests.filter((request) => request.release.mock.calls.length === 0));
  const made = () => named(t.requests.filter((request) => request.resolved && request.release.mock.calls.length === 0));
  const configure = (beatTimeout: number) => t.ui.onReceiveNotification({ jsonrpc: "2.0", method: "assets/configure", params: { beatTimeout } } as never);
  const answer = (request: (typeof t.requests)[number]) => request.resolve({ image: {} as never, release: request.release });
  const asked = (name: string) => t.requests.find((request) => request.text.includes(`/${name}.svg`));
  return {
    ...t,
    resize,
    pass,
    live,
    made,
    forecast,
    configure,
    answer,
    asked,
    onSide: (name: string, distance: number, content?: unknown) => ({ ...t.ahead(name, distance, content), target: "side" }),
  };
}

async function refusedBySwing() {
  const measured = await portraitAhead({ fillers: 12 });
  await measured.pass();
  const all = measured.playback.drawnAheadBytes();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  const t = await portraitAhead({ fillers: 12 });
  const high = all;
  const low = all - ONE / 2;
  t.state.onMount = () => {
    t.state.room = low;
  };
  const display = async (list?: unknown[]) => {
    t.state.room = high;
    await t.pass(list);
    t.state.room = low;
  };
  await display();
  expect(t.counts.mounts).toBe(1);
  expect(t.playback.drawnAheadBytes()).toBe(all - ONE);
  return { ...t, all, high, low, display };
}

async function drawnWhole(further?: number) {
  const t = await portraitAhead({ fillers: 12 });
  if (further !== undefined) t.pictures.push(t.ahead("b", further));
  t.state.room = 4_000_000;
  await t.pass();
  const all = t.playback.drawnAheadBytes();
  await t.pass([]);
  expect(t.live()).toBe(0);
  t.state.room = all;
  await t.pass();
  expect(t.playback.drawnAheadBytes()).toBe(all);
  t.counts.mounts = 0;
  t.counts.markups.clear();
  return { ...t, all };
}

describe("work on a portrait drawn ahead is not repeated for a drawing there is no room for, nor started over when a display stops it (#3566)", () => {
  test("the room rising past a refused drawing's size and falling again at every display mounts nothing and builds no markup", async () => {
    const t = await refusedBySwing();
    const built = t.built();
    const drawn = t.requests.length;
    for (let i = 0; i < 5; i++) await t.display();
    expect(t.counts.mounts).toBe(1);
    expect(t.built()).toBe(built);
    expect(t.requests).toHaveLength(drawn);
    expect(t.playback.drawnAheadBytes()).toBe(t.all - ONE);
  });

  test("a drawing dropped when the room falls does not mount the portrait again when the room rises back", async () => {
    const t = await drawnWhole();
    const drawn = t.requests.length;
    for (let i = 0; i < 3; i++) {
      t.state.room = t.all - ONE / 2;
      await t.pass();
      t.state.room = t.all;
      await t.pass();
    }
    expect(t.counts.mounts).toBe(0);
    expect(t.built()).toBe(0);
    expect(t.requests).toHaveLength(drawn);
    expect(t.playback.drawnAheadBytes()).toBe(t.all - ONE);
  });

  test.each([
    ["the room falling and rising between displays", true],
    ["the room falling once", false],
  ])("a picture as far ahead as the portrait does not make it mounted again, with %s", async (_, rises) => {
    const t = await drawnWhole(20);
    const drawn = t.requests.length;
    const begin = t.playback.beginForecast.bind(t.playback);
    t.playback.beginForecast = (...args: Parameters<MorphPlayback["beginForecast"]>) => {
      begin(...args);
      if (rises) t.state.room = t.all;
    };
    for (let i = 0; i < 5; i++) {
      t.state.room = t.all - ONE / 2;
      await t.pass();
    }
    expect(t.counts.mounts).toBe(0);
    expect(t.built()).toBe(0);
    expect(t.requests).toHaveLength(drawn);
    expect(t.playback.drawnAheadBytes()).toBe(t.all - ONE);
  });

  test("a portrait mounted again for one of two lost drawings keeps every drawing it still holds", async () => {
    const t = await drawnWhole();
    t.state.room = t.all - ONE * 1.5;
    await t.pass();
    expect(t.playback.drawnAheadBytes()).toBe(t.all - ONE * 2);
    const drawn = t.requests.length;
    const live = t.live();
    await t.pass(t.pictures.filter((entry) => entry.distance !== 12));
    expect(t.counts.mounts).toBe(1);
    expect(t.requests).toHaveLength(drawn + 1);
    expect(t.live()).toBe(live);
  });

  test("a refused drawing is drawn ahead once there is more room than before", async () => {
    const t = await refusedBySwing();
    t.state.onMount = () => {};
    const drawn = t.requests.length;
    t.state.room = t.high + ONE;
    await t.pass();
    expect(t.requests).toHaveLength(drawn + 1);
    expect(t.playback.drawnAheadBytes()).toBe(t.all);
  });

  test("a refused drawing is drawn ahead once the upcoming pictures change and it fits", async () => {
    const t = await refusedBySwing();
    t.state.onMount = () => {};
    t.state.room = t.high;
    await t.pass([...t.pictures, t.ahead("b", 30)]);
    expect(t.playback.drawnAheadBytes()).toBe(t.all);
    expect(t.counts.mounts).toBe(2);
  });

  test("a refused drawing is drawn ahead once other drawings are let go, at the room it was refused in", async () => {
    const t = await refusedBySwing();
    t.state.onMount = () => {};
    t.state.room = t.low;
    t.ui.onReceiveNotification({
      jsonrpc: "2.0",
      method: "ui/batch",
      params: { beat: ++beatNumber, messages: [{ jsonrpc: "2.0", id: "show", method: "ui/write-image", params: { target: "backdrop", instructions: [{ control: "show", content: picture("a0") }], instant: true } }] },
    } as never);
    await until(() => t.layers().some((layer) => layer.forecast === undefined && layer.drawn), "the shown picture");
    const drawn = t.requests.length;
    await t.pass();
    expect(t.requests).toHaveLength(drawn + 1);
    expect(t.playback.drawnAheadBytes()).toBe(t.all - ONE);
  });

  test("the drawings held through swings of the room stay within the room and are all released with the list and the player", async () => {
    const t = await refusedBySwing();
    for (let i = 0; i < 3; i++) {
      await t.display();
      expect(t.playback.drawnAheadBytes()).toBeLessThanOrEqual(t.low);
      expect(t.live() * ONE).toBe(t.playback.drawnAheadBytes());
    }
    await t.display([]);
    expect(t.live()).toBe(0);
    t.ui.onDispose();
    expect(t.playback.drawnAheadBytes()).toBe(0);
  });

  test("the room falling drops the frames of a movement further on first, then the drawing of the picture furthest ahead", async () => {
    const t = await drawnWhole(30);
    const texts = () => t.requests.filter((request) => request.release.mock.calls.length === 0).map((request) => request.text);
    const before = texts();
    t.state.room = t.all - ONE / 2;
    await t.pass();
    const gone = before.filter((text) => !texts().includes(text));
    expect(gone).toHaveLength(1);
    expect(gone[0]).not.toContain('id="/');
    expect(t.counts.mounts).toBe(0);
    const stills = 14;
    t.state.room = stills * ONE - ONE / 2;
    await t.pass();
    expect(texts()).toHaveLength(stills - 1);
    expect(texts().some((text) => text.includes('id="/b.svg"'))).toBe(false);
    expect(texts().filter((text) => text.includes('id="/a'))).toHaveLength(12);
    expect(t.counts.mounts).toBe(0);
  });

  test.each([
    ["nearer", 1, 5],
    ["further ahead", 5, 1],
  ])("a drawing two pictures share stays, and is not drawn again, when the %s one's element changes size", async (_, kept, resized) => {
    const t = await twoTargets();
    const list = [t.ahead("a", kept), t.onSide("a", resized)];
    await t.pass(list);
    expect(t.live()).toEqual(["a 100"]);
    t.resize("side", 200);
    await t.pass(list);
    expect(t.live()).toEqual(["a 100"]);
    expect(t.requests).toHaveLength(1);
  });

  test("drawings made before an element changed size stay claimed and are not drawn again", async () => {
    const t = await twoTargets();
    t.playback.frameBudget = () => ONE * 4;
    const list = [t.ahead("a", 1), t.ahead("b", 1)];
    await t.pass(list);
    expect(t.live()).toEqual(["a 100", "b 100"]);
    t.resize("backdrop", 200);
    await t.pass(list);
    expect(t.live()).toEqual(["a 100", "b 100"]);
    expect(t.requests).toHaveLength(2);
  });

  test("an element changing size while a list is drawn keeps its drawings claimed through the next list, which draws nothing again", async () => {
    const t = await twoTargets();
    t.playback.frameBudget = () => ONE * 5;
    const list = [t.onSide("c", 1), t.ahead("a", 2), t.ahead("b", 2)];
    await t.pass(list.slice(1));
    const mount = t.playback.mount.bind(t.playback);
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      t.resize("backdrop", 200);
      return mount(...args);
    };
    await t.pass(list);
    expect(t.live()).toEqual(["a 100", "b 100", "c 100"]);
    await t.pass(list);
    expect(t.live()).toEqual(["a 100", "b 100", "c 100"]);
    expect(t.requests).toHaveLength(3);
  });

  test("the room falling drops the drawing of the picture furthest ahead even when a nearer picture's element is hidden", async () => {
    const t = await twoTargets();
    const list = [t.ahead("a", 1), t.onSide("b", 5)];
    await t.pass(list);
    t.resize("backdrop", 0);
    t.playback.frameBudget = () => ONE;
    await t.pass(list);
    expect(t.live()).toEqual(["a 100"]);
    expect(t.requests).toHaveLength(2);
  });

  test.each([
    ["changes size", 200],
    ["is hidden", 0],
  ])("drawings claimed for a picture whose element %s while an earlier picture is drawn stay claimed through the next list", async (_, size) => {
    const t = await twoTargets();
    t.playback.frameBudget = () => ONE * 5;
    await t.pass([t.ahead("b", 2)]);
    expect(t.live()).toEqual(["b 100"]);
    const mount = t.playback.mount.bind(t.playback);
    let resized = false;
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      if (!resized) t.resize("backdrop", size);
      resized = true;
      return mount(...args);
    };
    const list = [t.onSide("c", 1), { ...t.onSide("a", 2), zoom: 2 }, t.ahead("b", 2)];
    await t.pass(list);
    expect(t.live()).toEqual(["b 100", "c 100"]);
    await t.pass(list);
    expect(t.live()).toEqual(["b 100", "c 100"]);
  });

  test("a picture whose element is hidden while the list waits for an animation is still drawn ahead, and its drawings stay claimed through the next list", async () => {
    const t = await twoTargets();
    t.resize("side", 200);
    t.playback.frameBudget = () => ONE * 4;
    await t.pass([t.ahead("b", 1)]);
    expect(t.live()).toEqual(["b 100"]);
    let running = true;
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    (t.overlay as unknown as { getAnimations: () => unknown[] }).getAnimations = () =>
      running ? [{ playState: "running", effect: { getComputedTiming: () => ({ endTime: 100 }) }, finished }] : [];
    const pictures = [t.onSide("a", 1), t.ahead("b", 1)];
    const list = t.pass(pictures);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await t.ui.onReceiveRequest({ jsonrpc: "2.0", id: "update", method: "ui/update", params: { element: "backdrop", style: { display: "none" } } } as never);
    t.resize("backdrop", 0);
    running = false;
    finish();
    await list;
    expect(t.live().sort()).toEqual(["a 100", "b 100"]);
    const asked = t.requests.length;
    await t.pass(pictures);
    expect(t.live().sort()).toEqual(["a 100", "b 100"]);
    expect(t.requests).toHaveLength(asked);
  });

  test("drawing ahead mounts nothing until the beat that sent the list has painted", async () => {
    const t = await setup();
    const frames: (() => void)[] = [];
    Object.assign(t.win, { requestAnimationFrame: (callback: () => void) => frames.push(callback) });
    delete (t.win as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
    t.draw([t.ahead("a")]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(t.instances()).toHaveLength(0);
    expect(t.requests).toHaveLength(0);
    for (const frame of frames.splice(0)) frame();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.instances()).toHaveLength(0);
    await until(() => t.requests.length === 1, "the picture drawn after the paint");
  });

  test.each([
    ["the room is ample", 100],
    ["the room is tight", 3],
  ])("the drawings of a picture that ran out of time stay for it when a picture further ahead is drawn and %s", async (_, rooms) => {
    const t = await twoTargets({ hold: true });
    t.playback.frameBudget = () => ONE * rooms;
    t.configure(0.05);
    const list =t.pass([{ ...t.ahead("a", 1, twoFiles("a0", "a1")), target: "side" }, t.ahead("b", 2, twoFiles("b0", "b1"))]);
    await until(() => t.requests.length === 2, "the first picture's drawings asked for");
    t.requests[0]!.resolve({ image: {} as never, release: t.requests[0]!.release });
    await until(() => t.requests.some((request) => request.text.includes("/b0.svg")), "the picture further ahead mounted");
    for (const request of t.requests.slice(2)) if (request.text.includes("/b0.svg")) request.resolve({ image: {} as never, release: request.release });
    await list;
    expect(t.live().filter((drawing) => drawing === "a0 100" || drawing === "b0 100")).toEqual(["a0 100", "b0 100"]);
  });

  test("a list claims its drawings once, after the beat that sent it has painted, and reads no element in the task that receives it", async () => {
    const t = await twoTargets();
    const list = Array.from({ length: 14 }, (_, i) => t.ahead(`p${i}`, i + 1));
    await t.pass(list);
    const host = (t.ui as unknown as { _drawAhead: { host: { box: (picture: unknown) => string } } })._drawAhead.host;
    const frames: (() => void)[] = [];
    Object.assign(t.win, { requestAnimationFrame: (callback: () => void) => frames.push(callback) });
    let boxes = 0;
    let claims = 0;
    const box = host.box.bind(host);
    host.box = (picture) => {
      boxes += 1;
      return box(picture);
    };
    const begin = t.playback.beginForecast.bind(t.playback);
    t.playback.beginForecast = (...args: Parameters<MorphPlayback["beginForecast"]>) => {
      claims += 1;
      begin(...args);
    };
    t.draw(list);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect({ boxes, claims }).toEqual({ boxes: 0, claims: 0 });
    for (const frame of frames.splice(0)) frame();
    await Promise.resolve();
    await Promise.resolve();
    expect({ boxes, claims }).toEqual({ boxes: 0, claims: 0 });
    await until(() => !t.forecast.current && t.forecast.queue.length === 0 && !t.forecast.unlisten, "the list to be drawn");
    expect(claims).toBe(1);
    expect(boxes).toBeLessThanOrEqual(list.length * 2);
  });

  test("a picture that ran out of time is mounted again by the next list, and its drawings stay claimed while a nearer picture is drawn", async () => {
    const t = await twoTargets({ hold: true });
    t.playback.frameBudget = () => ONE * 10;
    t.configure(0.05);
    const first = t.pass([t.onSide("a", 2, twoFiles("a0", "a1")), t.ahead("b", 3)]);
    await until(() => t.requests.length === 2, "the first picture's drawings asked for");
    t.answer(t.requests[0]!);
    await until(() => !!t.asked("b"), "the picture further ahead mounted");
    t.answer(t.asked("b")!);
    await first;
    t.playback.frameBudget = () => ONE * 3;
    let mountsOfA = 0;
    const mount = t.playback.mount.bind(t.playback);
    t.playback.mount = (...args: Parameters<MorphPlayback["mount"]>) => {
      if (args[2].includes("/a0.svg")) mountsOfA += 1;
      return mount(...args);
    };
    const second = t.pass([t.ahead("c", 1), t.onSide("a", 2, twoFiles("a0", "a1")), t.ahead("b", 3)]);
    await until(() => !!t.asked("c"), "the nearer picture asked for");
    t.answer(t.asked("c")!);
    await second;
    expect(mountsOfA).toBe(1);
    expect(t.made().sort()).toEqual(["a0 100", "c 100"]);
  });

  const timedOutAgain = async (room: number, further: string, distance: number, refuseFifth: boolean) => {
    const t = await twoTargets({ hold: true, art: talkingPortrait(), host: true });
    t.playback.frameBudget = () => room;
    t.configure(0.4);
    const list = [t.ahead("nova", 1, portrait()), t.onSide(further, distance)];
    const first = t.pass(list);
    for (let i = 0; i < 4; i++) {
      await until(() => t.requests.length > i, "the next drawing");
      t.answer(t.requests[i]!);
    }
    await until(() => t.requests.length >= 5, "a fifth drawing asked for");
    t.configure(0.03);
    await until(() => !!t.asked(further), "the picture after the portrait mounted");
    t.answer(t.asked(further)!);
    await first;
    if (refuseFifth) t.requests[4]!.resolve(undefined);
    const made = t.requests.slice(0, 4);
    expect(made.every((request) => request.release.mock.calls.length === 0)).toBe(true);
    t.configure(0.005);
    await t.pass(list);
    return { ...t, list, made };
  };

  test("a portrait that runs out of time sooner when it is mounted again keeps the drawings it made before for the next list", async () => {
    const t = await timedOutAgain(4_000_000, "b", 2, false);
    await t.pass(t.list);
    expect(t.made.filter((request) => request.release.mock.calls.length > 0)).toHaveLength(0);
  });

  test("a portrait that runs out of time sooner when it is mounted again keeps the drawings it made before over a picture further ahead when room is tight", async () => {
    const t = await timedOutAgain(ONE * 100, "c", 3, true);
    t.holdDrawings(false);
    t.playback.frameBudget = () => ONE * 5;
    const c = t.asked("c")!;
    await t.pass([t.ahead("nova", 1, portrait()), t.onSide("b", 2), t.onSide("c", 3)]);
    expect(t.made.filter((request) => request.release.mock.calls.length > 0)).toHaveLength(0);
    expect(c.release).toHaveBeenCalledTimes(1);
  });

  const stoppedAfter = async (poses: number, nearer: unknown[] = []) => {
    const t = await portraitAhead({ hold: true });
    t.pictures.unshift(...(nearer as typeof t.pictures));
    let answered = 0;
    const answerNext = async () => {
      await until(() => t.requests.length > answered, "the next drawing");
      const request = t.requests[answered++]!;
      request.resolve({ image: {} as never, release: request.release });
    };
    t.draw(t.pictures);
    for (let i = 0; i <= poses; i++) await answerNext();
    await until(() => t.requests.length === answered + 1, "the drawing after them");
    const mostBuilt = () => Math.max(...t.counts.markups.values());
    return { ...t, answerNext, mostBuilt };
  };

  test("a portrait stopped at every display goes on from where it stopped, building each pose's markup and drawing it once", async () => {
    const t = await stoppedAfter(1);
    for (let i = 0; i < 4; i++) {
      t.draw(t.pictures);
      await t.answerNext();
      await t.answerNext();
    }
    expect(t.counts.mounts).toBeGreaterThanOrEqual(4);
    expect(t.counts.markups.size).toBeGreaterThanOrEqual(6);
    expect(t.mostBuilt()).toBe(1);
    const texts = t.requests.slice(1).map((request) => request.text);
    expect(new Set(texts).size).toBe(texts.length);
    expect(t.requests.filter((request) => request.release.mock.calls.length > 0)).toHaveLength(0);
  });

  test("a stopped portrait goes on from where it stopped when a nearer picture has no element to be mounted in", async () => {
    const t = await stoppedAfter(1, [{ target: "elsewhere", distance: 0, zoom: 1, scale: 1, content: picture("b") }]);
    for (let i = 0; i < 3; i++) {
      t.draw(t.pictures);
      await t.answerNext();
      await t.answerNext();
    }
    expect(t.counts.mounts).toBeGreaterThanOrEqual(3);
    expect(t.counts.markups.size).toBeGreaterThanOrEqual(5);
    expect(t.mostBuilt()).toBe(1);
  });

  test("a layout change after a key stopped a portrait keeps its markup and drawings, and the next list goes on from where it stopped", async () => {
    const t = await stoppedAfter(2);
    t.win.document.dispatchEvent(new t.win.Event("keydown"));
    await t.ui.onReceiveRequest({ jsonrpc: "2.0", id: "update", method: "ui/update", params: { element: "backdrop", style: { transform: "scale(0.5)" } } } as never);
    const sheet = t.win.document.createElement("style");
    sheet.textContent = ".instance { width: 50px; height: 50px; }";
    t.win.document.head.appendChild(sheet);
    const before = t.requests.slice(1);
    t.draw(t.pictures);
    const forecast = (t.ui as unknown as { _drawAhead: { unlisten?: unknown } })._drawAhead;
    await until(() => {
      for (const request of t.requests) request.resolve({ image: {} as never, release: request.release });
      return !forecast.unlisten;
    }, "the list to be drawn under the new layout");
    expect(t.mostBuilt()).toBe(1);
    expect(before.map((request) => request.release.mock.calls.length)).toEqual(before.map(() => 0));
  });

  test("a portrait stopped while it was mounted again and then kept as it is leaves no markup behind, even when the next picture is stopped before it is mounted", async () => {
    const t = await drawnWhole(30);
    const forecast = (t.ui as unknown as { _drawAhead: { unfinished?: unknown } })._drawAhead;
    t.state.room = t.all - ONE * 1.5;
    await t.pass();
    t.state.room = t.all + ONE;
    let stopped = false;
    t.state.onMount = () =>
      queueMicrotask(() => {
        t.win.document.dispatchEvent(new t.win.Event("keydown"));
        stopped = forecast.unfinished !== undefined;
      });
    t.draw(t.pictures);
    await until(() => t.counts.mounts > 0, "the portrait mounted again");
    t.state.onMount = () => {};
    expect(stopped).toBe(true);
    t.state.room = t.all - ONE * 1.5;
    const mounts = t.counts.mounts;
    const retain = t.playback.retain.bind(t.playback);
    const kept: boolean[] = [];
    t.playback.retain = (drawings, distance) => {
      const answer = retain(drawings, distance);
      if (distance === 20) {
        kept.push(answer);
        queueMicrotask(() => t.win.document.dispatchEvent(new t.win.Event("keydown")));
      }
      return answer;
    };
    await t.pass();
    expect(kept).toEqual([true]);
    expect(t.counts.mounts).toBe(mounts);
    expect(forecast.unfinished).toBeUndefined();
  });

  test("the markup kept for a stopped portrait is let go when the list leaves it out and when it is drawn, and kept when the layout changes", async () => {
    const left = await stoppedAfter(2);
    left.draw(left.pictures);
    await left.answerNext();
    await left.answerNext();
    expect(left.mostBuilt()).toBe(1);
    left.draw(left.pictures.slice(0, 1));
    left.draw(left.pictures);
    await until(() => left.mostBuilt() === 2, "the markup built again after the list left the portrait out");
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();

    const moved = await stoppedAfter(2);
    await moved.ui.onReceiveRequest({ jsonrpc: "2.0", id: "update", method: "ui/update", params: { element: "backdrop", style: { width: "200px" } } } as never);
    await until(() => moved.mostBuilt() === 1 && moved.counts.mounts > 1, "the portrait mounted again under the new layout");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(moved.mostBuilt()).toBe(1);
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();

    const t = await portraitAhead();
    let kept = false;
    t.state.onBuild = () => {
      kept ||= t.playback.poseTexts !== undefined;
    };
    await t.pass();
    expect(kept).toBe(true);
    expect(t.playback.poseTexts).toBeUndefined();
    expect((t.ui as unknown as { _drawAhead: { unfinished?: unknown } })._drawAhead.unfinished).toBeUndefined();
  });

  test("a portrait drawn ahead builds at most one pose between two tasks", async () => {
    const t = await portraitAhead({ fillers: 12 });
    let builtInTask = 0;
    let most = 0;
    t.state.onBuild = () => {
      builtInTask += 1;
      most = Math.max(most, builtInTask);
      if (builtInTask === 1) setTimeout(() => (builtInTask = 0), 0);
    };
    await t.pass();
    expect(t.counts.mounts).toBe(1);
    expect(t.built()).toBeGreaterThanOrEqual(5);
    expect(most).toBe(1);
  });

  test("a portrait mounted again while it stays listed builds none of its poses' markup again", async () => {
    const t = await drawnWhole();
    t.state.room = t.all - ONE / 2;
    await t.pass();
    const drawn = t.requests.length;
    t.state.room = t.all + ONE;
    await t.pass();
    expect(t.counts.mounts).toBe(1);
    expect(t.requests.length).toBeGreaterThan(drawn);
    expect(t.built()).toBe(0);
  });
});

describe("a drawing made ahead is kept while it stays the right size for its picture (#3670)", () => {
  test("a picture whose element gains a shadow keeps its drawing over a further picture's when the room runs out", async () => {
    const t = await setup({ perFile: true });
    t.overlay.insertAdjacentHTML("beforeend", ["a", "b", "c"].map((name) => `<div class="slot-${name}"><div class="image"></div></div>`).join(""));
    for (const name of ["a", "b", "c"]) (t.overlay.querySelector(`.slot-${name}`) as HTMLElement & { __sdId?: string }).__sdId = `slot-${name}`;
    t.playback.frameBudget = () => 100 * 100 * 4 * 2;
    const forecast = (t.ui as unknown as { _drawAhead: { current?: unknown; queue: unknown[]; unlisten?: unknown } })._drawAhead;
    const pass = async (list: unknown[]) => {
      t.draw(list);
      await until(() => !forecast.current && forecast.queue.length === 0 && !forecast.unlisten, "the list to be drawn");
    };
    const on = (name: string, distance: number) => ({ ...t.ahead(name, distance), target: `slot-${name}` });
    await pass([on("a", 1), on("c", 3)]);
    const a = t.requests.find((request) => request.text.includes("/a.svg"))!;
    const c = t.requests.find((request) => request.text.includes("/c.svg"))!;
    t.overlay.querySelector(".slot-a")!.insertAdjacentHTML("afterbegin", '<div class="mask"></div>');
    await pass([on("b", 1), on("a", 2), on("c", 3)]);
    expect({ a: a.release.mock.calls.length, c: c.release.mock.calls.length }).toEqual({ a: 0, c: 1 });
  });
});

describe("painting a listed picture's bitmaps ahead (I-5176)", () => {
  const bitmap = { background: 'url("/hall.png")', imageNames: "hall", srcs: ["/hall.png"] };

  test("mounts a plain bitmap, and nothing once the game has no page to paint on", async () => {
    const t = await setup();
    const mounted = () => (t.ui as any).mountAhead(t.ahead("hall", 1, bitmap)).length;
    expect(mounted()).toBe(1);
    (t.ui as any).app.overlay = undefined;
    expect(mounted()).toBe(0);
  });

  test("lets the page paint the canvas of a morph whose looks alone bring in a bitmap", async () => {
    const t = await setup({ host: true });
    const morph = (src: string) => ({
      ...portrait().morph,
      plays: portrait().morph.plays.map((play) => ({ ...play, picture: { span: 1, files: [{ src, name: src }] } })),
    });
    const visibility = (src: string) => {
      const content = { ...picture("hall"), morph: morph(src) };
      const [staged] = (t.ui as any).stageLayers(content, [{ property: "background_image", base: "" }], { zoom: 1, scale: 1 }, { quiet: true });
      const shown = staged.span.style.visibility;
      staged.layer.dispose();
      staged.span.remove();
      return shown;
    };
    expect(visibility("/smile.png")).toBe("visible");
    expect(visibility("/smile.svg")).toBe("");
    expect(visibility("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E")).toBe("");
  });
});
