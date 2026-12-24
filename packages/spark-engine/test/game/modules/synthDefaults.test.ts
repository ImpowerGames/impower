import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, it } from "vitest";
import type { Game } from "../../../src/game/core/classes/Game";
import { applyBuiltinDefaults } from "@impower/sparkdown/src/compiler/builtins";
import { AudioModule } from "../../../src/game/modules/audio/classes/AudioModule";
import { preludeContext } from "../../harness/compilePrelude";
import { InterpreterModule } from "../../../src/game/modules/interpreter/classes/InterpreterModule";
import { SynthBuffer } from "../../../src/game/modules/audio/classes/helpers/SynthBuffer";
import { renderSynthOneShot } from "../../../src/game/modules/audio/utils/renderSynthOneShot";
import type { Synth } from "../../../src/game/modules/audio/types/Synth";
import { synthesizeSound } from "../../../src/game/modules/audio/utils/synthesizeSound";
import { gameUnderTest } from "../../harness/gameUnderTest";

const PRELUDE_SYNTH = preludeContext()["synth"] as Record<string, any>;

const PARTIAL_SYNTH = {
  $type: "synth",
  $name: "raffles",
  pitch: { frequency: 340 },
};

const contextWith = (synth: Record<string, any>) => {
  const context: any = {
    system: {},
    config: { interpreter: { directives: {} } },
    character: {},
    synth: { ...PRELUDE_SYNTH, ...synth },
  };
  applyBuiltinDefaults(context);
  return context;
};

const gameWith = (synth: Record<string, any>) =>
  ({ context: contextWith(synth) }) as unknown as Game;

class ProbeAudioModule extends AudioModule {
  synthFor(name: string) {
    return (this as any).getData("sound", { $type: "synth", $name: name }, "")
      ?.synth;
  }
}

class ProbeInterpreterModule extends InterpreterModule {
  durationOf(synth: unknown) {
    return (this as any).getMinSynthDuration(synth);
  }
}

const envelopeDuration = (e: any) =>
  (e.attack ?? 0) + (e.decay ?? 0) + (e.sustain ?? 0) + (e.release ?? 0);

const peak = (samples: Float32Array) =>
  samples.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample)), 0);

function renderReference(synth: Synth, duration: number, rate: number): Float32Array {
  const samples = new Float32Array(Math.round(duration * rate));
  synthesizeSound(synth, false, true, rate, 0, samples.length, samples);
  return samples;
}

