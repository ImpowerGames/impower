import "preact/compat";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import type { SynthEditor } from "../src/synth/SynthInspector";
import { SynthInspector } from "../src/synth/SynthInspector";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { coded, messageText, reportText } from "../../sparkdown/test/reportText";

const uri = "file:///main.sd";
const range = { start: { line: 0, character: 0 }, end: { line: 6, character: 3 } };
const audio: RenderSynthResult = {
  samples: Float32Array.of(0, 0.25, -0.25, 0),
  sampleRate: 48_000,
  envelope: [0, 1, 1, 0],
  pitch: [440, 440],
};

const declaration = { uri, name: "bell", parent: "synth", range };
const ready = (version: number): SynthPreviewState => ({
  target: {
    ...declaration,
    version,
    synth: { shape: "sine", volume: 0.4, phase: 0, delay: { on: true, length: 0.19, strength: 0.32, feedback: 0.17 } },
    fields: {
      volume: { kind: "literal", value: 0.4, range: { start: { line: 2, character: 11 }, end: { line: 2, character: 14 } } },
    },
  },
  audio,
  explicit: false,
  muted: false,
});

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

const editor: SynthEditor = {
  beginGesture() {},
  draftValues() {},
  cancelDraft() {},
  commit: async () => true,
  restorable: () => undefined,
};

function show(state: SynthPreviewState) {
  if (!container) {
    container = document.createElement("div");
    document.body.append(container);
  }
  act(() => render(h(SynthInspector, { state, editor, onPlay() {}, onBack() {} }), container!));
  const groups = Array.from(container.querySelectorAll<HTMLElement>("[data-synth-group]"));
  const wave = container.querySelector(".synth-wave")!;
  return {
    groups,
    wave: Array.from(wave.children, (child) => child.className || child.tagName),
    canvas: wave.querySelector("canvas"),
    status: wave.querySelector('[role="status"]')?.textContent ?? null,
    volume: container.querySelector<HTMLInputElement>('[data-synth-field="volume"] .synth-number')!,
  };
}

