import type {
  DefinitionLookupResult,
  DefinitionPoint,
  DefinitionTarget,
} from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";

export interface DefinitionPreparation<T extends DefinitionTarget, R> {
  ready(target: T): boolean;
  prepare(target: T): Promise<R | undefined>;
}

export interface DefinitionSettleSource<T extends DefinitionTarget, R> extends DefinitionPreparation<T, R> {
  version(uri: string): number | undefined;
  generation(uri: string): number | undefined;
  settled(): Promise<void>;
  reached(uri: string, version: number, generation: number | undefined): Promise<void>;
  inspect(params: DefinitionPoint): Promise<DefinitionLookupResult<T>>;
  compile(uri: string): Promise<unknown>;
}

export interface DefinitionSettleEdit {
  uri: string;
  line: number;
  version: number;
  generation?: number;
}

export type DefinitionSettlement<T extends DefinitionTarget, R> =
  | { outcome: "ready"; target: T; prepared: R; scripts: Record<string, number> }
  | { outcome: "superseded" | "rejected" };

const ATTEMPTS = 4;

export function waitForVersion(
  source: Pick<DefinitionSettleSource<DefinitionTarget, unknown>, "version" | "generation">,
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

export const scriptsAt = (source: Pick<DefinitionSettleSource<DefinitionTarget, unknown>, "version">, scripts: Readonly<Record<string, number>>) =>
  Object.entries(scripts).every(([uri, version]) => source.version(uri) === version);

export async function resolveDefinitionAt<T extends DefinitionTarget, R>(
  source: DefinitionSettleSource<T, R>,
  edit: DefinitionSettleEdit,
): Promise<DefinitionSettlement<T, R>> {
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
    const target: T | null = compiling ? compiling.target : (result as T | null);
    if (compiling && !target?.diagnostic) {
      await source.compile(compiling.compileUri);
      continue;
    }
    if (!target || !source.ready(target) || target.diagnostic || target.uri !== uri || target.version !== version) {
      return { outcome: "rejected" };
    }
    const scripts = target.scripts ?? { [uri]: version };
    const prepared = await source.prepare(target);
    if (!current() || !scriptsAt(source, scripts)) return { outcome: "superseded" };
    return prepared ? { outcome: "ready", target, prepared, scripts } : { outcome: "rejected" };
  }
  return { outcome: moved() ? "superseded" : "rejected" };
}
