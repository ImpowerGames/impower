import { createMorphHost } from "@impower/sparkdown/src/morph/hosts";
import { serializeMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { blink } from "@impower/sparkdown/test/morph/fixtures";
import NOVA from "../../../../../.agents/skills/drive-vscode-web/fixtures/pacing/project/assets/nova.svg";
import type { MorphLayer } from "../../../src/app/morph/MorphPlayback";
import { MorphPlayback } from "../../../src/app/morph/MorphPlayback";
import { MeasureFrame } from "../../../src/app/utils/replicate";
import { bootPlayer } from "./playerBoot";

let beatNumber = 0;

const FRAME = "position: relative; width: 640px; height: 360px; overflow: clip;";

const CSS = `
body { margin: 0; }
.rig, .backdrop { position: absolute; inset: 0; }
.portrait { position: absolute; left: 200px; top: 20px; width: 25%; aspect-ratio: 4 / 5; }
.box { position: absolute; left: 0; right: 0; bottom: 0; }
.words { font: 20px/24px monospace; white-space: pre; }
.bubble { position: absolute; left: 10px; top: 10px; width: 120px; }
.flow { position: relative; width: 300px; }
.after { position: relative; height: 80px; width: 100px; }
.framed { position: absolute; left: 0; top: 0; right: 0; bottom: 0; }
.image, .mask { position: absolute; inset: 0; }
.instance { display: block; position: absolute; inset: 0; background-size: 100% 100%; background-repeat: no-repeat; }
`;

type Placed = "portrait" | "backdrop" | "bubble" | "after";

const INSTANT = { $type: "animation", $name: "show", keyframes: [], timing: { delay: 0, duration: 0 } };

const loop = { duration: 0.2, delay: 0, easing: "linear", iterations: "infinite", direction: "normal", iteration_delay_min: 30, iteration_delay_max: 30 };

let id = 0;

const request = (method: string, params: unknown) => ({ jsonrpc: "2.0", id: `probe-${++id}`, method, params });

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function stage(placed: Placed, css = "") {
  const { game, ui } = await bootPlayer("scene start\n  Nothing yet.\nend\n", CSS, FRAME);
  const overlay = document.getElementById("game-ui") as HTMLElement;
  const module = game.module.ui;
  const playback = MorphPlayback.for(overlay);
  const rasters: { width: number; height: number }[] = [];
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => ({ recipes: { blink: serializeMorphRecipe(blink({ blend: "cut", clips: [] })) }, variants: {} }),
      readSource: async () => ({ text: NOVA }),
    }),
    loadPicture: async (src) => ({ image: { src } as never, width: 160, height: 200, vector: { text: NOVA, viewBox: true, src } as never }),
    rasterizeSvgLayer: async (_source, _natural, width, height) => {
      rasters.push({ width, height });
      return { image: document.createElement("canvas"), release: () => {} } as never;
    },
  });
  ui.app.previewing = true;
  const create = (parent: string | null, element: string, name: string, type = "div", extra: object = {}) =>
    ui.onReceiveRequest(request("ui/create", { parent, element, type, name, breakpoints: {}, ...extra }));
  const picture = async (parent: string) => {
    await create(parent, `${parent}-image`, "image");
    await create(parent, `${parent}-mask`, "mask");
  };
  await create(null, "rig", "rig");
  if (css) await create("rig", "sheet", "author", "style", { content: css });
  await create("rig", "backdrop", "backdrop");
  await picture("backdrop");
  if (placed === "portrait") {
    await create("rig", "portrait", "portrait");
    await picture("portrait");
  }
  await create("rig", "box", placed === "bubble" ? "bubble" : "box");
  if (placed === "bubble") {
    await create("box", "framed", "framed");
    await picture("framed");
  }
  await create("box", "words", "words");
  await create("words", "words-text", "text");
  if (placed === "after") {
    await create("rig", "flow", "flow");
    await create("flow", "caption", "caption words");
    await create("caption", "caption-text", "text");
    await create("flow", "after", "after");
    await picture("after");
  }
  const target = placed === "bubble" ? "framed" : placed;
  const words = placed === "after" ? "caption" : "words";
  const work = { copies: 0, writes: 0, animations: 0, beats: 0 };
  const replicate = MeasureFrame.prototype.replicate;
  MeasureFrame.prototype.replicate = function (...args) {
    work.copies += 1;
    return replicate.apply(this, args);
  };
  const writeImage = ui.writeImage;
  ui.writeImage = (...args: unknown[]) => {
    if ((args[1] as { content?: unknown }[]).some(({ content }) => content) && args[4] !== "same") work.writes += 1;
    return writeImage.apply(ui, args);
  };
  const getAnimations = Element.prototype.getAnimations;
  Element.prototype.getAnimations = function (...args) {
    if (this.classList.contains("instance")) work.animations += 1;
    return getAnimations.apply(this, args);
  };
  const shown: { box: [number, number]; text: string; drawn: boolean; asked: number }[] = [];
  const applyBatch = ui.applyBatch;
  ui.applyBatch = (...args: unknown[]) => {
    const result = applyBatch.apply(ui, args);
    work.beats += 1;
    const span = ui.getElement(`${target}-image`)?.querySelector(":scope > .instance") as HTMLElement | null | undefined;
    const layer = layerOf();
    shown.push({
      box: [span?.offsetWidth ?? 0, span?.offsetHeight ?? 0],
      text: ui.getElement(`${words}-text`)!.textContent ?? "",
      drawn: layer?.drawn ?? false,
      asked: rasters.length,
    });
    return result;
  };
  const layerOf = (name: string = target) =>
    (ui.getElement(`${name}-image`)?.querySelector(":scope > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null)?.__sdMorph;
  const show = (name: string = target, look = "nova", animation: object = INSTANT) =>
    request("ui/write-image", {
      target: name,
      elements: [name],
      instant: true,
      instructions: [
        {
          control: "show",
          content: {
            background: `url("/${look}.svg")`,
            imageNames: look,
            srcs: [`/${look}.svg`],
            pictures: [{ layer: 0, span: 1, name: look, vector: true, files: [{ src: `/${look}.svg`, name: `${look}.svg` }] }],
            morph: {
              plays: [{ layer: 0, ref: { morphs: ["blink"], key: look, image: look, selection: "{}", groups: ["eyes"] }, morph: "blink", owner: look, timing: loop, definition: "d" }],
              epoch: module._morphEpoch,
            },
            enterAnimations: [animation],
            previousHideAnimations: [{ ...INSTANT, $name: "hide" }],
          },
        },
      ],
    });
  const update = (element: string, style: object, attributes?: object) =>
    request("ui/update", { element, style, ...(attributes ? { attributes } : {}), breakpoints: {} });
  const writeText = (text: string, element = words) =>
    request("ui/write-text", { target: element.split(" ")[0], elements: [element], instant: true, instructions: text ? [{ control: "show", text }] : [] });
  const beat = async (messages: unknown[], params: object = {}) => {
    const before = work.beats;
    ui.onReceiveNotification({ jsonrpc: "2.0", method: "ui/batch", params: { beat: ++beatNumber, messages, ...params } });
    for (let i = 0; i < 400 && work.beats === before; i++) await settle(5);
    await settle(60);
  };
  const line = (text: string, ...others: unknown[]) =>
    beat(
      [
        { jsonrpc: "2.0", method: "ui/reconcile-begin", params: { content: true } },
        update(target, { display: "none" }),
        request("ui/write-image", { target, elements: [target], instant: true, instructions: [] }),
        show("backdrop"),
        request("ui/write-image", { target: "rig", elements: ["rig"], instant: true, instructions: [{ control: "animate", targetAnimations: [{ ...INSTANT, $name: "shake", keyframes: [{ transform: "translate(1px, 1px)" }, { transform: "rotate(1deg)" }] }] }] }),
        update(target, { display: "none" }, { text: null }),
        writeText("", target),
        update(words, { display: null }, { text }),
        writeText(text),
        ...others,
        update(target, { display: null }),
        show(),
      ],
      { sweep: true },
    );
  await beat([show("backdrop"), show(), writeText("first"), update(words, {}, { text: "first" }), update(target, {})]);
  await settle(200);
  const measured = async (run: () => Promise<unknown>) => {
    const before = { ...work };
    const asked = rasters.length;
    const layer = layerOf();
    const from = shown.length;
    await run();
    const now = { copies: work.copies - before.copies, writes: work.writes - before.writes, animations: work.animations - before.animations };
    const kept = layerOf() === layer;
    const at = shown.slice(from);
    await settle(100);
    return { ...now, kept, shown: at.map(({ box, text, drawn }) => ({ box, text, drawn })), asked: rasters.slice(asked).map(({ width, height }) => [width, height]), late: rasters.length - (at.at(-1)?.asked ?? asked) };
  };
  const dispose = () => {
    ui.onDispose();
    MeasureFrame.prototype.replicate = replicate;
    Element.prototype.getAnimations = getAnimations;
  };
  return { module, ui, line, beat, show, update, writeText, measured, layerOf, dispose, work };
}

async function textEdits({ placed, css }: { placed: Placed; css?: string }) {
  const t = await stage(placed, css);
  await t.line("zero");
  try {
    return await t.measured(async () => {
      for (const text of ["one", "one two", "one\ntwo", "one"]) {
        t.module._morphEpoch += 1;
        await t.line(text);
      }
    });
  } finally {
    t.dispose();
  }
}

async function changes(kind: "style" | "picture" | "scale" | "animation" | "holder" | "width" | "anchor" | "sweep") {
  const t = await stage(kind === "sweep" ? "after" : "portrait");
  await t.line("zero");
  if (kind === "sweep") {
    const unnamed = t.ui.getElement("caption") as HTMLElement & { __sdId?: string };
    t.ui._elements.delete(unnamed.__sdId);
    delete unnamed.__sdId;
  }
  try {
    return await t.measured(() => {
      if (kind === "style") return t.line("one", t.update("portrait", { width: "320px" }));
      if (kind === "holder") return t.beat([t.update("rig", { right: "-640px" }), t.writeText("one")]);
      if (kind === "anchor") return t.line("one", t.update("words", { anchor_name: "--words" }));
      if (kind === "sweep") return t.beat([{ jsonrpc: "2.0", method: "ui/reconcile-begin", params: { content: true } }, t.show("backdrop"), t.show()], { sweep: true });
      if (kind === "picture") return t.beat([t.writeText("one"), t.show("portrait", "other")]);
      if (kind === "animation") return t.beat([t.writeText("one"), t.show("portrait", "nova", { ...INSTANT, keyframes: [{ opacity: 0 }, { opacity: 1 }], timing: { delay: 0, duration: 0.02 } })]);
      return t.beat([
        t.writeText("one"),
        request("ui/write-image", {
          target: "portrait",
          elements: ["portrait"],
          instructions: [{ control: "animate", targetAnimations: [{ ...INSTANT, $name: "grow", keyframes: kind === "width" ? [{ width: "25%" }, { width: "50%" }] : [{ scale: "1" }, { scale: "2" }], timing: { delay: 0, duration: 0.05 } }] }],
        }),
      ]);
    });
  } finally {
    t.dispose();
  }
}

async function epochs(direct: boolean) {
  const t = await stage("portrait");
  await t.line("zero");
  const seen: { step: string; epoch: number; keys: string[]; same: boolean; writes: number }[] = [];
  const occurrence = () => (t.layerOf() as unknown as { images: { plays: { occurrence?: object }[] }[] }).images[0]!.plays[0]!.occurrence;
  try {
    for (const step of ["none", "onLoad", "onRestart", "onReset"]) {
      const before = occurrence();
      const layer = t.layerOf();
      if (step !== "none") await t.module[step]();
      const result = await t.measured(() => (direct ? t.ui.onReceiveRequest(t.show()) : t.line(`after ${step}`)));
      if (t.layerOf() !== layer) throw new Error(`${step} replaced the picture`);
      seen.push({ step, epoch: t.module._morphEpoch, keys: t.layerOf()!.occurrenceKeys.map((key) => key.split("|").at(-1)!), same: occurrence() === before, writes: result.writes });
    }
    return seen;
  } finally {
    t.dispose();
  }
}

async function repeatedAnimation() {
  const t = await stage("portrait");
  const occurrence = () => (t.layerOf() as unknown as { images: { plays: { occurrence?: object }[] }[] }).images[0]!.plays[0]!.occurrence;
  try {
    await t.module.onReset();
    await t.line("zero");
    const before = occurrence();
    const animate = () =>
      t.ui.onReceiveRequest(
        request("ui/write-image", {
          target: "portrait",
          elements: ["portrait"],
          instructions: [{ control: "animate", targetAnimations: [{ ...INSTANT, $name: "shake", keyframes: [{ transform: "translate(1px, 1px)" }] }] }],
        }),
      );
    await animate();
    await animate();
    return { same: occurrence() === before, epoch: t.module._morphEpoch, keys: t.layerOf()!.occurrenceKeys.map((key) => key.split("|").at(-1)!) };
  } finally {
    t.dispose();
  }
}

Object.assign(window, { unchangedPictures: { textEdits, changes, epochs, repeatedAnimation } });
