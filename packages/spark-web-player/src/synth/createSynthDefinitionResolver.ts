import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { buildDefinesContext, readRuntimeDefine } from "@impower/spark-engine/src/game/core/utils/buildContextFromStory";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { SYNTH_TYPE } from "@impower/sparkdown/src/compiler/utils/synthDeclarationAt";
import { createStoryVm } from "@impower/sparkdown/src/program/storyVm/StoryVm";
import type { Define, Host, Vm } from "@impower/sparkdown/src/vm";

const DEFINES_HOST: Host = {
  log: () => {},
  unixTime: () => Date.now() / 1000,
  clock: () => performance.now() / 1000,
  localOffset: (unixTime) => -new Date(unixTime * 1000).getTimezoneOffset() * 60,
  progress: () => {},
};

const readBinding = (
  defines: readonly Define[],
  program: SparkProgram,
  binding: string,
  defaults: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined => {
  const parent = program.defineBindings?.get(binding)?.parent;
  if (parent === undefined) return undefined;
  const qualified = `$${parent}_`;
  const name = binding.startsWith(qualified) ? binding.slice(qualified.length) : binding;
  return readRuntimeDefine(defines, name, parent, defaults);
};

export function createSynthDefinitionResolver(currentGame?: () => Game | undefined) {
  const programs = new WeakMap<SparkProgram, {
    defines: readonly Define[];
    defaults: Record<string, unknown> | undefined;
  }>();
  let inspection: Map<Vm, readonly Define[]> | undefined;
  const playingDefines = (vm: Vm): readonly Define[] => {
    if (!inspection) return vm.defines();
    let defines = inspection.get(vm);
    if (!defines) {
      defines = vm.defines();
      inspection.set(vm, defines);
    }
    return defines;
  };
  const resolve = (program: SparkProgram, binding: string): Record<string, unknown> | undefined => {
    const game = currentGame?.();
    if (game?.program === program && game.context[SYNTH_TYPE]) {
      const defaults = getContextEntry(game.context, SYNTH_TYPE, "$default");
      return binding === "$default" ? defaults : readBinding(playingDefines(game.vm), program, binding, defaults);
    }
    if (!program.chunks) return undefined;
    let compiled = programs.get(program);
    if (!compiled) {
      const defines = createStoryVm(program.chunks, DEFINES_HOST).vm.defines();
      const defaults = getContextEntry(buildDefinesContext(defines, SYNTH_TYPE), SYNTH_TYPE, "$default");
      compiled = { defines, defaults };
      programs.set(program, compiled);
    }
    return binding === "$default" ? compiled.defaults
      : readBinding(compiled.defines, program, binding, compiled.defaults);
  };
  return Object.assign(resolve, {
    inspecting<T>(work: () => T): T {
      const outer = inspection;
      inspection = outer ?? new Map();
      try {
        return work();
      } finally {
        inspection = outer;
      }
    },
  });
}