describe("synth inspector while its definition is edited", () => {
  it("keeps the cards, the waveform and the wave box in place through a recompile and an invalid edit", () => {
    const before = show(ready(1));
    expect(before.groups).toHaveLength(17);
    expect(before.canvas).not.toBeNull();
    expect(before.volume.disabled).toBe(false);

    const invalidated = show({ ...ready(1), audio: undefined });
    expect(invalidated.groups).toEqual(before.groups);
    expect(invalidated.canvas).not.toBeNull();
    expect(invalidated.wave).toEqual(before.wave);

    const pending = show({ target: { ...declaration, version: 2 }, explicit: false, muted: false });
    expect(pending.groups).toEqual(before.groups);
    expect(pending.groups.every((group, index) => group.isConnected && group === before.groups[index])).toBe(true);
    expect(pending.canvas).not.toBeNull();
    expect(pending.wave).toEqual(before.wave);
    expect(pending.volume.value).toBe("40");
    expect(pending.volume.disabled).toBe(true);

    const message = "Expected identifier when parsing expression, got 'pitch'";
    const invalid = show({ target: { ...declaration, version: 3, diagnostic: message }, message, explicit: false, muted: false });
    expect(invalid.groups).toEqual(before.groups);
    expect(invalid.wave).toEqual(before.wave);
    expect(invalid.canvas).not.toBeNull();
    expect(invalid.status).toBe(message);
    expect(invalid.volume.disabled).toBe(true);

    const after = show(ready(4));
    expect(after.groups).toEqual(before.groups);
    expect(after.volume.disabled).toBe(false);
    expect(after.status).toBe("");
  });

  it("disables Play for a held draft an edit made stale, even with the new version's base audio", () => {
    const base = ready(2);
    const draft = { values: { volume: 0.7 }, synth: { ...base.target.synth, volume: 0.7 }, committed: false };
    show({ ...base, draft: { ...draft, audio, stale: false } });
    const play = () => Array.from(container!.querySelectorAll("button")).find((button) => button.textContent === "Play")!;
    expect(play().disabled).toBe(false);
    show({ ...base, draft: { ...draft, stale: true } });
    expect(play().disabled).toBe(true);
  });

  it("keeps the cards through a parent edit but not for another declaration on the same line", () => {
    const before = show(ready(1));
    const reparented = show({
      target: { ...declaration, parent: "tonre", version: 2, diagnostic: "unknown", unresolved: true },
      message: "unknown", explicit: false, muted: false,
    });
    expect(reparented.groups).toEqual(before.groups);
    expect(reparented.canvas).not.toBeNull();
    show(ready(3));
    const other = show({ target: { ...declaration, name: "gong", version: 4, diagnostic: "invalid" }, message: "invalid", explicit: false, muted: false });
    expect(other.groups).toHaveLength(0);
    expect(other.canvas).toBeNull();
  });

  it("keeps the cards through a rename and drops them for another declaration, by declaration id", () => {
    const withId = (state: SynthPreviewState, declarationId: number): SynthPreviewState => ({ ...state, target: { ...state.target, declarationId } });
    const before = show(withId(ready(1), 7));
    const renamed = show({ target: { ...declaration, name: "chime", declarationId: 7, version: 2 }, explicit: false, muted: false });
    expect(renamed.groups).toEqual(before.groups);
    expect(renamed.canvas).not.toBeNull();
    const other = show({ target: { ...declaration, declarationId: 8, version: 3, diagnostic: "invalid" }, message: "invalid", explicit: false, muted: false });
    expect(other.groups).toHaveLength(0);
    expect(other.canvas).toBeNull();
  });

  it("keeps the author's scroll while the line under the caret is edited and reveals a group when the caret moves", () => {
    const at = (version: number, line: number, property?: string): SynthPreviewState =>
      ({ ...ready(version), target: { ...ready(version).target, property }, line });
    show(at(1, 5, "delay"));
    const fields = container!.querySelector<HTMLElement>(".synth-inspector-fields")!;
    const delay = container!.querySelector<HTMLElement>('[data-synth-group="delay"]')!;
    Object.defineProperty(delay, "offsetTop", { configurable: true, value: 420 });
    fields.scrollTop = 700;
    show({ target: { ...declaration, version: 2, property: "dela" }, line: 5, explicit: false, muted: false });
    show(at(3, 5));
    show(at(4, 5, "delay"));
    expect(fields.scrollTop).toBe(700);
    show(at(5, 6, "delay"));
    expect(fields.scrollTop).toBe(700);
    show(at(5, 1));
    expect(fields.scrollTop).toBe(700);
    show({ ...at(6, 3, "pitch"), edited: true });
    expect(fields.scrollTop).toBe(700);
    show(at(6, 6, "delay"));
    expect(fields.scrollTop).toBe(420);
  });

  it("gives the wave box the same parts before the first waveform is ready", () => {
    const rendering = show({ ...ready(1), audio: undefined });
    expect(rendering.canvas).toBeNull();
    expect(rendering.status).toBe("Rendering waveform…");
    const rendered = show(ready(1));
    expect(rendered.wave).toEqual(rendering.wave);
    expect(rendered.status).toBe("");
  });
});

