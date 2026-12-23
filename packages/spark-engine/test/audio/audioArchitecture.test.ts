import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import {
  AudioModule,
  type AudibleLoop,
  type AudioConfig,
  type AudioMessageMap,
  type AudioState,
} from "../../src/game/modules/audio/classes/AudioModule";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(TEST_DIR, "../..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../..");
const AUDIO_ROOT = path.join(PACKAGE_ROOT, "src/game/modules/audio");
const DOC_PATH = path.join(REPO_ROOT, "docs/engine/audio-architecture.md");
const ESLINT_CONFIG_PATH = path.join(REPO_ROOT, "eslint.config.js");

const EXPECTED_COLLABORATOR_PATHS = [
  "packages/spark-engine/src/game/modules/audio/classes/AudioModule.ts",
  "packages/spark-engine/src/game/modules/audio/catalog/AudioAssetCatalog.ts",
  "packages/spark-engine/src/game/modules/audio/plan/AudioChannelPlanner.ts",
  "packages/spark-engine/src/game/modules/audio/transport/AudioPlaybackTransport.ts",
];

describe("AudioModule architecture and structural drift", () => {
  it("keeps AudioModule.ts as a thin coordinator without direct SynthBuffer, ToneSampleCache or parseTones imports", () => {
    const audioModulePath = path.join(AUDIO_ROOT, "classes/AudioModule.ts");
    const source = fs.readFileSync(audioModulePath, "utf8");
    const nonBlankLines = source
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    expect(nonBlankLines.length).toBeLessThanOrEqual(260);
    expect(source).not.toMatch(/SynthBuffer|ToneSampleCache/);
    expect(source).not.toMatch(/utils\/parseTones/);
  });

  it("checks in docs/engine/audio-architecture.md matching every collaborator path and eslint.config.js boundary", () => {
    expect(fs.existsSync(DOC_PATH)).toBe(true);
    const doc = fs.readFileSync(DOC_PATH, "utf8");
    expect(doc).not.toMatch(/(^|[^A-Za-z0-9_/`])#\d+\b/);
    expect(doc).toMatch(/\bI-3475\b/);
    expect(doc).toMatch(/\bI-3473\b/);

    const documentedPaths = Array.from(
      new Set(
        Array.from(
          doc.matchAll(
            /packages\/spark-engine\/src\/game\/modules\/audio\/(?:classes|catalog|plan|transport)\/[A-Za-z0-9_/-]+\.ts/g,
          ),
          (m) => m[0],
        ),
      ),
    ).sort();

    for (const expected of EXPECTED_COLLABORATOR_PATHS) {
      expect(documentedPaths).toContain(expected);
      expect(fs.existsSync(path.join(REPO_ROOT, expected))).toBe(true);
    }

    for (const documented of documentedPaths) {
      expect(fs.existsSync(path.join(REPO_ROOT, documented))).toBe(true);
    }

    for (const subdir of ["catalog", "plan", "transport"]) {
      const absDir = path.join(AUDIO_ROOT, subdir);
      expect(fs.existsSync(absDir)).toBe(true);
      const entries = fs
        .readdirSync(absDir)
        .filter((name) => name.endsWith(".ts"))
        .map(
          (name) =>
            `packages/spark-engine/src/game/modules/audio/${subdir}/${name}`,
        );
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        expect(documentedPaths).toContain(entry);
      }
    }

    expect(doc).toMatch(/max-lines:\s*900/);
    expect(doc).toMatch(/max-lines-per-function:\s*100/);
    expect(doc).toMatch(/complexity:\s*25/);
    expect(doc).toMatch(/max-params:\s*7/);

    const eslintSource = fs.readFileSync(ESLINT_CONFIG_PATH, "utf8");
    expect(eslintSource).toMatch(
      /packages\/spark-engine\/src\/game\/modules\/audio\/\{classes,catalog,plan,transport\}\/\*\*\/\*\.ts/,
    );
    expect(eslintSource).toMatch(
      /packages\/spark-engine\/src\/game\/modules\/audio\/\{catalog,plan,transport\}\/\*\*/,
    );
    expect(eslintSource).toMatch(
      /packages\/spark-engine\/src\/game\/modules\/audio\/\{catalog,plan\}\/\*\*/,
    );
    expect(eslintSource).toMatch(
      /packages\/spark-engine\/src\/game\/modules\/audio\/catalog\/\*\*/,
    );
    expect(eslintSource).toMatch(
      /packages\/spark-engine\/src\/game\/modules\/audio\/classes\/AudioModule\.ts/,
    );
  });

  it("preserves AudioModule public exports, methods and AudioState checkpoint schema", async () => {
    const config: AudioConfig = {};
    const sampleLoop: AudibleLoop = { to: 0.75, looping: true };
    const initialState: AudioState = {
      channels: {
        music: { looping: [{ key: "audio.theme", to: 0.8 }] },
      },
    };
    const _mapCheck: AudioMessageMap | undefined = undefined;
    expect(config).toEqual({});
    expect(sampleLoop.looping).toBe(true);
    expect(_mapCheck).toBeUndefined();

    const emitted: unknown[] = [];
    const context = {
      system: {
        previewing: false,
        simulating: false,
        setTimeout: (fn: () => void) => {
          fn();
          return 0;
        },
      },
      config: {},
      audio: {
        theme: { $type: "audio", $name: "theme", src: "theme.ogg", loop: true },
      },
      synth: {
        chime: { $type: "synth", $name: "chime", shape: "sine" },
      },
      channel: {
        music: { $type: "channel", $name: "music", loop: true, play_behavior: "replace" },
      },
      mixer: {
        music: { $type: "mixer", $name: "music", gain: 0.9 },
      },
    };
    const game = {
      context,
      previewAudio: true,
      replaying: false,
      connection: {
        epoch: 1,
        page: 1,
        emit: (msg: unknown) => {
          emitted.push(msg);
          return new Promise((resolve) => {
            queueMicrotask(() => resolve({}));
          });
        },
      },
      updateCheckpointState: () => {},
    } as unknown as Game;

    const module = new AudioModule(game);
    await module.load(initialState);
    expect(module.state.channels?.["music"]?.looping).toEqual([
      { key: "audio.theme", to: 0.8 },
    ]);
    expect(module.resolveLoadParams("music", ["theme"]).map((d) => d.key)).toEqual([
      "audio.theme",
    ]);
    expect(module.loopsHeld().get("music")?.get("audio.theme")).toBe(0.8);

    const scheduledId = module.schedule("music", [
      { control: "play", assets: ["theme"] },
    ]);
    expect(module.isReady(scheduledId)).toBe(false);
    for (let tick = 0; tick < 10; tick += 1) {
      await Promise.resolve();
    }
    expect(module.isReady(scheduledId)).toBe(true);

    const hookCalls: string[] = [];
    class HookedAudioModule extends AudioModule {
      protected override getData(channel: string, asset: unknown, suffix: string) {
        hookCalls.push("getData");
        return super.getData(channel, asset, suffix);
      }

      protected override parseTones(key: string) {
        hookCalls.push("parseTones");
        return super.parseTones(key);
      }

      protected override plan(
        channel: string,
        sequence: Parameters<AudioModule["schedule"]>[1],
        included?: (d: ReturnType<AudioModule["resolveLoadParams"]>[number]) => boolean,
      ) {
        hookCalls.push("plan");
        return super.plan(channel, sequence, included);
      }

      protected override configure(mixer: string, gain: number): void {
        hookCalls.push(`configure:${mixer}:${gain}`);
        super.configure(mixer, gain);
      }
    }

    const hooked = new HookedAudioModule(game);
    await hooked.load(initialState);
    hooked.resolveLoadParams("music", ["theme", "chime"]);
    hooked.recordBeat({ music: [{ control: "fade", to: 0.5 }] });
    await hooked.onRestore();
    expect(hookCalls).toContain("getData");
    expect(hookCalls).toContain("parseTones");
    expect(hookCalls).toContain("plan");
    expect(hookCalls).toContain("configure:music:0.9");
  });
});
