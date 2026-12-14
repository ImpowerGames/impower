import "preact/compat";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { setField, type DefinitionChange } from "../src/inspector/fieldOperations";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";
import { SynthInspector, type SynthEditor } from "../src/synth/SynthInspector";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { repeatInterval } from "../src/synth/syllableCadence";
import { columnExtrema, FULL_WINDOW, panWindow, zoomWindow } from "../src/synth/trackView";
import { setup, uri } from "./synthFieldHarness";

const range = { start: { line: 3, character: 0 }, end: { line: 7, character: 3 } };
const samples = new Float32Array(4800).map((_, index) => Math.sin(index / 10));
const audio: RenderSynthResult = {
  samples,
  sampleRate: 48_000,
  envelope: Array.from({ length: 2048 }, (_, index) => 1 - index / 2047),
  pitch: Array.from({ length: 2048 }, (_, index) => 440 * 2 ** (index / 2047)),
};
const cadence = { letter_pause: 0.025, min_syllable_length: 3 };
const voice = { offset: 0, attack: 0.01, decay: 0.003, sustain: 0.035, release: 0.007, level: 0.5 };

const stateFor = (name = "coin", version = 1, overrides: Partial<SynthPreviewState> = {}): SynthPreviewState => ({
  target: {
    uri,
    version,
    name,
    parent: "synth",
    range,
    declarationId: name === "coin" ? 1 : 2,
    cadence,
    synth: { shape: "triangle", volume: 0.5, phase: 0, envelope: voice, pitch: { frequency: 261.63 } },
    fields: {
      pitch: { kind: "table", range: { start: { line: 4, character: 10 }, end: { line: 4, character: 33 } } },
      "pitch.frequency": { kind: "literal", value: 261.63, range: { start: { line: 4, character: 24 }, end: { line: 4, character: 30 } } },
    },
  },
  audio,
  explicit: false,
  muted: false,
  ...overrides,
});

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= (() => ({ addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
  HTMLElement.prototype.getClientRects = function () {
    return [{ width: 1, height: 1 }] as unknown as DOMRectList;
  };
});

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) act(() => render(null, container!));
  container?.remove();
  container = undefined;
  vi.useRealTimers();
});

function pointer(type: string, init: { id?: number; x?: number; y?: number; buttons?: number; kind?: string } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, button: 0, buttons: init.buttons ?? 1, clientX: init.x ?? 0, clientY: init.y ?? 0 });
  Object.defineProperties(event, {
    pointerId: { value: init.id ?? 1 },
    isPrimary: { value: true },
    pointerType: { value: init.kind ?? "mouse" },
  });
  return event;
}

function mount(state = stateFor()) {
  const editor = {
    beginGesture: vi.fn(),
    draftValues: vi.fn(),
    cancelDraft: vi.fn(),
    commit: vi.fn(async (_change: DefinitionChange) => true),
    restorable: () => undefined,
  } satisfies SynthEditor;
  const onPlay = vi.fn();
  const onTryNote = vi.fn();
  const show = (next: SynthPreviewState) => {
    act(() => render(h(SynthInspector, { state: next, editor, onPlay, onBack() {}, onTryNote, onPrepareNote() {} }), container!));
  };
  container = document.createElement("div");
  document.body.append(container);
  show(state);
  const query = <T extends Element = HTMLElement>(selector: string) => container!.querySelector<T>(selector)!;
  const click = (label: string) => act(() => { query<HTMLButtonElement>(`[aria-label="${label}"]`).click(); });
  const times = () => Array.from(query(".synth-time-axis").children).filter((child) => child.tagName === "SPAN").map((span) => span.textContent);
  return { editor, onPlay, onTryNote, show, query, click, times };
}