describe("synth preview with an unresolved parent", () => {
  const resolveSynth = createSynthDefinitionResolver(undefined, vmBackendUnderTest);
  const source = (parent: string) => `define synth.tone {
  shape = "sine"
  volume = 0.3
}

define synth.bell as ${parent} {
  pitch = { frequency = 660 }
}

scene start
  Hello there.
end
`;
  const setup = (parent: string, text = source(parent)) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      definitions: { schemas: DEFAULT_SCHEMA_DEFINITIONS },
      files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    });
    const change = vi.fn();
    const controller = new SynthPreviewController({
      lookup: async (position) => compiler.inspectSynth(position, [compiler.compile({ textDocument: { uri } }).program], resolveSynth).target,
      sourceVersion: (script) => compiler.documents.get(script)?.version,
      render: vi.fn(async () => audio), context: vi.fn(), eligible: () => true, change,
    });
    return { compiler, controller, change };
  };
  const caret = { uri, line: 5 };
  const typo = { range: { start: { line: 5, character: 25 }, end: { line: 5, character: 25 } }, text: "r" };
  const untypo = { range: { start: { line: 5, character: 25 }, end: { line: 5, character: 26 } }, text: "" };

  it("keeps the inspector it shows while the parent being typed does not resolve", async () => {
    const { compiler, controller, change } = setup("tone");
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ name: "bell", synth: expect.any(Object) }) }));
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [typo] });
    controller.invalidate(uri, [typo], 2);
    await controller.select(caret);
    const shown = change.mock.lastCall?.[0] as SynthPreviewState | null;
    expect(shown).not.toBeNull();
    expect(shown!.target).toMatchObject({ name: "bell", parent: "toner", unresolved: true });
    expect(shown!.target.synth).toBeUndefined();
    expect(shown!.line).toBe(caret.line);
    expect(shown!.message).toBe(shown!.target.diagnostic);
    const { diagnostics } = compiler.compile({ textDocument: { uri } }).program;
    const reported = Object.values(diagnostics ?? {}).flat().find(({ code }) => code === "unknown-define-parent");
    expect(reportText(reported!)).toBe(coded("unknown-define-parent", { kind: "synth", parent: "toner" }));
    expect(shown!.message).toBe(messageText(reported!.message));
    compiler.updateDocument({ textDocument: { uri, version: 3 }, contentChanges: [untypo] });
    controller.invalidate(uri, [untypo], 3);
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ parent: "tone", synth: expect.any(Object) }) }));
  });

  it("keeps an inspector opened with Edit Synth through a parent typo and its correction", async () => {
    const { compiler, controller, change } = setup("tone");
    await controller.select(caret, true);
    expect(controller.showing).toBe(true);
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [typo] });
    controller.invalidate(uri, [typo], 2);
    await controller.select(controller.selection, true);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ parent: "toner", unresolved: true }) }));
    compiler.updateDocument({ textDocument: { uri, version: 3 }, contentChanges: [untypo] });
    controller.invalidate(uri, [untypo], 3);
    await controller.select(controller.selection, true);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ parent: "tone", synth: expect.any(Object) }) }));
    expect(controller.showing).toBe(true);
  });

  it("drops the inspector when another declaration with an unresolved parent moves under the caret", async () => {
    const tone = 'define synth.tone {\n  shape = "sine"\n  volume = 0.3\n}\n\n';
    const bell = "define synth.bell as tone {\n  pitch = { frequency = 660 }\n}\n\n";
    const gong = "define synth.gong as gongish {\n  volume = 0.2\n}\n\n";
    const scene = "scene start\n  Hello there.\nend\n";
    const { compiler, controller, change } = setup("tone", tone + bell + gong + scene);
    await controller.select({ uri, line: 6 });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ name: "bell", synth: expect.any(Object) }) }));
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ text: tone + gong + scene }] });
    controller.invalidate(uri);
    await controller.select({ uri, line: 6 });
    expect(change).toHaveBeenLastCalledWith(null);
  });

  it("keeps the inspector when a multiline paste moves the caret below the declaration's old last line", async () => {
    const { compiler, controller, change } = setup("tone");
    await controller.select({ uri, line: 6 });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ name: "bell", synth: expect.any(Object) }) }));
    const paste = {
      range: { start: { line: 7, character: 0 }, end: { line: 7, character: 0 } },
      text: "  envelope = { attack = 0.01,\n    release = 0.2 }\n",
    };
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [paste] });
    change.mockClear();
    controller.invalidate(uri, [paste], 2);
    controller.move({ uri, line: 9 }, true);
    expect(change).not.toHaveBeenCalledWith(null);
    await controller.select({ uri, line: 9 });
    expect(change).not.toHaveBeenCalledWith(null);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      edited: true,
      line: 9,
      target: expect.objectContaining({ name: "bell", synth: expect.objectContaining({ envelope: expect.objectContaining({ release: 0.2 }) }) }),
    }));
  });

  it("drops the inspector when a same-named declaration is pasted after the shown one's end", async () => {
    const { compiler, controller, change } = setup("tone");
    await controller.select({ uri, line: 6 });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ name: "bell", parent: "tone", synth: expect.any(Object) }) }));
    const paste = {
      range: { start: { line: 7, character: 1 }, end: { line: 7, character: 1 } },
      text: "\n\ndefine synth.bell as toneTypo {\n  volume = 0.1\n}",
    };
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [paste] });
    controller.invalidate(uri, [paste], 2);
    const caret = { uri, line: 11 };
    controller.move(caret, true);
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(null);
  });

  const edit = async (
    { compiler, controller, change }: ReturnType<typeof setup>,
    contentChanges: { range: { start: { line: number; character: number }; end: { line: number; character: number } }; text: string }[],
    line: number,
  ) => {
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges });
    change.mockClear();
    controller.invalidate(uri, contentChanges, 2);
    controller.move({ uri, line }, true);
    await controller.select({ uri, line });
    return change;
  };
  const at = (line: number, character: number) => ({ line, character });

  it("keeps the inspector through a batch of changes that moves the declaration and its end", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    const change = await edit(env, [
      { range: { start: at(4, 0), end: at(4, 0) }, text: "\n" },
      { range: { start: at(8, 0), end: at(8, 0) }, text: "  envelope = { attack = 0.01 }\n" },
    ], 9);
    expect(change).not.toHaveBeenCalledWith(null);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "bell", synth: expect.objectContaining({ envelope: expect.objectContaining({ attack: 0.01 }) }) }),
    }));
  });

  it("keeps the inspector when a replacement spans the declaration's end", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    const change = await edit(env, [
      { range: { start: at(6, 29), end: at(8, 0) }, text: "\n  envelope = { attack = 0.01 }\n  phase = 0.25\n}\n" },
    ], 9);
    expect(change).not.toHaveBeenCalledWith(null);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "bell", synth: expect.objectContaining({ phase: 0.25 }) }),
    }));
  });

  it("keeps the inspector when another declaration is pasted before its header", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    const id = (env.change.mock.lastCall?.[0] as SynthPreviewState).target.declarationId;
    const change = await edit(env, [
      { range: { start: at(5, 0), end: at(5, 0) }, text: "define synth.gong {\n  volume = 0.2\n}\n\n" },
    ], 10);
    expect(change).not.toHaveBeenCalledWith(null);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "bell", declarationId: id, synth: expect.objectContaining({ pitch: expect.objectContaining({ frequency: 660 }) }) }),
    }));
  });

  it("keeps an unresolved synth's inspector when a same-named declaration is pasted above its header", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    env.compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [typo] });
    env.controller.invalidate(uri, [typo], 2);
    await env.controller.select({ uri, line: 5 });
    expect(env.change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ parent: "toner", unresolved: true }) }));
    const id = (env.change.mock.lastCall?.[0] as SynthPreviewState).target.declarationId;
    const paste = { range: { start: at(5, 0), end: at(5, 0) }, text:'define synth.bell {\n  shape = "triangle"\n  volume = 0.17\n}\n\n' };
    env.compiler.updateDocument({ textDocument: { uri, version: 3 }, contentChanges: [paste] });
    env.change.mockClear();
    env.controller.invalidate(uri, [paste], 3);
    env.controller.move({ uri, line: 10 }, true);
    await env.controller.select({ uri, line: 10 });
    expect(env.change).not.toHaveBeenCalledWith(null);
    expect(env.change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "bell", parent: "toner", declarationId: id, unresolved: true }),
    }));
  });

  it("drops an unresolved synth's inspector when an identically headed declaration is pasted after its end", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    env.compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [typo] });
    env.controller.invalidate(uri, [typo], 2);
    await env.controller.select({ uri, line: 6 });
    expect(env.change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ parent: "toner", unresolved: true }) }));
    const paste = { range: { start: at(7, 1), end: at(7, 1) }, text: "\n\ndefine synth.bell as toner {\n  volume = 0.17\n}" };
    env.compiler.updateDocument({ textDocument: { uri, version: 3 }, contentChanges: [paste] });
    env.controller.invalidate(uri, [paste], 3);
    env.controller.move({ uri, line: 11 }, true);
    await env.controller.select({ uri, line: 11 });
    expect(env.change).toHaveBeenLastCalledWith(null);
  });

  it("drops the inspector when the whole declaration is replaced from its start", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    const change = await edit(env, [
      { range: { start: at(5, 0), end: at(7, 1) }, text: "define synth.gong as missingParent {\n  volume = 0.2\n}" },
    ], 6);
    expect(change).toHaveBeenLastCalledWith(null);
  });

  it("drops the inspector when the declaration is deleted up to the next one", async () => {
    const tone = 'define synth.tone {\n  shape = "sine"\n  volume = 0.3\n}\n\n';
    const bell = "define synth.bell as tone {\n  pitch = { frequency = 660 }\n}\n\n";
    const gong = "define synth.gong as gongish {\n  volume = 0.2\n}\n\n";
    const env = setup("tone", tone + bell + gong + "scene start\n  Hello there.\nend\n");
    await env.controller.select({ uri, line: 6 });
    const change = await edit(env, [{ range: { start: at(5, 0), end: at(9, 0) }, text: "" }], 6);
    expect(change).toHaveBeenLastCalledWith(null);
  });

  it("keeps the inspector while the name is erased and retyped", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    const id = (env.change.mock.lastCall?.[0] as SynthPreviewState).target.declarationId;
    const erased = await edit(env, [{ range: { start: at(5, 13), end: at(5, 18) }, text: "" }], 6);
    expect(erased).not.toHaveBeenCalledWith(null);
    const unread = Object.values(env.compiler.compile({ textDocument: { uri } }).program.diagnostics ?? {}).flat().find(({ code }) => code === "unread-define-header");
    expect(reportText(unread!)).toBe(coded("unread-define-header", { header: "define synth.as" }));
    expect(erased).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ declarationId: id, diagnostic: messageText(unread!.message) }) }));
    const typed = { range: { start: at(5, 13), end: at(5, 13) }, text: "chime " };
    env.compiler.updateDocument({ textDocument: { uri, version: 3 }, contentChanges: [typed] });
    env.change.mockClear();
    env.controller.invalidate(uri, [typed], 3);
    env.controller.move({ uri, line: 6 }, true);
    await env.controller.select({ uri, line: 6 });
    expect(env.change).not.toHaveBeenCalledWith(null);
    expect(env.change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "chime", declarationId: id, synth: expect.any(Object) }),
    }));
  });

  it("keeps the same declaration through a rename in place", async () => {
    const env = setup("tone");
    await env.controller.select({ uri, line: 6 });
    const id = (env.change.mock.lastCall?.[0] as SynthPreviewState).target.declarationId;
    const change = await edit(env, [{ range: { start: at(5, 13), end: at(5, 17) }, text: "chime" }], 6);
    expect(change).not.toHaveBeenCalledWith(null);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ name: "chime", declarationId: id }) }));
  });

  it("keeps the inspector when an unfinished paste lands before an indented end", async () => {
    const text = 'define synth.bell {\n  shape = "sine"\n  volume = 0.4\n  }\n\nscene start\n  Hello there.\nend\n';
    const { compiler, controller, change } = setup("synth", text);
    await controller.select({ uri, line: 2 });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ target: expect.objectContaining({ name: "bell", synth: expect.any(Object) }) }));
    const paste = {
      range: { start: { line: 3, character: 2 }, end: { line: 3, character: 2 } },
      text: "phase = 0.25\n  pan =\n  ",
    };
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [paste] });
    change.mockClear();
    controller.invalidate(uri, [paste], 2);
    controller.move({ uri, line: 5 });
    await controller.select({ uri, line: 5 });
    expect(change).not.toHaveBeenCalledWith(null);
    const shown = change.mock.lastCall?.[0] as SynthPreviewState;
    expect(shown.target).toMatchObject({ name: "bell", diagnostic: expect.any(String) });
    expect(shown.target.synth).toBeUndefined();
  });

  it("leaves the game preview in place when the caret enters a declaration whose parent does not resolve", async () => {
    const { controller, change } = setup("tonre");
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(null);
    expect(controller.showing).toBe(false);
  });
});
