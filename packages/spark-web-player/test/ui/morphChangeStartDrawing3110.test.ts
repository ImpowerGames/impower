import { afterEach, describe, expect, test, vi } from "vitest";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

type SvgFile = { uri: string; type: string; name: string; ext: string; data: string };

const file = (name: string, shapes: [string, string, number][]): SvgFile => ({
  uri: `inmemory:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  data: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="120" viewBox="0 0 100 120">${shapes
    .map(([group, color, y]) => `<g data-name="${group}"><path data-name="edge" fill="${color}" d="M10,${y} C30,${y} 70,${y} 90,${y} C70,${y + 6} 30,${y + 6} 10,${y}Z"/></g>`)
    .join("")}</svg>`,
});

const box = file("box", [
  ["rim.low default", "#a33", 20],
  ["rim.mid", "#a33", 45],
  ["rim.high", "#a33", 85],
]);
const badge = file("badge", [["mark.hot default", "#36a", 10]]);
const panel = file("panel", [
  ["rim.low default", "#a33", 20],
  ["rim.high", "#a33", 85],
  ["lamp.dim default", "#36a", 30],
  ["lamp.lit", "#36a", 90],
]);
const red = file("red", [
  ["rim.low default", "#a33", 20],
  ["rim.high", "#a33", 80],
]);
const blue = file("blue", [
  ["rim.low default", "#36a", 30],
  ["rim.high", "#36a", 90],
]);
const other = file("other", [["rim.low default", "#a33", 55]]);
const backing = file("backing", [["back", "#696", 15]]);
const low = file("low", [["edge", "#a33", 20]]);
const high = file("high", [["edge", "#a33", 80]]);

const shine = file("shine", [["edge", "#ff6", 100]]);
const shade = file("shade", [["edge", "#339", 5]]);
const asRaster = (svg: SvgFile): SvgFile => ({ ...svg, uri: svg.uri.replace(".svg", ".png"), ext: "png" });

const layered = (...layers: [key: string, name: string][]) => `define layeredimage.kit {
  assets = {
${layers.map(([key, name]) => `    ["${key}"] = image.${name},`).join("\n")}
  }
}`;

const speech = `define morph.talk {
  method = "match"
  default = true
  timing { trigger = "speech" }
  rest { lamp { state = "lit" } }
  keyframes {
    (0%) { lamp { state = "dim" } }
    (100%) { lamp { state = "lit" } }
  }
}`;

const appear = `define morph.glow {
  method = "match"
  keyframes {
    (0%) { lamp { state = "dim" } }
    (100%) { lamp { state = "lit" } }
  }
}`;

const kit = `define layeredimage.kit {
  assets = {
    ["base"] = image.backing,
    ["rim.low"] = image.low,
    ["rim.high"] = image.high,
  }
}`;

const change = (name: string, group?: string, first = "low", last = "high", direction = "normal") => `define morph.${name} {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.04
    easing = "linear"
    direction = "${direction}"
  }
  ${
    group
      ? `keyframes {
    (0%) { ${group} { state = "${first}" } }
    (100%) { ${group} { state = "${last}" } }
  }`
      : ""
  }
}`;

function* ancestors(node: Element) {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) yield parent;
}

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
  vi.restoreAllMocks();
});