describe("Wave, Volume and Pitch over one time window", () => {
  it("zooms around an anchor and pans to both bounds without leaving them", () => {
    const zoomed = zoomWindow(FULL_WINDOW, 4, 0.1);
    expect(zoomed.start).toBeCloseTo(0.075);
    expect(zoomed.end).toBeCloseTo(0.325);
    expect(panWindow(zoomed, -10)).toEqual({ start: 0, end: 0.25 });
    expect(panWindow(zoomed, 10)).toEqual({ start: 0.75, end: 1 });
    expect(zoomWindow(zoomed, 1 / 8)).toEqual(FULL_WINDOW);
  });

  it("keeps a one-sample transient in the column that covers it", () => {
    const spike = new Float32Array(1001);
    spike[503] = 1;
    const { high } = columnExtrema(spike, FULL_WINDOW, 10);
    expect(Array.from(high).map((value) => value > 0.5)).toEqual([false, false, false, false, false, true, false, false, false, false]);
    const { high: inside } = columnExtrema(spike, { start: 0.5, end: 0.51 }, 10);
    expect(inside.some((value) => value === 1)).toBe(true);
  });

  it("keeps the positive pitch of a column whose frequency modulation dips below 0 Hz", () => {
    const pitch = Float32Array.from({ length: 2048 }, (_, index) => (index % 2 ? 231 : -9));
    const { low, high } = columnExtrema(pitch, FULL_WINDOW, 10, true);
    expect(Array.from(low)).toEqual(Array(10).fill(231));
    expect(Array.from(high)).toEqual(Array(10).fill(231));
    expect(Array.from(columnExtrema(Float32Array.of(0, 0, 0), FULL_WINDOW, 2, true).high).every(Number.isNaN)).toBe(true);
  });

  it("labels three tracks that share the zoom, pans to each bound, keeps the zoom across an edit and resets it for another synth", () => {
    const { query, click, times, show, editor } = mount();
    const rows = Array.from(container!.querySelectorAll(".synth-track"));
    expect(rows.map((row) => row.querySelector(".synth-track-label > span")?.textContent)).toEqual(["Wave", "Volume", "Pitch"]);
    expect(rows.every((row) => row.querySelector("canvas"))).toBe(true);
    expect(times()).toEqual(["0 ms", "100 ms"]);
    click("Zoom in");
    click("Zoom in");
    expect(query("output").textContent).toBe("4×");
    expect(times()).toEqual(["37.5 ms", "62.5 ms"]);
    while (!query<HTMLButtonElement>('[aria-label="Pan later"]').disabled) click("Pan later");
    expect(times()).toEqual(["75 ms", "100 ms"]);
    while (!query<HTMLButtonElement>('[aria-label="Pan earlier"]').disabled) click("Pan earlier");
    expect(times()).toEqual(["0 ms", "25 ms"]);
    show(stateFor("coin", 2));
    expect(query("output").textContent).toBe("4×");
    show(stateFor("bell", 1));
    expect(query("output").textContent).toBe("1×");
    expect(editor.commit).not.toHaveBeenCalled();
  });

  it("shows a closed hand from press until release, cancellation or lost capture", () => {
    const { query, click } = mount();
    const figure = query(".synth-tracks");
    const plots = query(".synth-track-plots");
    const plot = query(".synth-track-plot");
    act(() => { plot.dispatchEvent(pointer("pointerdown")); });
    expect(figure.hasAttribute("data-panning")).toBe(false);
    click("Zoom in");
    expect(figure.hasAttribute("data-zoomed")).toBe(true);
    for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) {
      act(() => { plot.dispatchEvent(pointer("pointerdown", { x: 50 })); });
      expect(figure.hasAttribute("data-panning")).toBe(true);
      act(() => { plots.dispatchEvent(pointer(end, { x: 50 })); });
      expect(figure.hasAttribute("data-panning")).toBe(false);
    }
    act(() => { query(".synth-track-label").dispatchEvent(pointer("pointerdown", { x: 10 })); });
    expect(figure.hasAttribute("data-panning")).toBe(false);
  });

  it("drops a pan held across a switch to another synth", () => {
    const { query, click, show, times } = mount();
    click("Zoom in");
    act(() => { query(".synth-track-plot").dispatchEvent(pointer("pointerdown", { x: 50 })); });
    expect(query(".synth-tracks").hasAttribute("data-panning")).toBe(true);
    show(stateFor("bell", 1));
    expect(query(".synth-tracks").hasAttribute("data-panning")).toBe(false);
    act(() => { query(".synth-track-plots").dispatchEvent(pointer("pointermove", { x: 10 })); });
    expect(query("output").textContent).toBe("1×");
    expect(times()).toEqual(["0 ms", "100 ms"]);
  });

  it("anchors the wheel, drag and pinch on the plot column, not the label gutter", () => {
    const { query, times, click } = mount();
    const plots = query(".synth-track-plots");
    const plot = query(".synth-track-plot");
    const box = (left: number, width: number) => () => ({ left, width, top: 0, height: 30, right: left + width, bottom: 30, x: left, y: 0, toJSON() {} }) as DOMRect;
    plots.getBoundingClientRect = box(0, 400);
    for (const element of container!.querySelectorAll<HTMLElement>(".synth-track-plot")) element.getBoundingClientRect = box(100, 300);
    act(() => { plots.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -240, deltaMode: 0, clientX: 100 })); });
    expect(query("output").textContent).toBe("2×");
    expect(times()).toEqual(["0 ms", "50 ms"]);
    act(() => { plots.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -15, deltaMode: 1, clientX: 400 })); });
    expect(query("output").textContent).toBe("4×");
    expect(times()).toEqual(["25 ms", "50 ms"]);
    act(() => { plot.dispatchEvent(pointer("pointerdown", { x: 250 })); });
    act(() => { plots.dispatchEvent(pointer("pointermove", { x: 175 })); });
    act(() => { plots.dispatchEvent(pointer("pointerup", { x: 175, buttons: 0 })); });
    expect(times()).toEqual(["31.3 ms", "56.3 ms"]);
    while (!query<HTMLButtonElement>('[aria-label="Zoom out"]').disabled) click("Zoom out");
    act(() => { plot.dispatchEvent(pointer("pointerdown", { id: 1, x: 250, kind: "touch" })); });
    act(() => { plot.dispatchEvent(pointer("pointerdown", { id: 2, x: 250, y: 20, kind: "touch" })); });
    act(() => { plots.dispatchEvent(pointer("pointermove", { id: 2, x: 290, y: 20, kind: "touch" })); });
    expect(query("output").textContent).toBe("2.2×");
    act(() => { plots.dispatchEvent(pointer("pointermove", { id: 2, x: 250, y: 60, kind: "touch" })); });
    expect(query("output").textContent).toBe("3×");
  });
});

