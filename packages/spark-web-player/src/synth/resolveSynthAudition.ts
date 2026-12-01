import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { InspectSynthParams, InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";

export interface SynthAuditionSource {
  version(uri: string): number | undefined;
  generation(uri: string): number | undefined;
  settled(): Promise<void>;
  reached(uri: string, version: number, generation: number | undefined): Promise<void>;
  inspect(params: InspectSynthParams): Promise<SynthLookupResult>;
  compile(uri: string): Promise<unknown>;
  render(synth: Synth, sampleRate: number): Promise<RenderSynthResult | undefined>;
}

export interface SynthAuditionEdit {
  uri: string;
  line: number;
  version: number;
  generation?: number;
  sampleRate: number;
}

export type SynthAuditionResolution =
  | { outcome: "ready"; synth: Record<string, unknown>; audio: RenderSynthResult; scripts: Record<string, number> }
  | { outcome: "superseded" | "rejected" };

const ATTEMPTS = 4;

export function waitForVersion(
  source: Pick<SynthAuditionSource, "version" | "generation">,
  subscribe: (wake: () => void) => () => void,
  edit: { uri: string; version: number; generation: number | undefined },
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const arrived = () =>
      source.generation(edit.uri) !== edit.generation ||
      (source.version(edit.uri) ?? Number.NEGATIVE_INFINITY) >= edit.version;
    if (arrived()) {
      resolve();
      return;
    }
    let unsubscribe = () => {};
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    unsubscribe = subscribe(() => {
      if (arrived()) done();
    });
  });
}

export const scriptsAt =(source: Pick<SynthAuditionSource, "version">, scripts: Readonly<Record<string, number>>) =>
  Object.entries(scripts).every(([uri, version]) => source.version(uri) === version);

export async function resolveSynthAudition(
  source: SynthAuditionSource,
  edit: SynthAuditionEdit,
): Promise<SynthAuditionResolution> {
  const { uri, line, version } = edit;
  const moved = () =>
    source.generation(uri) !== edit.generation || (source.version(uri) ?? Number.NEGATIVE_INFINITY) > version;
  const current = () => source.generation(uri) === edit.generation && source.version(uri) === version;
  await source.settled();
  if (!moved() && !current()) {
    await source.reached(uri, version, edit.generation);
    await source.settled();
  }
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (moved()) return { outcome: "superseded" };
    if (!current()) return { outcome: "rejected" };
    const result = await source.inspect({ uri, line, sourceVersion: version });
    if (moved()) return { outcome: "superseded" };
    if (result === undefined) {
      await source.settled();
      continue;
    }
    const compiling = result !== null && "compileUri" in result ? result : undefined;
    const target: InspectSynthResult = compiling ? compiling.target : (result as InspectSynthResult);
    if (compiling && !target?.diagnostic) {
      await source.compile(compiling.compileUri);
      continue;
    }
    if (!target?.synth || target.diagnostic || target.uri !== uri || target.version !== version) {
      return { outcome: "rejected" };
    }
    const scripts = target.scripts ?? { [uri]: version };
    const audio = await source.render(target.synth as unknown as Synth, edit.sampleRate);
    if (!current() || !scriptsAt(source, scripts)) return { outcome: "superseded" };
    return audio ? { outcome: "ready", synth: target.synth, audio, scripts } : { outcome: "rejected" };
  }
  return { outcome: moved() ? "superseded" : "rejected" };
}