async function changed(before: string, after: string, files: SvgFile[], morphs: string, options: { stack?: boolean; decoding?: boolean; elapsed?: number; plainStart?: boolean } = {}) {
  const story = `${morphs}

scene start
  [[show portrait ${before}]]
  First.
  [[show portrait ${after}]]
  Second.
end`;
  const h = createDOMHarness(story, 0, { files: files.map((entry) => (entry.ext === "png" ? { ...entry, data: undefined } : entry)) });
  restore = layOutPictures(h.overlay.ownerDocument);
  const playback = MorphPlayback.for(h.overlay);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => h.game.program.morphs,
      readSource: inlineMorphSource(() => h.game.program.context),
    }),
    seed: "test",
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const poses = drawPosesOnCanvases(playback, { files });
  const mount = playback.mount.bind(playback);
  let liveBase: string | undefined;
  vi.spyOn(playback, "mount").mockImplementation((span, content, background, kind, base, group, pictures, held, ahead) => {
    const eligible = kind === "background" && !base.startsWith("ahead:") && !!pictures?.length;
    if (eligible) liveBase = base;
    if (options.stack && eligible && pictures!.length === 2 && pictures!.every((picture) => picture.span === 1)) {
      const start = pictures!.some((picture) => picture.start) ? pictures!.flatMap((picture) => picture.start ?? picture.files) : undefined;
      pictures = [{ name: "stack", layer: 0, span: 2, vector: true, files: pictures!.flatMap((picture) => picture.files), ...(start ? { start } : {}) }];
    }
    return mount(span, content, background, kind, base, group, pictures, held, ahead);
  });
  const span = () => h.overlay.querySelector<HTMLElement>(".portrait .image > .instance");
  const layer = () => (span() as (HTMLElement & { __sdMorph?: MorphLayer }) | null)?.__sdMorph;
  const shown = () => poses.shownTexts(span()?.querySelector("span.morph")?.shadowRoot);
  const paths = () =>
    shown().flatMap((svg) => {
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      return [...doc.querySelectorAll("path")]
        .filter((p) => ![p, ...ancestors(p)].some((e) => /display:\s*none/.test(e.getAttribute("style") ?? "") || e.getAttribute("display") === "none"))
        .map((p) => [p.getAttribute("fill"), Number(p.getAttribute("d")?.match(/-?\d+(?:\.\d+)?/g)?.[1])] as const);
    });
  const edges = (color: string) => paths().filter(([fill]) => fill === color).map(([, y]) => y);
  await h.ready;
  h.jumpTo("start");
  await h.display(h.nextBeat()!, false);
  await vi.waitFor(() => expect(options.plainStart ? !!span() : shown().length > 0).toBe(true), { timeout: 4000 });
  playback.attachClock(h);
  if (options.elapsed) {
    await vi.waitFor(() => expect(layer()?.drawn).toBe(true), { timeout: 4000 });
    playback.advance(options.elapsed);
  }
  const first = span();
  const firstPaths = paths();
  const raster = playback.raster.bind(playback);
  const held: { text: string; go: () => void }[] = [];
  let holding = (_text: string) => true;
  vi.spyOn(playback, "raster").mockImplementation((...args) => {
    const stack = new Error().stack ?? "";
    const pose = options.decoding ? stack.includes("decodePicture") : !!args[6] && stack.includes("drawPoses");
    if (!pose || !holding(args[0].text ?? "")) return raster(...args);
    return new Promise((resolve) => held.push({ text: args[0].text ?? "", go: () => resolve(raster(...args)) }));
  });
  const picture = playback.picture.bind(playback);
  vi.spyOn(playback, "picture").mockImplementation((src) => {
    if (!options.decoding || !src.includes(".png") || !new Error().stack?.includes("decodePicture") || !holding(src)) return picture(src);
    return new Promise((resolve) => held.push({ text: src, go: () => resolve(picture(src)) }));
  });
  return {
    h,
    playback,
    firstPaths,
    paths,
    edges,
    layer,
    advance: async () => {
      await h.display(h.nextBeat()!, false);
      await vi.waitFor(
        () => {
          expect(span()).not.toBe(first);
          expect(held.length).toBeGreaterThan(0);
          expect(shown().length).toBeGreaterThan(0);
        },
        { timeout: 4000 },
      );
    },
    release: (which: (text: string) => boolean = () => true) => {
      holding = (text) => !which(text);
      for (const entry of held.splice(0)) {
        if (which(entry.text)) entry.go();
        else held.push(entry);
      }
    },
    mountPrepared: () => {
      const target = first!.cloneNode(false) as HTMLElement;
      const parent = h.overlay.ownerDocument.createElement("div");
      parent.className = "image";
      parent.appendChild(target);
      const replica = h.overlay.ownerDocument.createElement("div");
      replica.style.visibility = "hidden";
      replica.appendChild(parent);
      h.overlay.appendChild(replica);
      const hidden = mount(target, { epoch: 0, plays: [] }, `url("${other.uri}")`, "background", liveBase!, undefined, [], true);
      return { active: () => hidden.active, remove: () => (hidden.dispose(), replica.remove()) };
    },
  };
}

