import type { ApplyDefinitionEditParams } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { renderSynthOneShot } from "@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { definitionLookupResult } from "@impower/sparkdown/src/compiler/types";
import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/documents";
import { vi } from "vitest";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { waitForVersion } from "../src/inspector/resolveDefinitionAt";
import { resolveSynthAudition, type SynthAuditionSource } from "../src/synth/resolveSynthAudition";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";

export const uri = "file:///main.sd";
export const story = "scene start\n  A coin.\nend\n";
export const coin = `define synth.coin {
  envelope = { attack = 0.010, release = 0.080 } -- keep this note
  delay = { on = true, length = 2 * 0.1 }
}
`;
const resolveSynth = createSynthDefinitionResolver(undefined, vmBackendUnderTest);

const offsetAt = (text: string, { line, character }: { line: number; character: number }) => {
  let offset = 0;
  for (let i = 0; i < line; i++) offset = text.indexOf("\n", offset) + 1;
  return offset + character;
};

const applyEdits = (text: string, edits: ApplyDefinitionEditParams["edits"]) =>
  [...edits]
    .sort((a, b) => offsetAt(text, b.range.start) - offsetAt(text, a.range.start))
    .reduce((out, { range, newText }) =>
      out.slice(0, offsetAt(text, range.start)) + newText + out.slice(offsetAt(text, range.end)), text);

const counted = () => {
  let count = 0;
  const waiters: { count: number; wake: () => void }[] = [];
  return {
    hit: () => {
      count += 1;
      for (const waiter of waiters.filter((waiting) => waiting.count <= count)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.wake();
      }
    },
    reached: (target: number) => new Promise<void>((wake) => {
      if (count >= target) wake();
      else waiters.push({ count: target, wake });
    }),
  };
};