describe("partially-authored synth defaults (#268)", () => {
  const game = gameWith({ raffles: PARTIAL_SYNTH });
  const resolved = (game as any).context.synth.raffles;

  it("the interpreter reports a non-zero note duration", () => {
    const interpreter = new ProbeInterpreterModule(game);
    expect(interpreter.durationOf(resolved)).toBeGreaterThan(0);
  });

  it("the interpreter's duration matches the envelope the audio module plays", () => {
    const audio = new ProbeAudioModule(game);
    const interpreter = new ProbeInterpreterModule(game);

    const played = audio.synthFor("raffles");
    expect(played).toBeDefined();

    expect(interpreter.durationOf(resolved)).toBeCloseTo(
      envelopeDuration(played!.envelope),
      10,
    );
  });

  it("still agrees for a fully-specified synth", () => {
    const complete = {
      $type: "synth",
      $name: "custom",
      shape: "sawtooth",
      envelope: {
        offset: 0,
        attack: 0.1,
        decay: 0.2,
        sustain: 0.3,
        release: 0.4,
        level: 0.5,
      },
    };
    const g = gameWith({ custom: complete });
    const audio = new ProbeAudioModule(g);
    const interpreter = new ProbeInterpreterModule(g);
    const authored = (g as any).context.synth.custom;

    expect(interpreter.durationOf(authored)).toBeCloseTo(1.0, 10);
    expect(interpreter.durationOf(authored)).toBeCloseTo(
      envelopeDuration(audio.synthFor("custom")!.envelope),
      10,
    );
  });

  it("auditions the same short engine note and keeps delay after the envelope ends", () => {
    const rate = 48_000;
    const short = {
      ...resolved,
      shape: "triangle",
      envelope: {
        ...resolved.envelope,
        offset: 0,
        attack: 0.005,
        decay: 0,
        sustain: 0,
        release: 0.04,
      },
    };
    const note = renderSynthOneShot(short, rate);
    const natural = new SynthBuffer(short, [{}], rate);
    expect(note.length).toBe(2160);
    expect(note.soundBuffer).toEqual(natural.soundBuffer);
    expect(note.soundBuffer.some((sample) => Math.abs(sample) > 0.05)).toBe(true);
    const delayed = renderSynthOneShot({
      ...short,
      delay: { ...short.delay, on: true, length: 0.06, strength: 0.8, feedback: 0.25 },
    }, rate);
    expect(delayed.length).toBeGreaterThan(note.length);
    expect(delayed.volumeBuffer.subarray(note.length).some((sample) => sample > 0)).toBe(false);
    expect(delayed.soundBuffer.subarray(note.length).some((sample) => Math.abs(sample) > 0.005)).toBe(true);
    const singleEcho = renderSynthOneShot({
      ...short,
      delay: { ...short.delay, on: true, length: 0.25, strength: 1, feedback: 0 },
    }, rate);
    expect(singleEcho.length).toBe(14_161);
    expect(singleEcho.soundBuffer.subarray(12_000).some((sample) => Math.abs(sample) > 0.005)).toBe(true);
    const echoWithReverb = {
      ...short,
      shape: "sine" as const,
      envelope: { ...short.envelope, level: 1 },
      delay: { ...short.delay, on: true, length: 0.5, strength: 1, feedback: 0 },
      reverb: { ...short.reverb, on: true, room_size: 0, mix: 1, damping: 0 },
    };
    const combined = renderSynthOneShot(echoWithReverb, rate);
    const game = new SynthBuffer(echoWithReverb, [{}], rate);
    expect(game.length).toBe(combined.length);
    expect(game.soundBuffer.every((sample, index) => sample === combined.soundBuffer[index])).toBe(true);
    const reference = renderReference(echoWithReverb, 2, rate);
    expect(combined.soundBuffer).toEqual(reference.subarray(0, combined.length));
    expect(peak(combined.soundBuffer.subarray(Math.ceil(0.55 * rate)))).toBeGreaterThan(0.01);
    expect(peak(reference.subarray(combined.length))).toBeLessThan(0.001);
  });

  it("gives an implicit game note and the audition the same authored offset", () => {
    const rate = 48_000;
    const synth = {
      ...resolved,
      shape: "sine" as const,
      envelope: { offset: 0.1, attack: 0.005, decay: 0, sustain: 0, release: 0.04, level: 1 },
    };
    const note = renderSynthOneShot(synth, rate);
    const game = new SynthBuffer(synth, [{}], rate);
    expect(note.length).toBe(6960);
    expect(game.length).toBe(note.length);
    expect(game.soundBuffer).toEqual(note.soundBuffer);
    expect(game.soundBuffer.findIndex((value) => Math.abs(value) > 0.001)).toBeGreaterThanOrEqual(4800);
    expect(new ProbeInterpreterModule(gameWith({})).durationOf(synth)).toBeCloseTo(0.145);
  });

  it("keeps the audible decay of a resonant filter after a short note", () => {
    const rate = 48_000;
    const synth = {
      ...resolved,
      shape: "sine" as const,
      envelope: { offset: 0, attack: 0.001, decay: 0, sustain: 0.04, release: 0.001, level: 1 },
      pitch: { ...resolved.pitch, frequency: 220 },
      bandpass: { on: true, frequency: 220, q: 30 },
    };
    const note = renderSynthOneShot(synth, rate);
    const reference = renderReference(synth, 1, rate);
    expect(note.length).toBeLessThan(reference.length);
    expect(note.soundBuffer).toEqual(reference.subarray(0, note.length));
    const game = new SynthBuffer(synth, [{}], rate);
    expect(game.length).toBe(note.length);
    expect(game.soundBuffer.every((sample, index) => sample === note.soundBuffer[index])).toBe(true);
    expect(new ProbeInterpreterModule(gameWith({})).durationOf(synth)).toBeCloseTo(0.042);
    expect(note.soundBuffer.slice(2016).some((value) => Math.abs(value) > 0.5)).toBe(true);
    expect(peak(reference.subarray(note.length))).toBeLessThan(0.001);
  });

  it("keeps the dry onset with zero sustain gain and the full envelope of a slow note", () => {
    const pluck = {
      ...resolved,
      envelope: { offset: 0, attack: 0.01, decay: 0.035, sustain: 0, release: 0, level: 0 },
    };
    expect(peak(renderSynthOneShot(pluck, 48_000).soundBuffer)).toBeGreaterThan(0.1);
    const slow = {
      ...resolved,
      envelope: { offset: 0, attack: 0, decay: 0, sustain: 1, release: 0.2, level: 1 },
    };
    const natural = new SynthBuffer(slow, [{ speed: 0.03 }], 8000);
    expect(natural.length).toBe(320_000);
    expect(peak(natural.soundBuffer.subarray(240_000))).toBeGreaterThan(0.1);
  });

  it.each([
    ["bandpass into distortion", {
      bandpass: { on: true, frequency: 220, q: 30 },
      distortion: { ...resolved.distortion, on: true, grit: 0, edge: 1 },
    }],
    ["wah-wah", { wahwah: { ...resolved.wahwah, on: true, rate: 1, strength: 1 } }],
    ["zero-length feedback delay", { delay: { ...resolved.delay, on: true, length: 0, strength: 1, feedback: 0.99 } }],
    ["two-sample feedback delay", { delay: { ...resolved.delay, on: true, length: 0.000021, strength: 1, feedback: 0.99 } }],
    ["bitcrush sample hold", { bitcrush: { ...resolved.bitcrush, on: true, skip: 1, crush: 0 } }],
  ])("keeps the audible tail of %s", (_label, effect) => {
    const rate = 48_000;
    const synth = {
      ...resolved,
      ...effect,
      shape: "sine" as const,
      pitch: { ...resolved.pitch, frequency: 220 },
      envelope: { offset: 0, attack: 0.001, decay: 0, sustain: 0.04, release: 0.001, level: 1 },
    };
    const natural = renderSynthOneShot(synth, rate);
    const reference = renderReference(synth, 6, rate);
    expect(natural.length).toBeGreaterThan(2016);
    expect(natural.length).toBeLessThan(reference.length);
    expect(natural.soundBuffer.every((sample, index) => sample === reference[index])).toBe(true);
    expect(peak(reference.subarray(natural.length))).toBeLessThan(0.001);
  });

  it("adds overlapping voices without applying reverb to the same samples twice", () => {
    const rate = 48_000;
    const start = 0.02;
    const offset = Math.floor(start * rate);
    const synth = {
      ...resolved,
      shape: "sine" as const,
      envelope: { offset: 0, attack: 0.005, decay: 0, sustain: 0, release: 0.04, level: 1 },
      reverb: { ...resolved.reverb, on: true, room_size: 0, mix: 0.75, damping: 0 },
    };
    const first = new SynthBuffer(synth, [{}], rate).soundBuffer;
    const second = new SynthBuffer(synth, [{ time: start }], rate).soundBuffer;
    const both = new SynthBuffer(synth, [{}, { time: start }], rate).soundBuffer;
    const mixingError = both.reduce((peak, sample, index) =>
      Math.max(peak, Math.abs(sample - ((first[index] ?? 0) + second[index]!))), 0);
    expect(mixingError).toBeLessThan(2e-7);
    expect(both.subarray(offset + 2160).some((sample) => Math.abs(sample) > 0.001)).toBe(true);
  });
});