describe("Try a note", () => {
  it("sounds a key on press, once per newly entered key while gliding, and writes nothing", () => {
    const { query, onTryNote, editor } = mount();
    const keys = query('[role="group"][aria-label="Try a note"]');
    expect(keys.querySelectorAll("button[data-midi]")).toHaveLength(24);
    const key = (name: string) => query<HTMLButtonElement>(`button[aria-label="${name}"]`);
    const at = new Map<number, Element>([[1, key("C4")], [2, key("C♯4")], [3, key("D4")]]);
    document.elementFromPoint = ((x: number) => at.get(x) ?? null) as typeof document.elementFromPoint;
    act(() => { key("C4").dispatchEvent(pointer("pointerdown", { x: 1 })); });
    expect(onTryNote.mock.calls.map(([hz]) => hz)).toEqual([261.63]);
    for (const x of [1, 2, 2, 3, 3, 2, 2, 1]) act(() => { keys.dispatchEvent(pointer("pointermove", { x })); });
    expect(onTryNote.mock.calls.map(([hz]) => hz)).toEqual([261.63, 277.18, 293.66, 277.18, 261.63]);
    act(() => { keys.dispatchEvent(pointer("pointerup", { x: 1, buttons: 0 })); });
    act(() => { keys.dispatchEvent(pointer("pointermove", { x: 2, buttons: 0 })); });
    expect(onTryNote).toHaveBeenCalledTimes(5);
    expect(keys.querySelector("[data-held]")).toBeNull();
    expect(editor.commit).not.toHaveBeenCalled();
  });

  it("offers the tried note as the base pitch only when it differs, and writes it once when asked", () => {
    const { query, editor } = mount();
    const readout = query(".synth-base-readout");
    const action = query<HTMLButtonElement>(".synth-base-action");
    expect(readout.textContent).toBe("Base pitch C4");
    expect(readout.hasAttribute("data-shown")).toBe(true);
    expect(action.hasAttribute("data-shown")).toBe(false);
    act(() => { query("button[aria-label='C4']").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(action.hasAttribute("data-shown")).toBe(false);
    act(() => { query("button[aria-label='C♯4']").dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })); });
    act(() => { query("button[aria-label='C♯4']").dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true })); });
    expect(action.hasAttribute("data-shown")).toBe(true);
    expect(action.textContent).toBe("Use C♯4 as base pitch");
    act(() => { action.click(); });
    expect(editor.commit).toHaveBeenCalledTimes(1);
    expect(editor.commit.mock.calls[0]![0]).toEqual(setField("pitch.frequency", 277.18));
  });

  it("keeps the base-pitch action unavailable for a calculated frequency and names its line", () => {
    const state = stateFor();
    state.target.fields!["pitch.frequency"] = { kind: "expression", range: { start: { line: 4, character: 24 }, end: { line: 4, character: 33 } } } as never;
    const { query } = mount(state);
    act(() => { query("button[aria-label='D4']").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const action = query<HTMLButtonElement>(".synth-base-action");
    expect(action.disabled).toBe(true);
    expect(action.title).toBe("Calculated on line 5. Edit it in the script.");
  });

  it("neither sounds nor highlights a key pressed from the keyboard while inspector audio is muted", () => {
    const { query, onTryNote } = mount(stateFor("coin", 1, { muted: true }));
    act(() => { query("button[aria-label='C4']").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onTryNote).not.toHaveBeenCalled();
    expect(container!.querySelector(".synth-keys [data-held]")).toBeNull();
  });

  it("moves the two-octave range with its arrows and keeps the base note marked", () => {
    const { query, click } = mount();
    const range = query(".synth-piano-range > span");
    expect(range.textContent).toBe("C4–B5");
    expect(query("button[data-base]").getAttribute("aria-label")).toBe("C4");
    click("Higher keyboard octave");
    expect(range.textContent).toBe("C5–B6");
    expect(container!.querySelector("button[data-base]")).toBeNull();
  });
});

describe("hold Play to repeat at the dialogue syllable spacing", () => {
  it("spaces a short voice beep 75 ms apart and a long envelope by its rounded letters", () => {
    expect(repeatInterval({ envelope: voice }, cadence)).toBeCloseTo(75);
    expect(repeatInterval({ envelope: { attack: 0.01, release: 0.3 } }, cadence)).toBeCloseTo(300);
  });

  it("plays at once, repeats after the hold threshold and stops at release, blur, mute or a target switch", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const { query, onPlay, show } = mount();
    const play = query<HTMLButtonElement>(".synth-play");
    act(() => { play.dispatchEvent(pointer("pointerdown")); });
    expect(onPlay).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(299); });
    expect(onPlay).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(onPlay).toHaveBeenCalledTimes(2);
    act(() => { vi.advanceTimersByTime(150); });
    expect(onPlay).toHaveBeenCalledTimes(4);
    act(() => { play.dispatchEvent(pointer("pointerup", { buttons: 0 })); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(4);
    act(() => { play.dispatchEvent(pointer("click")); });
    expect(onPlay).toHaveBeenCalledTimes(4);

    act(() => { play.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })); });
    act(() => { play.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, repeat: true })); });
    expect(onPlay).toHaveBeenCalledTimes(5);
    act(() => { vi.advanceTimersByTime(375); });
    expect(onPlay).toHaveBeenCalledTimes(7);
    act(() => { window.dispatchEvent(new Event("blur")); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(7);

    act(() => { play.dispatchEvent(pointer("pointerdown")); });
    show(stateFor("coin", 1, { muted: true }));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(8);

    show(stateFor());
    act(() => { play.dispatchEvent(pointer("pointerdown")); });
    show(stateFor("bell", 1));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(9);
  });

  it("stops a held Play at Escape", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const { query, onPlay } = mount();
    const play = query<HTMLButtonElement>(".synth-play");
    play.getBoundingClientRect = () => ({ left: 0, top: 0, right: 40, bottom: 20, width: 40, height: 20, x: 0, y: 0 }) as DOMRect;

    act(() => { play.dispatchEvent(pointer("pointerdown", { x: 10, y: 10 })); });
    act(() => { vi.advanceTimersByTime(425); });
    expect(onPlay).toHaveBeenCalledTimes(3);
    act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(3);
    expect(play.dataset["held"]).toBeUndefined();
  });

  it("stops a held Play when the held pointer leaves the button", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const { query, onPlay } = mount();
    const play = query<HTMLButtonElement>(".synth-play");
    play.getBoundingClientRect = () => ({ left: 0, top: 0, right: 40, bottom: 20, width: 40, height: 20, x: 0, y: 0 }) as DOMRect;

    act(() => { play.dispatchEvent(pointer("pointerdown", { x: 10, y: 10 })); });
    act(() => { play.dispatchEvent(pointer("pointermove", { x: 30, y: 15 })); });
    act(() => { vi.advanceTimersByTime(425); });
    expect(onPlay).toHaveBeenCalledTimes(3);
    act(() => { play.dispatchEvent(pointer("pointermove", { x: 340, y: 15 })); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(3);
    expect(play.dataset["held"]).toBeUndefined();
  });
});

