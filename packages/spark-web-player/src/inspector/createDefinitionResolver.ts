import { ownEntry } from "@impower/spark-engine/src/game/core/utils/ownEntry";
import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { buildDefinesContext, readProgramDefine } from "@impower/sparkdown/src/compiler/context";
import type { SparkProgram, TypedDefinitionResolver } from "@impower/sparkdown/src/compiler/types";
import { getContextEntry } from "@impower/sparkdown/src/compiler/syntax";
import { STORY_VM_BACKEND, type ProgramVmBackend } from "@impower/sparkdown/src/program/ProgramVmBackend";
import type { Define, Host } from "@impower/sparkdown/src/vm";

const DEFINES_HOST: Host = {
  log: () => {},
  unixTime: () => Date.now() / 1000,
  clock: () => performance.now() / 1000,
  localOffset: (unixTime) => -new Date(unixTime * 1000).getTimezoneOffset() * 60,
  toggleConsole: () => {},
  progress: () => {},
};

export function createDefinitionResolver(
  currentGame?: () => Game | undefined,
  vmBackend: ProgramVmBackend = STORY_VM_BACKEND,
): TypedDefinitionResolver {
  const programs = new WeakMap<SparkProgram, {
    defines: readonly Define[];
    defaults: Map<string, Record<string, unknown> | undefined>;
  }>();
  return (type: string, program: SparkProgram, binding: string): Record<string, unknown> | undefined => {
    const game = currentGame?.();
    if (game?.program === program && ownEntry<unknown>(game.context, type)) {
      const defaults = getContextEntry(game.context, type, "$default");
      return binding === "$default" ? defaults : readProgramDefine(game.vm.defines(), program, binding, defaults);
    }
    if (!program.chunks) return undefined;
    let compiled = programs.get(program);
    if (!compiled) {
      compiled = { defines: vmBackend.create(program.chunks, DEFINES_HOST).vm.defines(), defaults: new Map() };
      programs.set(program, compiled);
    }
    if (!compiled.defaults.has(type)) {
      compiled.defaults.set(type, getContextEntry(buildDefinesContext(compiled.defines, type), type, "$default"));
    }
    const defaults = compiled.defaults.get(type);
    return binding === "$default" ? defaults : readProgramDefine(compiled.defines, program, binding, defaults);
  };
}