describe("end-to-end: authored voice through the real compiler (#268)", () => {
  const MAIN_URI = "file://proj/main.sd";

  const compileContext = (text: string) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [
        {
          uri: MAIN_URI,
          type: "script",
          name: "main",
          ext: "sd",
          text,
          version: 1,
          languageId: "sparkdown",
        },
      ],
    } as any);
    return (compiler.compile({ textDocument: { uri: MAIN_URI } }).program as any)
      .context;
  };

  const SCRIPT = [
    "define character.raffles {",
    '  name = "RAFFLES"',
    "}",
    "",
    "define synth.raffles {",
    "  pitch = {",
    "    frequency = 340",
    "  }",
    "}",
    "",
    "RAFFLES:",
    "\tDo I make a sound now?",
    "",
  ].join("\n");

  it("plays that compiled voice with a complete synth", () => {
    const context = compileContext(SCRIPT);
    const audio = new ProbeAudioModule({ context } as unknown as Game);

    const synth = audio.synthFor("raffles");
    expect(synth).toBeDefined();
    expect(synth!.pitch.frequency).toBe(340);
    expect(synth!.shape).toBeDefined();
    expect(synth!.envelope).toBeDefined();
    expect(synth!.volume).toBeGreaterThan(0);
  });

  it("a character with no authored voice still falls back to a builtin", () => {
    const context = compileContext(SCRIPT);
    const audio = new ProbeAudioModule({ context } as unknown as Game);
    const synth = audio.synthFor("character");
    expect(synth).toBeDefined();
    expect(synth!.envelope).toBeDefined();
  });

  describe("Game wires it in", () => {
    const buildGame = () => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        useBuiltinsPrelude: true,
        seedBuiltinsIntoStory: true,
        files: [
          {
            uri: MAIN_URI,
            type: "script",
            name: "main",
            ext: "sd",
            text: SCRIPT,
            version: 1,
            languageId: "sparkdown",
          },
        ],
      } as any);
      const program = compiler.compile({
        textDocument: { uri: MAIN_URI },
      } as any).program;
      return gameUnderTest({
        program,
        now: () => 0,
        setTimeout: (handler: Function) => {
          handler();
          return 0;
        },
      } as never);
    };

    it("completes authored defines in the context it builds", () => {
      const game = buildGame();
      const raffles = (game.context as any).synth.raffles;
      expect(raffles.pitch.frequency).toBe(340);
      expect(raffles.shape).toBeDefined();
      expect(raffles.envelope).toBeDefined();
      expect(raffles.volume).toBeGreaterThan(0);
    });

    it("keeps each define's own identity", () => {
      const game = buildGame();
      expect((game.context as any).synth.raffles.$name).toBe("raffles");
    });
  });
});
