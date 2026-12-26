import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { describe, expect, test } from "vitest";
import AudioProbe from "../src/app/managers/AudioProbe";
import { createDefinitionResolver } from "../src/inspector/createDefinitionResolver";
import { planPreviewHint } from "../src/main/utils/previewHint";

const URI = "file:///main.sd";
const WORDS = ["constructor", "toString", "valueOf"];

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

describe.each(WORDS)("a scene named %s in the player (I-2834)", (name) => {
  test("a preview hint inside a scene of that name reads only the scene's own assets", () => {
    const program = compile(`scene ${name}\n  Hello.\n  Bye.\nend\n`);
    expect(planPreviewHint(program, URI, 1, undefined, false)?.state.scene).toBe(name);
    const without = { ...program, sceneAssets: {} };
    expect(planPreviewHint(without, URI, 1, undefined, false)?.state.scene).toBeUndefined();
  });
});

describe.each([...WORDS, "__proto__"])("the name %s in the player (I-2834)", (name) => {
  test("a kind of that name resolves its defaults when the running game holds no table for it", () => {
    const program = compile(`define ${name} {\n  size = 1\n}\n\nscene start\n  Hello.\nend\n`);
    const game = { program, context: {}, vm: { defines: () => [] } } as unknown as Game;
    const resolve = createDefinitionResolver(() => game, vmBackendUnderTest);
    expect(resolve(name, program, "$default")).toMatchObject({ size: 1 });
  });

  test("a mixer of that name is silent until it makes a sound", () => {
    let rms = 0;
    const mixer = { readLevels: () => ({ rms, peak: rms }) } as any;
    const probe = new AudioProbe(() => [[name, mixer]], () => 1000);
    const reading = () => Object.getOwnPropertyDescriptor(probe.sample(), name)?.value;
    expect(reading()).toEqual({ rms: 0, peak: 0, lastNonSilentAt: null });
    rms = 0.5;
    expect(reading()).toEqual({ rms: 0.5, peak: 0.5, lastNonSilentAt: 1000 });
  });
});
