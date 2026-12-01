import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { InspectSynthParams, InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";

export interface SynthAuditionSource {
  version(uri: string): number | undefined;
  generation(uri: string): number | undefined;
  scriptsCurrent(scripts: Readonly<Record<string, number>>): boolean;
  settled(): Promise<void>;
  changed(): Promise<void>;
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
  | { outcome: "ready"; synth: Record<string, unknown>; audio: RenderSynthResult }
  | { outcome: "superseded" | "rejected" };

const ATTEMPTS = 4;

export async function resolveSynthAudition(
  source: SynthAuditionSource,
  edit: SynthAuditionEdit,
): Promise<SynthAuditionResolution> {
  const { uri, line, version } = edit;
  const moved = () =>
    source.generation(uri) !== edit.generation || (source.version(uri) ?? Number.NEGATIVE_INFINITY) > version;
  const current = () => source.generation(uri) === edit.generation && source.version(uri) === version;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    await source.settled();
    if (moved()) return { outcome: "superseded" };
    if (!current()) {
      await source.changed();
      continue;
    }
    const result = await source.inspect({ uri, line, sourceVersion: version });
    if (moved()) return { outcome: "superseded" };
    if (result === undefined) continue;
    const compiling = result !== null && "compileUri" in result ? result : undefined;
    const target: InspectSynthResult = compiling ? compiling.target : (result as InspectSynthResult);
    if (compiling && !target?.diagnostic) {
      await source.compile(compiling.compileUri);
      continue;
    }
    if (!target?.synth || target.diagnostic || target.uri !== uri || target.version !== version) {
      return { outcome: "rejected" };
    }
    const audio = await source.render(target.synth as unknown as Synth, edit.sampleRate);
    if (!current() || !source.scriptsCurrent(target.scripts ?? { [uri]: version })) return { outcome: "superseded" };
    return audio ? { outcome: "ready", synth: target.synth, audio } : { outcome: "rejected" };
  }
  return { outcome: moved() ? "superseded" : "rejected" };
}
