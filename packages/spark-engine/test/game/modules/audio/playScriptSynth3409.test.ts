import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, it } from "vitest";
import { SynthBuffer } from "../../../../src/game/modules/audio/classes/helpers/SynthBuffer";
import { LoadAudioPlayerParams } from "../../../../src/game/modules/audio/types/LoadAudioPlayerParams";
import { renderSynthOneShot } from "../../../../src/game/modules/audio/utils/renderSynthOneShot";
import { gameUnderTest } from "../../../harness/gameUnderTest";
import { coded, reportText } from "@impower/sparkdown/test/reportText";

const SAMPLE_RATE = 44100;

const AUDIBLE_RMS = 0.01;

const MAIN_URI = "file://proj/main.sd";

const rms = (buffer: Float32Array) => {
  let sumOfSquares = 0;
  for (const sample of buffer) {
    sumOfSquares += sample * sample;
  }
  return Math.sqrt(sumOfSquares / (buffer.length || 1));
};

const scriptPlaying = (key: string) =>
  [
    "define synth.chime {",
    '  shape = "sine"',
    "  pitch = { frequency = 441 }",
    "}",
    "",
    "scene start",
    `  ((play sound ${key}))`,
    "  The chime plays.",
    "end",
    "",
  ].join("\n");

const compile = (script: string) => {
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
        text: script,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: MAIN_URI } } as any).program;
};

const soundLoadsOf = async (script: string) => {
  const game = gameUnderTest({
    program: compile(script),
    now: () => 0,
    setTimeout: (handler: Function) => {
      handler();
      return 0;
    },
  } as never);
  const loads: LoadAudioPlayerParams[] = [];
  game.connection.outgoing.addListener("*", (message: any) => {
    if (
      message?.method === "audio/load" &&
      message.params?.key?.startsWith("synth.chime")
    ) {
      loads.push(message.params);
    }
  });
  await game.start();
  game.step();
  game.continue();
  return loads;
};

const errorsOf = (script: string) =>
  ((compile(script).diagnostics?.[MAIN_URI] ?? []) as any[])
    .filter((d) => d.severity === 1 || d.severity === "error")
    .map((d) => (reportText(d)));

describe("((play sound NAME)) with a script-defined synth", () => {
  it("compiles without an error", () => {
    expect(errorsOf(scriptPlaying("chime"))).toEqual([]);
  });

  it("asks the player to play the synth's own sound", async () => {
    const loads = await soundLoadsOf(scriptPlaying("chime"));
    expect(loads).toHaveLength(1);
    const load = loads[0]!;
    expect(load.synth).toBeDefined();
    const played = new SynthBuffer(load.synth!, load.tones ?? [], SAMPLE_RATE);
    expect(rms(played.soundBuffer)).toBeGreaterThan(AUDIBLE_RMS);
  });

  it("sounds exactly like the inspector's Play for the same synth", async () => {
    const load = (await soundLoadsOf(scriptPlaying("chime")))[0]!;
    const played = new SynthBuffer(load.synth!, load.tones ?? [], SAMPLE_RATE);
    const auditioned = renderSynthOneShot(load.synth!, SAMPLE_RATE);
    expect(played.soundBuffer.length).toBe(auditioned.soundBuffer.length);
    expect(played.soundBuffer).toEqual(auditioned.soundBuffer);
  });
});

describe("the engine's tone suffix stays out of author syntax", () => {
  it("reports a tilde-joined sound name as invalid", () => {
    expect(errorsOf(scriptPlaying("chime~t0"))).toContain(coded("invalid-syntax"));
  });
});
