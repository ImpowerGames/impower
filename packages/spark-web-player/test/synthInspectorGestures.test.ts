import "preact/compat";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { SynthEditor } from "../src/synth/SynthInspector";
import { SynthInspector } from "../src/synth/SynthInspector";
import type { SynthPreviewState } from "../src/synth/SynthPreviewController";
import type { DefinitionChange } from "../src/inspector/fieldOperations";

const uri = "file:///main.sd";
const range = { start: { line: 3, character: 0 }, end: { line: 5, character: 3 } };

const state: SynthPreviewState = {
  target: {
    uri,
    version: 1,
    name: "coin",
    parent: "synth",
    range,
    synth: { shape: "triangle", volume: 0.5, phase: 0, envelope: { offset: 0, attack: 0.01, decay: 0.003, sustain: 0.035, release: 0.08, level: 0.5 } },
    fields: {
      envelope: { kind: "table", range: { start: { line: 4, character: 13 }, end: { line: 4, character: 33 } } },
      "envelope.attack": { kind: "literal", value: 0.01, range: { start: { line: 4, character: 24 }, end: { line: 4, character: 29 } } },
    },
  },
  explicit: false,
  muted: false,
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= (() => ({ addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function mount() {
  const editor = {
    beginGesture: vi.fn(),
    draftValues: vi.fn(),
    cancelDraft: vi.fn(),
    commit: vi.fn(async (_change: DefinitionChange) => true),
    restorable: () => undefined,
  } satisfies SynthEditor;
  container = document.createElement("div");
  document.body.append(container);
  act(() => render(h(SynthInspector, { state, editor, onPlay() {}, onBack() {} }), container!));
  const slider = container.querySelector<HTMLInputElement>('[data-synth-field="envelope.attack"] input[type="range"]')!;
  const box = container.querySelector<HTMLInputElement>('[data-synth-field="envelope.attack"] .synth-number')!;
  return { editor, slider, box };
}

const drag = (slider: HTMLInputElement, value: string) => {
  slider.value = value;
  slider.dispatchEvent(new Event("input", { bubbles: true }));
};

it("drafts every slider step and commits only on release", () => {
  const { editor, slider } = mount();
  for (const value of ["0.011", "0.012", "0.013"]) drag(slider, value);
  expect(editor.draftValues.mock.calls.map(([values]) => values)).toEqual([
    { "envelope.attack": 0.011 },
    { "envelope.attack": 0.012 },
    { "envelope.attack": 0.013 },
  ]);
  expect(editor.commit).not.toHaveBeenCalled();
  slider.dispatchEvent(new Event("change", { bubbles: true }));
  expect(editor.commit).toHaveBeenCalledTimes(1);
  expect(editor.commit.mock.calls[0]![0]).toMatchObject({ values: { "envelope.attack": 0.013 } });
});

it("writes nothing for Escape or a release on the starting value", () => {
  const { editor, slider } = mount();
  drag(slider, "0.02");
  slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  slider.dispatchEvent(new Event("change", { bubbles: true }));
  drag(slider, "0.02");
  drag(slider, "0.01");
  slider.dispatchEvent(new Event("change", { bubbles: true }));
  expect(editor.commit).not.toHaveBeenCalled();
  expect(editor.cancelDraft).toHaveBeenCalledTimes(2);
});

it("drops a cancelled pointer's draft and ignores its late change", () => {
  const { editor, slider } = mount();
  drag(slider, "0.02");
  slider.dispatchEvent(new Event("pointercancel", { bubbles: true }));
  expect(editor.cancelDraft).toHaveBeenCalledTimes(1);
  slider.dispatchEvent(new Event("change", { bubbles: true }));
  expect(editor.commit).not.toHaveBeenCalled();
});

it("starts a fresh drag after a cancelled pointer", () => {
  const { editor, slider } = mount();
  drag(slider, "0.02");
  slider.dispatchEvent(new Event("pointercancel", { bubbles: true }));
  slider.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  drag(slider, "0.03");
  slider.dispatchEvent(new Event("change", { bubbles: true }));
  expect(editor.commit).toHaveBeenCalledTimes(1);
  expect(editor.commit.mock.calls[0]![0]).toMatchObject({ values: { "envelope.attack": 0.03 } });
});

it("begins a slider gesture on the press and continues it on the first movement", () => {
  const { editor, slider } = mount();
  slider.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(editor.beginGesture).toHaveBeenCalledWith(["envelope.attack"]);
  drag(slider, "0.02");
  expect(editor.draftValues).toHaveBeenCalledWith({ "envelope.attack": 0.02 }, false);
});

it("closes a slider press released without movement, so the next keyboard step begins afresh", () => {
  const { editor, slider } = mount();
  slider.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  slider.dispatchEvent(new Event("pointerup", { bubbles: true }));
  drag(slider, "0.011");
  expect(editor.draftValues).toHaveBeenCalledWith({ "envelope.attack": 0.011 }, true);
});

it("commits a typed value once when the box changes, not while typing", () => {
  const { editor, box } = mount();
  box.value = "0.0";
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.value = "0.03";
  box.dispatchEvent(new Event("input", { bubbles: true }));
  expect(editor.commit).not.toHaveBeenCalled();
  box.dispatchEvent(new Event("change", { bubbles: true }));
  expect(editor.commit).toHaveBeenCalledTimes(1);
  expect(editor.commit.mock.calls[0]![0]).toMatchObject({ values: { "envelope.attack": 0.03 } });
});
