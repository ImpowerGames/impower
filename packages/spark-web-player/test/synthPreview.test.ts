import { describe, expect, it, vi } from "vitest";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { SynthBuffer } from "@impower/spark-engine/src/game/modules/audio/classes/helpers/SynthBuffer";
import { renderSynthOneShot } from "@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { InspectDefinitionMessage } from "@impower/sparkdown/src/compiler/messages";
import { definitionLookupResult } from "@impower/sparkdown/src/compiler/types";
import type { InspectSynthResponse } from "@impower/sparkdown/src/compiler/types";
import { RemovedCompilerFileMessage } from "@impower/sparkdown/src/compiler/messages";
import { SelectedCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/messages";
import { DisplayPreviewMessage, type DisplayPreviewParams } from "../src/main/workers/messages/DisplayPreviewMessage";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { GamePlayerController } from "../src/GamePlayerController";
import { SynthInspector } from "../src/synth/SynthInspector";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";
import { synthParameterPlot } from "../src/synth/synthParameterPlot";
import { createPlayerHarness, MAIN_URI, settle } from "./worker/playerHarness";
import { createStandInAudio } from "./worker/standInAudio";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { messageText } from "@impower/sparkdown/test/reportText";

const point = (line: number) => ({ uri: "file:///main.sd", line });
const resolveSynth = createSynthDefinitionResolver(undefined, vmBackendUnderTest);
const target = (line: number, name: string) => ({
  ...point(line),
  name,
  version: 1,
  range: { start: { line, character: 0 }, end: { line: line + 2, character: 3 } },
  synth: { volume: 0.5 },
});
const audio: RenderSynthResult = {
  samples: Float32Array.of(0, 0.25, -0.25, 0),
  sampleRate: 48_000,
  envelope: [0, 1, 1, 0],
  pitch: [440, 440],
};

const definition = 'define synth.bell { shape = "sine" }';
const story = "scene start\n  A bell.\nend\n";
const loose = "file:///other/loose.sd";
const selection = (uri: string, line: number) => SelectedCompilerDocumentMessage.type.notification({
  textDocument: { uri },
  selectedRange: { start: { line, character: 0 }, end: { line, character: 0 } },
  userEvent: true,
  docChanged: false,
});

describe("stopped synth preview", () => {
  it("shows the delay parameters and a local echo graph together", () => {
    const mark = renderToString(h(SynthInspector, {
      state: {
        target: { ...target(1, "bell"), synth: {
          volume: 0.5, delay: { on: true, length: 0.25, strength: 0.8, feedback: 0.25 },
        } },
        audio,
        explicit: false,
        muted: false,
      },
      onPlay() {},
      onBack() {},
    }));
    const container = document.createElement("div");
    container.innerHTML = mark;
    const delay = container.querySelector('[data-synth-group="delay"]')!;
    const length = delay.querySelector('[data-synth-field="delay.length"]')!;
    expect(length.querySelector<HTMLInputElement>(".synth-number")?.getAttribute("value")).toBe("0.25");
    expect(length.querySelector(".synth-unit")?.textContent).toBe("s");
    expect(delay.querySelector("canvas")?.getAttribute("aria-label")).toBe("Delay echoes over one second");
  });

  it("plots modulation in cycles and obeys the arpeggio note limit and direction", () => {
    const synth = {
      tremolo: { on: true, rate: 1, rate_ramp: 0, strength: 1, strength_ramp: 0, shape: "sine" },
      arpeggio: { steps: [{ tone: 0 }, { tone: 4 }, { level: 0.5 }, { tone: 12 }], direction: "up-down", max_notes: 8, max_octaves: 1 },
    } as Synth;
    const wave = synthParameterPlot(synth, "tremolo")!.values;
    expect(wave.filter((value, index) => value > 0 && (wave[index - 1] ?? 0) <= 0)).toHaveLength(1);
    expect([wave[64], wave[192]]).toEqual([1, -1]);
    const steps = synthParameterPlot(synth, "arpeggio")!.values;
    expect([0, 32, 64, 96, 128, 160, 192, 224].map((at) => steps[at])).toEqual([0, 4, 0, 12, 12, 0, 4, 0]);
    synth.arpeggio.max_notes = 0;
    expect(synthParameterPlot(synth, "arpeggio")).toBeUndefined();
  });

  it.each([256, 6420])("retains the excursions of a %i Hz Ring oscillator in the card", (rate) => {
    const synth = {
      ring: { on: true, rate, rate_ramp: 0, strength: 1, strength_ramp: 0, shape: "sine" },
    } as Synth;
    const wave = synthParameterPlot(synth, "ring")!.values;
    expect(Math.max(...wave) - Math.min(...wave)).toBeGreaterThan(1.9);
  });

  it("draws a ramped vibrato and neutral distortion like the engine", () => {
    const uri = point(0).uri;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown",
        text: story + `define synth.bell {
  shape = "sine"
  pitch = { frequency = 220 }
  vibrato = { on = true, rate = 1, rate_ramp = 1, shape = "sine", strength = 1 }
  distortion = { on = true, edge = 0, grit = 0 }
}` }],
    });
    const { target } = compiler.inspectSynth(point(3), [compiler.compile({ textDocument: { uri } }).program], resolveSynth);
    const synth = target!.synth as unknown as Synth;
    const plot = synthParameterPlot(synth, "vibrato")!.values;
    const track = new SynthBuffer(synth, [{ duration: 1 }], 48_000).pitchBuffer;
    const upcrossings = (values: ArrayLike<number>, baseline: number) =>
      Array.from(values).filter((sample, index) =>
        sample > baseline && (values[index - 1] ?? baseline) <= baseline).length;
    expect(upcrossings(track, 220)).toBe(18);
    expect(upcrossings(plot, 0)).toBe(upcrossings(track, 220));
    expect(synthParameterPlot(synth, "distortion")!.values[192]).toBe(0.5);
  });

  it("reveals a literal bracketed group and shows effective FM and bitcrush parameters", () => {
    const uri = point(0).uri;
    const rate = 44_100;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown",
        text: story + `define synth.bell {
  shape = "sine"
  pitch = { frequency = 3 }
  envelope = { attack = 0, decay = 0, sustain = 1, release = 0, level = 1 }
  ["delay"] = { on = false, length = 0.25 }
  fm = { on = false, shape = "square" }
  bitcrush = { on = true, crush = 1, skip = 0 }
  [\`reverb\`] = { on = false }
}` }],
    });
    const program = compiler.compile({ textDocument: { uri } }).program;
    const target = compiler.inspectSynth(point(7), [program], resolveSynth).target!;
    expect(target.property).toBe("delay");
    expect(compiler.inspectSynth(point(5), [program], resolveSynth).target?.property).toBe("pitch");
    expect(compiler.inspectSynth(point(10), [program], resolveSynth).target?.property).toBe("reverb");
    const synth = target.synth as unknown as Synth;
    const samples = new SynthBuffer(synth, [{ duration: 1 }], rate).soundBuffer;
    const plot = synthParameterPlot(synth, "bitcrush", rate)!.values;
    const slot = 16;
    expect(samples[Math.round(rate * slot / (plot.length - 1)) - 1]).toBe(0);
    expect(plot[slot]).toBe(0);

    const container = document.createElement("div");
    container.innerHTML = renderToString(h(SynthInspector, {
      state: { audio, muted: false, explicit: false, target: { ...target, synth: {
        ...target.synth, fm: { ...synth.fm, on: true, shape: "square" },
      } } },
      onPlay() {},
      onBack() {},
    }));
    const fm = container.querySelector('[data-synth-group="fm"]')!;
    expect(fm.textContent).toContain("Ratio");
    expect(fm.textContent).not.toContain("Shape");
  });

  it("matches the held engine sample when the Bitcrush Skip control is on", () => {
    const uri = point(0).uri;
    const rate = 44_100;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown",
        text: story + `define synth.bell {
  shape = "sine"
  pitch = { frequency = 3 }
  envelope = { attack = 0, decay = 0, sustain = 1, release = 0, level = 1 }
  bitcrush = { on = true, crush = 0, skip = 1 }
}` }],
    });
    const program = compiler.compile({ textDocument: { uri } }).program;
    const synth = compiler.inspectSynth(point(3), [program], resolveSynth).target!.synth as unknown as Synth;
    const samples = new SynthBuffer(synth, [{ duration: 1 }], rate).soundBuffer;
    const plot = synthParameterPlot(synth, "bitcrush", rate)!.values;
    const held = plot.slice(12, 17);
    const expected = held.map((_, index) => samples[Math.round(rate * (12 + index) / (plot.length - 1)) - 1]!);
    expect(expected[0]).toBeGreaterThan(0);
    expect(new Set(expected).size).toBe(1);
    expect(held).toEqual(expected);
  });

  it("sizes a short Bitcrush render for the actual Skip hold", () => {
    const uri = point(0).uri;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown",
        text: story + `define synth.bell {
  shape = "sine"
  envelope = { attack = 0, decay = 0, sustain = 0.01, release = 0, level = 1 }
  bitcrush = { on = true, crush = 0.25, skip = 0 }
}` }],
    });
    const program = compiler.compile({ textDocument: { uri } }).program;
    const synth = compiler.inspectSynth(point(3), [program], resolveSynth).target!.synth as unknown as Synth;
    const dry = renderSynthOneShot(synth, 44_100).soundBuffer;
    expect(dry.findLastIndex((value) => value !== 0)).toBeGreaterThan(400);
    expect(dry).toHaveLength(441);
    const held = renderSynthOneShot({ ...synth, bitcrush: { ...synth.bitcrush, skip: 0.75 } }, 44_100).soundBuffer;
    expect(held.slice(441).some((value) => value !== 0)).toBe(true);
  });

  it.each([44_100, 48_000])("matches the rendered FM wave at the card's reference frequency at %i Hz", (rate) => {
    const uri = point(0).uri;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown",
        text: story + `define synth.bell {
  shape = "sine"
  pitch = { frequency = 4 }
  envelope = { attack = 0, decay = 0, sustain = 1, release = 0, level = 1 }
  fm = { on = true, ratio = 1, strength = 0 }
}` }],
    });
    const program = compiler.compile({ textDocument: { uri } }).program;
    const synth = compiler.inspectSynth(point(3), [program], resolveSynth).target!.synth as unknown as Synth;
    for (const strength of [0, 0.5]) {
      const active = { ...synth, fm: { ...synth.fm, strength } };
      const samples = new SynthBuffer(active, [{ duration: 1 }], rate).soundBuffer;
      const graph = synthParameterPlot(active, "fm", rate)!.values;
      for (const index of [16, 64, 144, 232]) {
        expect(graph[index], "FM strength " + strength).toBeCloseTo(samples[Math.round(rate * index / 256) - 1]!, 3);
      }
    }
  });

  it.each([44_100, 48_000])("plots the engine's digital filter response at %i Hz", (rate) => {
    const uri = point(0).uri;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown",
        text: story + `define synth.bell {
  shape = "sine"
  envelope = { offset = 0, attack = 0, decay = 0, sustain = 0.18, release = 0, level = 1 }
}` }],
    });
    const program = compiler.compile({ textDocument: { uri } }).program;
    const dry = compiler.inspectSynth(point(3), [program], resolveSynth).target!.synth as unknown as Synth;
    for (const [group, settings, index] of [
      ["bandpass", { on: true, frequency: 18_000, q: 1 }, 229],
      ["highpass", { ...dry.highpass, on: true, cutoff: 14_080 }, 200],
      ["lowpass", { ...dry.lowpass, on: true, cutoff: 14_080, resonance: 0.65 }, 230],
    ] as const) {
      const wet = { ...dry, [group]: settings };
      const pitch = 20 * 1000 ** (index / 256);
      const energy = (synth: Synth) => {
        const { soundBuffer } = new SynthBuffer(synth, [{ pitch, duration: 0.18 }], rate);
        return soundBuffer.subarray(Math.floor(rate * 0.05), Math.floor(rate * 0.15))
          .reduce((sum, sample) => sum + sample ** 2, 0);
      };
      const measured = Math.sqrt(energy(wet) / energy(dry));
      expect(synthParameterPlot(wet, group, rate)!.values[index], group).toBeCloseTo(measured, 3);
    }
  });

  it.each([
    ['[ [=[shape]=] ] = "sinse"', "shape", "unsupported oscillator shape"],
    ['[ [=[pitch]=] ] = { frequency = "oops" }', "pitch", "pitch.frequency expects a finite number."],
    ['arpeggio = { on = true, direction = "dwon", steps = { { tone = 0 }, { tone = 12 } } }', "arpeggio", "Arpeggio direction must be"],
    ['[ [=[delay]=] ] = { on = true, length = 0.25 }', "delay", undefined],
  ])("inspects the mounted worker's resolved synth for %s", async (assignment, property, diagnostic) => {
    const text = story + "define synth.bell {\n  " + assignment + "\n}\n";
    const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }],
      startFrom: { file: MAIN_URI, line: 1 } });
    try {
      await player.compile();
      await player.select(1);
      const { target } = await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", uri: MAIN_URI, line: 4 }) as InspectSynthResponse;
      if (diagnostic) {
        expect(target?.diagnostic).toEqual(expect.stringContaining(diagnostic));
        expect(target?.synth).toBeUndefined();
      } else {
        expect(target?.diagnostic).toBeUndefined();
        expect(target?.synth?.["delay"]).toMatchObject({ on: true, length: 0.25 });
      }
      expect(target?.property).toBe(property);
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("reports unsupported oscillator values and explains a misplaced base pitch", async () => {
    const uri = point(0).uri;
    const compiler = new SparkdownCompiler();
    const source = (field: string) => story + "define synth.bell {\n  " + field + "\n}";
    compiler.configure({
      useBuiltinsPrelude: true, seedBuiltinsIntoStory: true, skipValidation: true,
      definitions: { schemas: DEFAULT_SCHEMA_DEFINITIONS },
      files: [{ uri, type: "script", name: "main", ext: "sd", text: source('shape = "sinse"'), version: 1, languageId: "sparkdown" }],
    });
    const compile = () => compiler.compile({ textDocument: { uri } }).program;
    const change = vi.fn();
    const context = vi.fn();
    const controller = new SynthPreviewController({
      lookup: async (position) => compiler.inspectSynth(position, [compile()], resolveSynth).target,
      render: vi.fn(async () => audio), context, eligible: () => true, change,
    });
    const caret = point(4);
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ message: "shape has an unsupported oscillator shape 'sinse'." }));
    await controller.play();
    expect(context).not.toHaveBeenCalled();
    compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ text: source("frequency = 220") }],
    });
    controller.invalidate(uri);
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      audio, message: "Set pitch = { frequency = 220 } to change the base pitch.",
      target: expect.objectContaining({ synth: expect.objectContaining({ frequency: 220, pitch: expect.objectContaining({ frequency: 440 }) }) }),
    }));
  });

  it("returns to the current dialogue when cursor following resumes", async () => {
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: "scene start\n  First.\n  Second.\nend\n" + definition }],
      startFrom: { file: MAIN_URI, line: 1 },
    });
    try {
      await player.compile();
      player.controller.registerProtocolHandlers();
      Object.assign(player.workspace, {
        inspectDefinition: async (_type: string, point: { uri: string; line: number }) =>
          definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point })),
      });
      const configure = (followsCursor: boolean, line: number) =>
        sendProtocolMessage(ConfigureDefinitionPreview.notification({
          visible: true, followsCursor, playInspectorAudio: true, caret: { uri: MAIN_URI, line },
        }));
      configure(true, 4);
      await vi.waitFor(() => expect(player.controller.getGameState().inspectingDefinition).toBe(true));
      configure(false, 4);
      configure(true, 2);
      await vi.waitFor(() => {
        expect(player.controller.getGameState()).toMatchObject({
          position: { uri: MAIN_URI, line: 2 },
          shownBeatDescription: { words: "Second." },
        });
      });
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("follows the host caret's column into the second record of a one-line points list", async () => {
    const tap = "define synth.tap {\n  envelope = { points = { { time = 0.045, level = 0.035 }, { time = 0.046, level = 0.91 } } }\n}\n";
    const text = story + tap;
    const line = 4;
    const character = text.split("\n")[line]!.indexOf("0.046");
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text }],
      startFrom: { file: MAIN_URI, line: 1 },
    });
    try {
      await player.compile();
      player.controller.registerProtocolHandlers();
      Object.assign(player.workspace, {
        inspectDefinition: async (_type: string, point: { uri: string; line: number }) =>
          definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point })),
      });
      sendProtocolMessage(ConfigureDefinitionPreview.notification({
        visible: true, followsCursor: true, playInspectorAudio: true, caret: { uri: MAIN_URI, line, character },
      }));
      await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.target.name).toBe("tap"));
      expect(player.controller._inspectors.get("synth").state).toMatchObject({ line, character });
      const rendered = renderToString(h(SynthInspector, { state: player.controller._inspectors.get("synth").state, onPlay() {}, onBack() {} }));
      expect(rendered).toMatch(/data-record-row="1"[^>]*data-active/);
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("compiles an external selection and retains its current render across unrelated compiles", async () => {
    const player = await createPlayerHarness({
      files: [
        { uri: MAIN_URI, text: story + definition },
        { uri: loose, text: story + definition },
      ],
      startFrom: { file: MAIN_URI, line: 1 },
    });
    try {
      await player.compile();
      const inspect = (point: { uri: string; line: number }) =>
        player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point }) as Promise<InspectSynthResponse>;
      Object.assign(player.workspace, { inspectDefinition: async (_type: string, point: { uri: string; line: number }) =>
        definitionLookupResult(await inspect(point)) });
      player.controller._inspectorVisible = true;
      player.controller._inspectorFollowsCursor = true;
      const compileOther = vi.spyOn(player.workspace, "compileTextDocument").mockImplementation(async () => {
        const result = await player.page.sendRequest(CompileProgramMessage.type, {
          textDocument: { uri: loose },
          startFrom: { file: loose, line: 3 },
        });
        await player.controller.handleCompiledProgram({ params: result });
      });
      await player.controller.handleSelectedCompilerDocument(selection(loose, 3));
      expect(compileOther).toHaveBeenCalledWith({ textDocument: { uri: loose } });
      await vi.waitFor(() => {
        expect(player.controller._inspectors.get("synth").state).toMatchObject({
          target: { uri: loose, name: "bell" },
          audio: { sampleRate: 48_000 },
        });
        expect(player.controller._inspectors.get("synth").state.audio.samples.some((sample: number) => sample !== 0)).toBe(true);
      });
      const renderer = player.controller._inspectors.get("synth").state.audio;
      const other = await player.page.sendRequest(CompileProgramMessage.type, {
        textDocument: { uri: MAIN_URI },
        startFrom: { file: loose, line: 3 },
      });
      expect(Object.hasOwn(other.program.scripts, loose)).toBe(false);
      await player.controller.handleCompiledProgram({ params: other });
      expect(player.controller._inspectors.get("synth").state.audio).toBe(renderer);
      expect((await inspect({ uri: loose, line: 3 })).target?.synth).toMatchObject({ shape: "sine" });
      await player.controller.handleRemovedCompilerFile(RemovedCompilerFileMessage.type.notification({
        textDocument: { uri: loose },
      }));
      expect(player.controller.getGameState().inspectingDefinition).toBeUndefined();
      expect(player.controller._inspectors.get("synth").state).toBeNull();
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("resolves the external synth through Edit Synth without moving the stopped story", async () => {
    const text = 'scene start\n  Another story.\nend\ndefine synth.coin {\n  [ [=[pitch]=] ] = { frequency = 880 }\n}';
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: story }, { uri: loose, text }],
      startFrom: { file: MAIN_URI, line: 1 },
    });
    try {
      await player.compile();
      await player.select(1);
      player.controller.registerProtocolHandlers();
      Object.assign(player.workspace, {
        inspectDefinition: async (_type: string, at: { uri: string; line: number }) =>
          definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...at })),
        compileTextDocument: async (params: { textDocument: { uri: string } }) => {
          const compiled = await player.page.sendRequest(CompileProgramMessage.type, {
            ...params, startFrom: { file: MAIN_URI, line: 1 },
          });
          await player.controller.handleCompiledProgram({ params: compiled });
        },
      });
      sendProtocolMessage(ConfigureDefinitionPreview.notification({
        visible: true, followsCursor: false, playInspectorAudio: true,
      }));
      sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: loose, line: 4 }));
      await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.audio).toBeDefined());
      const state = player.controller._inspectors.get("synth").state;
      expect(player.controller.getGameState().shownBeatDescription?.words).toBe("A bell.");
      expect(state).toMatchObject({
        explicit: true, target: { name: "coin", synth: { pitch: { frequency: 880 } } },
      });
      expect(state.audio.pitch[0]).toBe(880);
      expect(state.audio.samples.some((sample: number) => sample !== 0)).toBe(true);
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("keeps the previous beat silent while the host hides and reopens the synth inspector", async () => {
    const text = [
      "define audio.theme {", '  src = "https://example.com/theme.mp3"', "}",
      "scene start", "  ((play music theme))", "  A bell.", "end", definition,
    ].join("\n");
    const output = createStandInAudio();
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text }],
      startFrom: { file: MAIN_URI, line: 5 },
      manualClock: true,
      audio: output,
    });
    let release = () => {};
    try {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      await player.compile();
      await player.select(5);
      player.controller.registerProtocolHandlers();
      let lookupPending: Promise<void> | undefined;
      const inspect = vi.fn(async (_type: string, position: { uri: string; line: number }) => {
        await lookupPending;
        return definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...position }));
      });
      Object.assign(player.workspace, { inspectDefinition: inspect });
      const configure = (visible: boolean, line: number) =>
        sendProtocolMessage(ConfigureDefinitionPreview.notification({
          visible, followsCursor: true, playInspectorAudio: true, caret: { uri: MAIN_URI, line },
        }));
      configure(true, 5);
      await player.controller.handleSetPlayAudio({
        jsonrpc: "2.0", method: "preview/setPlayAudio", id: 1, params: { enabled: true },
      });
      await vi.waitFor(() => expect(output.sounding()).toEqual(["audio.theme"]));
      await player.select(7);
      await vi.waitFor(() => expect(player.controller.getGameState().inspectingDefinition).toBe(true));
      expect(output.sounding()).toEqual([]);
      configure(false, 7);
      await vi.waitFor(() => expect(player.controller.getGameState().inspectingDefinition).toBeUndefined());
      expect(output.sounding()).toEqual([]);
      inspect.mockClear();
      lookupPending = new Promise<void>((resolve) => { release = resolve; });
      configure(true, 7);
      await vi.waitFor(() => expect(inspect).toHaveBeenCalledWith("synth", { uri: MAIN_URI, line: 7 }));
      expect(output.sounding()).toEqual([]);
      release();
      await vi.waitFor(() => expect(player.controller.getGameState().inspectingDefinition).toBe(true));
      expect(output.sounding()).toEqual([]);
    } finally {
      release();
      player.dispose();
    }
  }, 120_000);

  it("keeps an unchanged beat audible and leaves through the destination beat's mix", async () => {
    const text = [
      "define audio.theme {", '  src = "https://example.com/theme.mp3"', "}",
      "scene start", "  Quiet before the music.", "  ((play music theme))", "  Music is playing.", "end",
      "define synth.bell {", "  volume = 0.6", "}",
    ].join("\n");
    const output = createStandInAudio();
    const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }],
      startFrom: { file: MAIN_URI, line: 6 }, manualClock: true, audio: output });
    try {
      await player.compile();
      await player.select(6);
      player.controller.registerProtocolHandlers();
      const inspectDefinition = vi.fn(async (_type: string, point: { uri: string; line: number }) =>
        definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point })));
      Object.assign(player.workspace, { inspectDefinition });
      sendProtocolMessage(ConfigureDefinitionPreview.notification({
        visible: true, followsCursor: true, playInspectorAudio: true, caret: { uri: MAIN_URI, line: 6 },
      }));
      await player.controller.handleSetPlayAudio({
        jsonrpc: "2.0", method: "preview/setPlayAudio", id: 1, params: { enabled: true },
      });
      await vi.waitFor(() => expect(output.sounding()).toEqual(["audio.theme"]));
      const manager = player.controller._app.audio;
      const apply = manager.setOutputOpen.bind(manager);
      const heard: string[][] = [];
      manager.setOutputOpen = (open: boolean) => {
        apply(open);
        heard.push(output.sounding());
      };
      const caret = { line: 6, character: 12 };
      await player.controller.handleSelectedCompilerDocument(
        SelectedCompilerDocumentMessage.type.notification({
          textDocument: { uri: MAIN_URI }, selectedRange: { start: caret, end: caret },
          userEvent: true, docChanged: false,
        }),
      );
      expect.soft(heard.every((mix) => mix.includes("audio.theme"))).toBe(true);
      await player.select(9);
      expect(player.controller.getGameState().inspectingDefinition).toBe(true);
      expect(output.sounding()).toEqual([]);
      heard.length = 0;
      await player.select(4);
      expect(player.controller.getGameState().shownBeatDescription?.words).toBe("Quiet before the music.");
      expect(heard.flat()).not.toContain("audio.theme");
      expect(output.sounding()).toEqual([]);
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("routes only the accepted stopped beat through overlapping inspector and transport changes", async () => {
    const text = [
      "define audio.theme {", '  src = "https://example.com/theme.mp3"', "}",
      "scene start", "  Quiet before the music.", "  ((play music theme))", "  Music is playing.", "end",
      definition, 'define synth.chime { shape = "triangle" }',
    ].join("\n");
    const audio = createStandInAudio();
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text }], startFrom: { file: MAIN_URI, line: 6 }, manualClock: true, audio,
    });
    const controller = player.controller;
    let releaseQuiet!: () => void;
    const quietLookup = new Promise<void>((resolve) => { releaseQuiet = resolve; });
    let releaseDisplay!: () => void;
    const heldDisplay = new Promise<void>((resolve) => { releaseDisplay = resolve; });
    let phase = "initial beat";
    const trace: { phase: string; open: boolean; oldLoop: boolean; audible: string[] }[] = [];
    let disposed = false;
    try {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      await player.compile();
      await player.select(6);
      controller.registerProtocolHandlers();
      let deferQuiet = true;
      const inspectDefinition = vi.fn(async (_type: string, position: { uri: string; line: number }) => {
        if (position.line === 4 && deferQuiet) await quietLookup;
        return definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...position }));
      });
      Object.assign(player.workspace, { inspectDefinition });
      const configure = (visible: boolean, followsCursor: boolean, line: number, playInspectorAudio = true) =>
        sendProtocolMessage(ConfigureDefinitionPreview.notification({
          visible, followsCursor, playInspectorAudio, caret: { uri: MAIN_URI, line },
        }));
      const edit = (line = 8) => sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: MAIN_URI, line }));
      const playBeatAudio = (enabled: boolean) => controller.handleSetPlayAudio({
        jsonrpc: "2.0", method: "preview/setPlayAudio", id: 1, params: { enabled },
      });
      configure(true, true, 6);
      await playBeatAudio(true);
      await vi.waitFor(() => expect(audio.sounding()).toEqual(["audio.theme"]));
      const oldLoop = audio.sourcesOf("audio.theme")[0]!;
      expect(oldLoop.loop).toBe(true);
      const mixer = controller._app.audio;
      const apply = mixer.setOutputOpen.bind(mixer);
      mixer.setOutputOpen = (open: boolean) => {
        apply(open);
        trace.push({ phase, open, oldLoop: oldLoop.sounding, audible: audio.sounding() });
      };
      const inspectReady = () => vi.waitFor(() => expect(controller._inspectors.get("synth").state?.audio).toBeDefined());

      phase = "horizontal caret";
      const caret = { line: 6, character: 12 };
      await controller.handleSelectedCompilerDocument(SelectedCompilerDocumentMessage.type.notification({
        textDocument: { uri: MAIN_URI }, selectedRange: { start: caret, end: caret },
        userEvent: true, docChanged: false,
      }));
      expect(oldLoop.sounding).toBe(true);
      expect(trace.filter((event) => event.phase === phase).every((event) => event.oldLoop)).toBe(true);

      phase = "quiet lookup overtaken by explicit synth";
      const quiet = controller.handleSelectedCompilerDocument(selection(MAIN_URI, 4));
      await vi.waitFor(() => expect(inspectDefinition).toHaveBeenCalledWith("synth", { uri: MAIN_URI, line: 4 }));
      expect(oldLoop.sounding).toBe(true);
      phase = "explicit synth overtakes quiet lookup";
      edit();
      await inspectReady();
      expect(oldLoop.sounding).toBe(false);
      edit(9);
      await vi.waitFor(() => expect(controller._inspectors.get("synth").state?.target.name).toBe("chime"));
      expect(oldLoop.sounding).toBe(false);
      releaseQuiet();
      await quiet;
      expect.soft(controller.getGameState().shownBeatDescription?.words).toBe("Music is playing.");

      phase = "follow disabled then explicit Back";
      configure(true, false, 8);
      edit();
      await inspectReady();
      expect(oldLoop.sounding).toBe(false);
      controller.backFromInspector();
      await settle();
      expect(controller.getGameState().inspectingDefinition).toBeUndefined();
      expect.soft(oldLoop.sounding).toBe(true);

      phase = "following resumes before the synth lookup completes";
      configure(true, true, 8);
      await inspectReady();
      phase = "followed synth through hide and reopen";
      configure(false, true, 8);
      expect(oldLoop.sounding).toBe(false);
      configure(true, true, 8);
      await inspectReady();
      configure(true, true, 8, false);
      expect(controller._inspectors.get("synth").state.muted).toBe(true);
      expect(oldLoop.sounding).toBe(false);

      phase = "quiet destination applied";
      deferQuiet = false;
      await player.select(4);
      expect(controller.getGameState().shownBeatDescription?.words).toBe("Quiet before the music.");
      expect(audio.sounding()).toEqual([]);

      phase = "stale applied display overtaken by synth";
      const link = player.workspace.gameLink;
      const request = link.request.bind(link);
      let workerApplied = false;
      const gate = vi.spyOn(link, "request").mockImplementation(async (method, params) => {
        const response = await request(method, params);
        if (method === DisplayPreviewMessage.type && (params as DisplayPreviewParams).line === 6) {
          workerApplied = true;
          await heldDisplay;
        }
        return response;
      });
      const obsoleteDisplay = controller.handleSelectedCompilerDocument(selection(MAIN_URI, 6));
      await vi.waitFor(() => expect(workerApplied).toBe(true));
      const obsoleteLoop = audio.sourcesOf("audio.theme").at(-1)!;
      expect(obsoleteLoop.sounding).toBe(false);
      edit();
      await inspectReady();
      releaseDisplay();
      await obsoleteDisplay;
      gate.mockRestore();
      configure(true, false, 8);
      await vi.waitFor(() => {
        expect(controller.getGameState().shownBeatDescription?.words).toBe("Quiet before the music.");
        expect(audio.sounding()).toEqual([]);
      });
      expect(obsoleteLoop.sounding).toBe(false);

      phase = "new musical beat";
      await player.select(6);
      await vi.waitFor(() => expect(audio.sounding()).toEqual(["audio.theme"]));
      const stoppedLoop = audio.sourcesOf("audio.theme").findLast((source) => source.sounding)!;
      expect(stoppedLoop).toBeDefined();
      configure(true, false, 6);
      phase = "explicit synth then Run";
      edit();
      await inspectReady();
      expect(stoppedLoop.sounding).toBe(false);
      expect(await controller.startGameAndApp()).toBe(true);
      await vi.waitFor(() => expect(audio.sourcesOf("audio.theme").some((source) =>
        source !== stoppedLoop && source.sounding)).toBe(true));
      expect(stoppedLoop.sounding).toBe(false);

      phase = "disposed";
      player.dispose();
      disposed = true;
      await settle();
      expect(stoppedLoop.sounding).toBe(false);
      expect(trace.filter(({ phase }) => [
        "explicit synth overtakes quiet lookup", "followed synth through hide and reopen",
        "quiet destination applied", "stale applied display overtaken by synth", "explicit synth then Run", "disposed",
      ].includes(phase)).every(({ audible }) => audible.length === 0)).toBe(true);
    } finally {
      console.info("Stopped preview output trace", JSON.stringify(trace));
      releaseQuiet();
      releaseDisplay();
      if (!disposed) player.dispose();
      await settle();
    }
  }, 120_000);

  it.each(["Run", "dispose"])("keeps a displaced stopped mix closed during %s", async (action) => {
    const text = [
      "define audio.theme {", '  src = "https://example.com/theme.mp3"', "}",
      "scene start", "  ((play music theme))", "  A bell.", "end",
      "define synth.bell {", "  pitch = { frequency = 880 }", "}",
    ].join("\n");
    const output = createStandInAudio();
    const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }],
      startFrom: { file: MAIN_URI, line: 5 }, manualClock: true, audio: output });
    let disposed = false;
    try {
      await player.compile();
      await player.select(5);
      player.controller.registerProtocolHandlers();
      Object.assign(player.workspace, { inspectDefinition: async (_type: string, at: { uri: string; line: number }) =>
        definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...at })) });
      sendProtocolMessage(ConfigureDefinitionPreview.notification({
        visible: true, followsCursor: false, playInspectorAudio: true,
      }));
      await player.controller.handleSetPlayAudio({
        jsonrpc: "2.0", method: "preview/setPlayAudio", id: 1, params: { enabled: true },
      });
      await vi.waitFor(() => expect(output.sounding()).toEqual(["audio.theme"]));
      sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: MAIN_URI, line: 8 }));
      await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.audio).toBeDefined());
      expect(output.sounding()).toEqual([]);
      const previous = output.sourcesOf("audio.theme")[0]!;
      const mixer = player.controller._app.audio;
      const apply = mixer.setOutputOpen.bind(mixer);
      const heard: boolean[] = [];
      mixer.setOutputOpen = (open: boolean) => {
        apply(open);
        heard.push(previous.sounding);
      };
      if (action === "Run") {
        expect(await player.controller.startGameAndApp()).toBe(true);
      } else {
        player.dispose();
        disposed = true;
        await settle();
      }
      expect(heard).not.toContain(true);
      expect(previous.sounding).toBe(false);
    } finally {
      if (!disposed) player.dispose();
      await settle();
    }
  }, 120_000);

  it("shows the missing terminator diagnostic and retires the ready audition after a source edit", async () => {
    const source = "scene start\n  A bell.\nend\ndefine synth.bell {\n  shape = \"sine\"\n";
    const uri = point(0).uri;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [{
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        text: source + "}\n",
        version: 1,
        languageId: "sparkdown",
      }],
    });
    const compile = () => compiler.compile({ textDocument: { uri } });
    const change = vi.fn();
    const context = vi.fn();
    const render = vi.fn(async () => audio);
    const controller = new SynthPreviewController({
      lookup: async (point) => compiler.inspectSynth(point, [program], resolveSynth).target,
      render,
      context,
      eligible: () => true,
      change,
    });
    let { program } = compile();
    expect(await controller.select(point(3))).toBe(true);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ audio }));
    compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ text: source }],
    });
    controller.invalidate(uri);
    await controller.play();
    expect(context).not.toHaveBeenCalled();
    ({ program } = compile());
    expect(await controller.select(point(3))).toBe(true);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ version: 2 }),
      message: expect.stringMatching(/end/i),
    }));
    await controller.play();
    expect(render).toHaveBeenCalledTimes(1);
    expect(context).not.toHaveBeenCalled();
  });
  it("blocks audition for a syntax error or scalar arpeggio in the preview compiler and recovers", async () => {
    const uri = point(0).uri;
    const valid = '  volume = 0.25\n  arpeggio = { on = true, steps = { { tone = 12 } } }';
    const script = (fields: string) => story + "define synth.bell {\n" + fields + "\n}\n";
    const compiler = new SparkdownCompiler();
    compiler.configure({
      skipValidation: true,
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", text: script(valid), version: 1, languageId: "sparkdown" }],
    });
    const compile = () => compiler.compile({ textDocument: { uri } }).program;
    let program = compile();
    const change = vi.fn();
    const context = vi.fn();
    const render = vi.fn(async () => audio);
    const controller = new SynthPreviewController({
      lookup: async (position) => compiler.inspectSynth(position, [program], resolveSynth).target,
      render,
      context,
      eligible: () => true,
      change,
    });
    const caret = point(3);
    await controller.select(caret);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ audio }));
    const update = async (version: number, fields: string) => {
      compiler.updateDocument({
        textDocument: { uri, version },
        contentChanges: [{ text: script(fields) }],
      });
      controller.invalidate(uri);
      program = compile();
      expect(await controller.select(caret)).toBe(true);
    };
    await update(2, valid.replace("volume =", "volume:"));
    const validating = new SparkdownCompiler();
    validating.configure({
      useBuiltinsPrelude: true,
      files: [{ uri, type: "script", name: "main", ext: "sd", text: script(valid.replace("volume =", "volume:")), version: 1, languageId: "sparkdown" }],
    });
    const colon = Object.values(validating.compile({ textDocument: { uri } }).program.diagnostics ?? {}).flat().find(({ code }) => code === "colon-in-field");
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ message: messageText(colon!.message) }));
    await controller.play();
    await update(3, valid.replace("{ { tone = 12 } }", "12"));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      message: "Arpeggio steps expects a list.",
    }));
    await controller.play();
    expect(context).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
    for (const [index, [fields, message]] of [
      ['arpeggio = { on = true, steps = { "oops" } }', "arpeggio.steps[1] expects a table."],
      ['arpeggio = { on = true, steps = { { tone = "oops" } } }', "arpeggio.steps[1].tone expects a finite number."],
      ['arpeggio = { on = true, steps = { { tones = 4 } } }', "arpeggio.steps[1].tones is not a field of this record; use tone, level, phase, shape."],
      ["arpeggio = { on = true, tones = { 0, 4, 7 } }", "arpeggio.tones is not a field of this table; use on, rate, rate_ramp, max_octaves, max_notes, glide, direction, steps."],
      ['pitch = { frequency = "oops" }', "pitch.frequency expects a finite number."],
      ['envelope = { release = "oops" }', "envelope.release expects a finite number."],
    ].entries()) {
      await update(4 + index, "  " + fields);
      expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ message }));
      await controller.play();
    }
    expect(context).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
    await update(7, valid);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ version: 7, name: "bell" }),
      audio,
    }));
    expect(render).toHaveBeenCalledTimes(2);
  }, 120_000);

  it("discards a render that returns after a different caret target has been resolved", async () => {
    let resolveFirst!: (result: RenderSynthResult) => void;
    const firstRender = new Promise<RenderSynthResult>((resolve) => { resolveFirst = resolve; });
    const nextAudio = { ...audio, samples: Float32Array.of(0.75, 0) };
    const change = vi.fn();
    const context = vi.fn();
    const controller = new SynthPreviewController({
      lookup: async ({ line }) => target(line, line === 1 ? "bell" : "coin"),
      render: vi.fn().mockReturnValueOnce(firstRender).mockResolvedValueOnce(nextAudio),
      context,
      eligible: () => true,
      change,
    });
    expect(await controller.select(point(1))).toBe(true);
    controller.move(point(5));
    expect(await controller.select(point(5))).toBe(true);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ audio: nextAudio }));
    resolveFirst(audio);
    await firstRender;
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "coin" }),
      audio: nextAudio,
    }));
    expect(context).not.toHaveBeenCalled();
  });

  it("retires a pending audio activation on mute and permits a fresh audition", async () => {
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => { resume = resolve; });
    const start = vi.fn();
    const stop = vi.fn();
    const context = {
      state: "suspended",
      resume: vi.fn(() => pending),
      createBuffer: () => ({ copyToChannel: vi.fn() }),
      createBufferSource: () => ({ start, stop, connect: () => ({ connect: vi.fn() }), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, disconnect: vi.fn() }),
      destination: {},
    };
    const controller = new SynthPreviewController({
      lookup: async () => target(1, "bell"),
      render: async () => audio,
      context: () => context as unknown as AudioContext,
      eligible: () => true,
      change: vi.fn(),
    });
    await controller.select(point(1));
    const audition = controller.play();
    await vi.waitFor(() => expect(context.resume).toHaveBeenCalledTimes(1));
    controller.setAudio(false);
    context.state = "running";
    resume();
    await audition;
    expect(start).not.toHaveBeenCalled();
    controller.setAudio(true);
    await controller.play();
    expect(start).toHaveBeenCalledTimes(1);
    controller.blur();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("retires a pending waveform on blur even when a field hint is visible", async () => {
    let release!: (result: RenderSynthResult) => void;
    const pending = new Promise<RenderSynthResult>((resolve) => { release = resolve; });
    const refreshed = { ...audio, samples: Float32Array.of(0, 0.75, 0) };
    const render = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(refreshed);
    const change = vi.fn();
    const hint = "Set pitch = { frequency = 220 } to change the base pitch.";
    const controller = new SynthPreviewController({
      lookup: async () => ({ ...target(1, "bell"), hint }), render,
      context: vi.fn(), eligible: () => true, change,
    });
    await controller.select(point(1));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ message: hint, audio: undefined }));
    controller.blur();
    release(audio);
    await pending;
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ message: hint, audio: undefined }));
    controller.focus();
    await vi.waitFor(() => expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      message: hint, audio: refreshed,
    })));
  });

  it("renders at the device rate before the first Play starts and retires a pending rerender on mute", async () => {
    const start = vi.fn();
    const copy = vi.fn();
    const rate = 44_100;
    const expected = { ...audio, sampleRate: rate, samples: Float32Array.of(0, 0.75, 0) };
    let finish!: (value: RenderSynthResult) => void;
    const pending = new Promise<RenderSynthResult>((resolve) => { finish = resolve; });
    const render = vi.fn().mockResolvedValueOnce(audio).mockReturnValueOnce(pending).mockResolvedValue(expected);
    const context = vi.fn(() => ({
      state: "running", sampleRate: rate,
      createBuffer: () => ({ copyToChannel: copy }),
      createBufferSource: () => ({ start, connect: () => ({ connect: vi.fn() }) }),
      createGain: () => ({ gain: { value: 1 } }),
      destination: {},
    }) as unknown as AudioContext);
    const controller = new SynthPreviewController({
      lookup: async () => target(1, "bell"), render, context, eligible: () => true, change() {},
    });
    await controller.select(point(1));
    expect(context).not.toHaveBeenCalled();
    const audition = controller.play();
    await vi.waitFor(() => expect(render.mock.calls.map((call) => call[1])).toEqual([48_000, rate]));
    controller.setAudio(false);
    finish(expected);
    await audition;
    expect(start).not.toHaveBeenCalled();
    controller.setAudio(true);
    await controller.play();
    expect(copy).toHaveBeenCalledWith(expected.samples, 0);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("keeps the new definition and waveform when a previous device-rate render returns", async () => {
    const renderCoin = { ...audio, samples: Float32Array.of(-0.25, 0) };
    const renderBellAtDevice = { ...audio, sampleRate: 44_100, samples: Float32Array.of(0.75, 0) };
    let finish!: (value: RenderSynthResult) => void;
    const pending = new Promise<RenderSynthResult>((resolve) => { finish = resolve; });
    const context = vi.fn(() => ({ state: "running", sampleRate: 44_100 }) as AudioContext);
    const change = vi.fn();
    const render = vi.fn().mockResolvedValueOnce(audio).mockReturnValueOnce(pending).mockResolvedValueOnce(renderCoin);
    const controller = new SynthPreviewController({
      lookup: async ({ line }) => target(line, line === 1 ? "bell" : "coin"),
      render, context, eligible: () => true, change,
    });
    await controller.select(point(1));
    const firstPlay = controller.play();
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2));
    await controller.select(point(5));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "coin" }), audio: renderCoin,
    }));
    finish(renderBellAtDevice);
    await firstPlay;
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({
      target: expect.objectContaining({ name: "coin" }), audio: renderCoin,
    }));
  });

  it("reports playback errors separately from audio activation", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new Error("allocation failed");
    const change = vi.fn();
    const selected = target(1, "bell");
    const controller = new SynthPreviewController({
      lookup: async () => selected, render: async () => audio,
      context: () => ({
        state: "running",
        sampleRate: 48_000,
        createBuffer: () => { throw failure; },
      }) as unknown as AudioContext,
      eligible: () => true, change,
    });
    try {
      await controller.select(point(1));
      await controller.play();
      expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ message: "Audition unavailable" }));
      expect(warning).toHaveBeenCalledWith("Could not play the selected synth", selected, failure);
    } finally {
      warning.mockRestore();
    }
  });

  it("shows an audition error if the host audio context cannot be created", async () => {
    const player = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: story + definition }],
      startFrom: { file: MAIN_URI, line: 1 },
    });
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    let state: SynthPreviewState | null = null;
    try {
      await player.compile();
      Object.assign(player.workspace, { inspectDefinition: async (_type: string, point: { uri: string; line: number }) =>
        definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point })) });
      const controller = new GamePlayerController(player.controller.host, player.controller.refs, {
        onInspectorPreview(next) { state = (next?.state as SynthPreviewState | undefined) ?? null; },
      }) as any;
      controller._mounted = true;
      controller._inspectorVisible = true;
      await controller._inspectors.get("synth").select({ uri: MAIN_URI, line: 3 });
      await vi.waitFor(() => expect(state?.audio).toBeDefined());
      const unavailable = new DOMException("Audio device unavailable", "NotSupportedError");
      vi.stubGlobal("AudioContext", class { constructor() { throw unavailable; } });
      const ensure: () => Promise<void> = controller.ensureAudioContext;
      vi.spyOn(controller, "ensureAudioContext").mockImplementation(() => {
        const result = ensure();
        void result.catch(() => {});
        return result;
      });
      await controller._inspectors.get("synth").play();
      expect(state).toMatchObject({ message: "Audition unavailable" });
      expect(warning).toHaveBeenCalledWith("Could not play the selected synth", expect.anything(), unavailable);
    } finally {
      warning.mockRestore();
      vi.unstubAllGlobals();
      player.dispose();
    }
  }, 120_000);
});