describe("the preview controller for tried notes", () => {
  it("fades a replaced note out over 5 ms, retries a note whose render failed and survives a source that cannot stop", async () => {
    const ramps: number[][] = [];
    const stops: unknown[][] = [];
    let broken = false;
    const context = {
      state: "running",
      sampleRate: 48_000,
      currentTime: 2,
      resume: async () => {},
      createBuffer: () => ({ copyToChannel() {} }),
      createBufferSource: () => ({
        context,
        start() {},
        stop: (...args: unknown[]) => {
          if (broken) throw new Error("InvalidStateError");
          stops.push(args);
        },
        connect: () => ({ connect() {} }),
        disconnect() {},
      }),
      createGain: () => ({
        gain: {
          value: 0.5,
          cancelScheduledValues() {},
          setValueAtTime() {},
          linearRampToValueAtTime: (value: number, at: number) => {
            if (broken) throw new Error("InvalidStateError");
            ramps.push([value, at]);
          },
        },
        disconnect() {},
      }),
      destination: {},
    };
    const failing = new Set([277.18]);
    const rendered: number[] = [];
    const controller = new SynthPreviewController({
      lookup: async () => ({ uri, version: 1, name: "coin", parent: "synth", declarationId: 1, range, synth: { envelope: voice, pitch: { frequency: 440 } } }),
      eligible: () => true,
      render: async (synth, sampleRate) => {
        const frequency = synth.pitch.frequency;
        rendered.push(frequency);
        if (failing.delete(frequency)) throw new Error("worker hiccup");
        return { samples: Float32Array.of(0, 1), sampleRate, envelope: [0, 1], pitch: [frequency, frequency] };
      },
      context: () => context as unknown as AudioContext,
      sampleRate: () => 48_000,
      change() {},
    });
    await controller.select({ uri, line: 4 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await controller.playNote(277.18)).toBe(false);
    expect(await controller.playNote(277.18)).toBe(true);
    expect(rendered.filter((frequency) => frequency === 277.18)).toHaveLength(2);
    expect(await controller.playNote(293.66)).toBe(true);
    expect(ramps).toEqual([[0, 2.005]]);
    expect(stops).toEqual([[2.005]]);
    broken = true;
    expect(await controller.playNote(311.13)).toBe(true);
    warn.mockRestore();
  });

  it("renders the tried pitch, plays it without touching the source, and replaces a rapid retrigger", async () => {
    const { controller, render: renderSynth, played, applied, stop, state } = setup();
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.audio).toBeDefined());
    expect(state()?.target.cadence).toEqual(cadence);
    renderSynth.mockClear();
    expect(await controller.playNote(277.18)).toBe(true);
    expect((renderSynth.mock.calls[0]![0] as Synth).pitch.frequency).toBe(277.18);
    expect(await controller.playNote(293.66)).toBe(true);
    expect(played).toHaveLength(2);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(applied).toHaveLength(0);
    controller.setAudio(false);
    expect(await controller.playNote(261.63)).toBe(false);
    expect(played).toHaveLength(2);
  });

  it("writes an explicit base pitch as one edit", async () => {
    const { controller, applied, text } = setup();
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("pitch.frequency", 277.18))).toBe(true);
    expect(applied).toHaveLength(1);
    expect(text()).toContain("pitch = { frequency = 277.18 }");
  });
});