export function setup(
  initial = story + coin,
  {
    lateNotice = false,
    extra = [] as { uri: string; text: string }[],
    duringApply = () => {},
    duringEdit = (() => {}) as () => void | Promise<void>,
    generation = undefined as (() => number) | undefined,
    autoCompile = true,
    eligible = (() => true) as () => boolean,
    activation = undefined as Promise<void> | undefined,
    waitMs = 60_000,
  } = {},
) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      { uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text: initial },
      ...extra.map((file) => ({
        uri: file.uri, type: "script", name: file.uri.split("/").pop()!.replace(".sd", ""), ext: "sd", version: 1, languageId: "sparkdown", text: file.text,
      })),
    ],
  });
  let source = initial;
  let version = 1;
  const compile = () => compiler.compile({ textDocument: { uri } }).program;
  let program = compile();
  const start = vi.fn();
  const stop = vi.fn();
  const played: Float32Array[] = [];
  const resumes = counted();
  const waits = counted();
  const context = {
    state: activation ? "suspended" : "running",
    sampleRate: 48_000,
    resume: vi.fn(async () => {
      resumes.hit();
      await activation;
      context.state = "running";
    }),
    createBuffer: () => ({ copyToChannel: (samples: Float32Array) => played.push(samples) }),
    createBufferSource: () => ({ start, stop, connect: () => ({ connect: vi.fn() }), disconnect: vi.fn() }),
    createGain: () => ({ gain: { value: 1 }, disconnect: vi.fn() }),
    destination: {},
  };
  const applied: ApplyDefinitionEditParams[] = [];
  const states: (SynthPreviewState | null)[] = [];
  const render = vi.fn(async (synth: Synth, sampleRate: number) => {
    const buffer = renderSynthOneShot(synth, sampleRate);
    return { samples: buffer.soundBuffer, sampleRate, envelope: [0, 1], pitch: [440, 440] };
  });
  const changeWaiters = new Set<() => void>();
  const changed = () => {
    for (const wake of [...changeWaiters]) wake();
  };
  const compiles = vi.fn(() => {
    program = compile();
  });
  const type = (text: string, contentChanges: SparkdownDocumentContentChangeEvent[] = [{ text }]) => {
    source = text;
    version += 1;
    compiler.updateDocument({ textDocument: { uri, version }, contentChanges });
    if (autoCompile) program = compile();
    changed();
  };
  const versions = new Map(extra.map((file) => [file.uri, 1]));
  const retype = (other: string, text: string, next = (versions.get(other) ?? 1) + 1) => {
    versions.set(other, next);
    compiler.updateDocument({ textDocument: { uri: other, version: next }, contentChanges: [{ text }] });
    if (autoCompile) program = compile();
    changed();
    return next;
  };
  const drop = (other: string) => {
    versions.delete(other);
    changed();
  };
  const versionOf = (script: string) => (script === uri ? version : versions.get(script));
  const auditionSource: SynthAuditionSource = {
    version: versionOf,
    generation: () => generation?.(),
    settled: async () => {},
    reached: (script, at, expected) => waitForVersion(
      { version: versionOf, generation: () => generation?.() },
      (wake) => {
        changeWaiters.add(wake);
        waits.hit();
        return () => changeWaiters.delete(wake);
      },
      { uri: script, version: at, generation: expected },
      waitMs,
    ),
    inspect: async (params) => definitionLookupResult(compiler.inspectSynth(params, [program], resolveSynth)),
    compile: async () => compiles(),
    render: (synth, sampleRate) => render(synth, sampleRate),
  };
  let controller!: SynthPreviewController;
  controller = new SynthPreviewController({
    lookup: async (point) => definitionLookupResult(compiler.inspectSynth(point, [program], resolveSynth)),
    render,
    context: () => context as unknown as AudioContext,
    sampleRate: () => 48_000,
    eligible,
    audition: (edit) => resolveSynthAudition(auditionSource, edit),
    change: (state) => states.push(state),
    edit: async (params) => {
      const planned = compiler.editDefinition({ type: "synth", ...params });
      await duringEdit();
      return planned;
    },
    sourceVersion: (script) => (script === uri ? version : versions.get(script)),
    ...(generation ? { sourceGeneration: () => generation() } : {}),
    apply: async (params) => {
      applied.push(params);
      if (params.textDocument.version !== version) return { applied: false };
      type(applyEdits(source, params.edits));
      if (!lateNotice) controller.invalidate(uri, [{ text: source }], version);
      const appliedVersion = version;
      duringApply();
      return { applied: true, version: appliedVersion };
    },
  });
  return {
    controller,
    applied,
    start,
    stop,
    render,
    type,
    retype,
    drop,
    resume: context.resume,
    resumed: resumes.reached,
    waited: waits.reached,
    compiles,
    text: () => source,
    state: () => states[states.length - 1] ?? null,
    played,
    notice: () => controller.invalidate(uri, [{ text: source }], version),
  };
}

const attackOf = (synth: Synth) => synth.envelope.attack;

export function gateRenders(render: ReturnType<typeof setup>["render"]) {
  const gates = new Map<number, (() => void)[]>();
  const starts = new Map<number, { started: Promise<void>; start: () => void }>();
  const startOf = (attack: number) => {
    let entry = starts.get(attack);
    if (!entry) {
      let start!: () => void;
      const started = new Promise<void>((resolve) => { start = resolve; });
      entry = { started, start };
      starts.set(attack, entry);
    }
    return entry;
  };
  render.mockImplementation(async (synth: Synth, sampleRate: number) => {
    const attack = attackOf(synth);
    startOf(attack).start();
    const waiting = gates.get(attack);
    if (waiting) await new Promise<void>((resolve) => { waiting.push(resolve); });
    return { samples: Float32Array.of(attack, synth.pitch.frequency), sampleRate, envelope: [0, 1], pitch: [440, 440] };
  });
  return {
    hold: (attack: number) => gates.set(attack, []),
    started: (attack: number) => startOf(attack).started,
    release: (attack: number) => {
      const waiting = gates.get(attack) ?? [];
      gates.delete(attack);
      for (const resolve of waiting) resolve();
    },
  };
}