describe("a change morph's arriving layer shows the drawing its first pose starts from (#3110)", () => {
  test("a group that changes with no morph shows its new state while the change's poses are pending, as the first pose does", async () => {
    const p = await changed("panel:rim.low:lamp.dim", "panel:rim.high:lamp.lit", [panel], change("bend", "rim"));
    expect(p.firstPaths).toEqual([
      ["#a33", 20],
      ["#36a", 30],
    ]);
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({
      waiting: [
        ["#a33", 20],
        ["#36a", 90],
      ],
      firstPose: [
        ["#a33", 20],
        ["#36a", 90],
      ],
    });
  });

  test("a forward change shows its old state while a reverse change on another group of the same picture shows its start", async () => {
    const p = await changed(
      "panel:rim.low:lamp.dim",
      "panel:rim.high:lamp.lit",
      [panel],
      `${change("bend", "rim")}\n${change("switch_lamp", "lamp", "dim", "lit", "reverse")}`,
    );
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({
      waiting: [
        ["#a33", 20],
        ["#36a", 90],
      ],
      firstPose: [
        ["#a33", 20],
        ["#36a", 90],
      ],
    });
  });

  test("repeated pictures of one image, moved behind another picture, each start from the picture they are paired with", async () => {
    const p = await changed("box:rim.low+box:rim.mid", "badge+box:rim.high+box:rim.low", [box, badge], change("bend"));
    expect(p.edges("#a33")).toEqual([20, 45]);
    await p.advance();
    const waiting = p.edges("#a33");
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.edges("#a33") }).toEqual({ waiting: [20, 45], firstPose: [20, 45] });
  });

  test("two named looks of one image start from the first look's drawing", async () => {
    const looks = `define filteredimage.low_panel {
  image = image.box
  attributes = { "rim.low" }
}
define filteredimage.high_panel {
  image = image.box
  attributes = { "rim.high" }
}
`;
    const p = await changed("low_panel", "high_panel", [box], `${looks}\n${change("bend")}`);
    expect(p.edges("#a33")).toEqual([20]);
    await p.advance();
    expect(p.edges("#a33")).toEqual([20]);
  });

  test("in a two-file vector picture, one file bends while the other still shows its start", async () => {
    const p = await changed("red:rim.low+blue:rim.low", "red:rim.high+blue:rim.high", [red, blue], change("bend"), { stack: true });
    expect([p.edges("#a33"), p.edges("#36a")]).toEqual([[20], [30]]);
    await p.advance();
    expect([p.edges("#a33"), p.edges("#36a")]).toEqual([[20], [30]]);
    p.release((text) => !text.includes("#36a"));
    await vi.waitFor(
      () => {
        p.playback.advance(1 / 60);
        expect(p.edges("#a33")).toEqual([80]);
      },
      { timeout: 4000 },
    );
    expect(p.edges("#36a")).toEqual([30]);
  });

  test("an idle speech morph on another group shows its rest while the change's poses are pending, as the first pose does", async () => {
    const p = await changed("panel:rim.low", "panel:rim.high", [panel], `${speech}\n${change("bend", "rim")}`);
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({
      waiting: [
        ["#a33", 20],
        ["#36a", 90],
      ],
      firstPose: [
        ["#a33", 20],
        ["#36a", 90],
      ],
    });
  });

  test("a finished appear morph on another group keeps its end while the change's poses are pending, as the first pose does", async () => {
    const p = await changed("panel:rim.low", "panel:rim.high", [panel], `${appear}\n${change("bend", "rim")}`, { elapsed: 0.5 });
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({
      waiting: [
        ["#a33", 20],
        ["#36a", 90],
      ],
      firstPose: [
        ["#a33", 20],
        ["#36a", 90],
      ],
    });
  });

  test("an authored layered image shows its start layers while its whole-picture files decode", async () => {
    const p = await changed("kit:rim.low", "kit:rim.high", [backing, low, high], `${kit}\n${change("bend", "rim")}`, { decoding: true });
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({
      waiting: [
        ["#696", 15],
        ["#a33", 20],
      ],
      firstPose: [
        ["#696", 15],
        ["#a33", 20],
      ],
    });
  });

  const BACK = ["#696", 15];
  const LOW = ["#a33", 20];
  const SHADE = ["#339", 5];

  test.each([
    { name: "a file is added on top at the end", layers: [["base", "backing"], ["rim.low", "low"], ["rim.high", "high"], ["shine rim.high", "shine"]], start: [BACK, LOW] },
    { name: "a file is added underneath at the end", layers: [["shine rim.high", "shine"], ["base", "backing"], ["rim.low", "low"], ["rim.high", "high"]], start: [BACK, LOW] },
    { name: "a file on top goes away at the end", layers: [["base", "backing"], ["rim.low", "low"], ["rim.high", "high"], ["shade rim.low", "shade"]], start: [BACK, LOW, SHADE] },
    { name: "a file underneath goes away at the end", layers: [["shade rim.low", "shade"], ["base", "backing"], ["rim.low", "low"], ["rim.high", "high"]], start: [SHADE, BACK, LOW] },
    { name: "files below and above give way to one file above", layers: [["shade rim.low", "shade"], ["base", "backing"], ["rim.low", "low"], ["shine rim.high", "shine"]], start: [SHADE, BACK, LOW] },
    { name: "a file shown twice goes away at the end", layers: [["rim.low", "low"], ["base", "backing"], ["shade rim.low", "low"], ["rim.high", "high"]], start: [LOW, BACK, LOW] },
    { name: "two files give way to one", layers: [["rim.low", "low"], ["shade rim.low", "shade"], ["rim.high", "high"]], start: [LOW, SHADE] },
  ] as { name: string; layers: [string, string][]; start: unknown[] }[])("an authored layered image shows only its start layers while its files decode when $name (#3119)", async ({ layers, start }) => {
    const p = await changed("kit:rim.low", "kit:rim.high", [backing, low, high, shine, shade], `${layered(...layers)}\n${change("bend", "rim")}`, { decoding: true });
    expect(p.firstPaths).toEqual(start);
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({ waiting: start, firstPose: start });
  });

  test.each([
    { name: "the same number of files", layers: [["base", "backing"], ["rim.low", "low"], ["rim.high", "high"]], start: [BACK, LOW] },
    { name: "a file added at the end", layers: [["base", "backing"], ["rim.low", "low"], ["rim.high", "high"], ["shine rim.high", "shine"]], start: [BACK, LOW] },
    { name: "one file left at the end", layers: [["shade rim.low", "shade"], ["rim.low", "low"], ["rim.high", "high"]], start: [SHADE, LOW] },
    { name: "one file swapped for another", layers: [["rim.low", "low"], ["rim.high", "high"]], start: [LOW] },
  ] as { name: string; layers: [string, string][]; start: unknown[] }[])("a layered image of raster files with $name shows its start layers while its files decode (#3119)", async ({ layers, start }) => {
    const p = await changed("kit:rim.low", "kit:rim.high", [backing, low, high, shine, shade].map(asRaster), `${layered(...layers)}\n${change("bend", "rim")}`, { decoding: true, plainStart: start.length === 1 });
    await p.advance();
    const waiting = p.paths();
    p.release();
    await vi.waitFor(() => expect(p.layer()?.drawn && p.layer()?.live).toBe(true), { timeout: 4000 });
    expect({ waiting, firstPose: p.paths() }).toEqual({ waiting: start, firstPose: start });
  });

  test("a raster file added over vector files at the end stays hidden while the picture's files decode (#3119)", async () => {
    const p = await changed(
      "kit:rim.low",
      "kit:rim.high",
      [backing, low, high, asRaster(shine)],
      `${layered(["base", "backing"], ["rim.low", "low"], ["rim.high", "high"], ["shine rim.high", "shine"])}\n${change("bend", "rim")}`,
      { decoding: true },
    );
    await p.advance();
    expect(p.paths()).toEqual([BACK, LOW]);
  });

  test("another active layer prepared for the same element does not change where the change starts", async () => {
    const p = await changed("red:rim.low", "red:rim.high", [red, other], change("bend"));
    const hidden = p.mountPrepared();
    try {
      expect(hidden.active()).toBe(true);
      await p.advance();
      expect(p.edges("#a33")).toEqual([20]);
    } finally {
      hidden.remove();
    }
  });
});
