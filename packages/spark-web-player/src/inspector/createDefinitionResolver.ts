import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { buildDefinesContext, readRuntimeDefine } from "@impower/spark-engine/src/game/core/utils/buildContextFromStory";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import type { TypedDefinitionResolver } from "@impower/sparkdown/src/compiler/types/DefinitionInspection";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { createStoryVm } from "@impower/sparkdown/src/program/storyVm/StoryVm";
import type { Define, Host } from "@impower/sparkdown/src/vm";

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

export function createDefinitionResolver(currentGame?: () => Game | undefined): TypedDefinitionResolver {
  const programs = new WeakMap<SparkProgram, {
    defines: readonly Define[];
    defaults: Map<string, Record<string, unknown> | undefined>;
  }>();
  return (type: string, program: SparkProgram, binding: string): Record<string, unknown> | undefined => {
    const game = currentGame?.();
    if (game?.program === program && game.context[type]) {
      const defaults = getContextEntry(game.context, type, "$default");
      return binding === "$default" ? defaults : readBinding(game.vm.defines(), program, binding, defaults);
    }
    if (!program.chunks) return undefined;
    let compiled = programs.get(program);
    if (!compiled) {
      compiled = { defines: createStoryVm(program.chunks, DEFINES_HOST).vm.defines(), defaults: new Map() };
      programs.set(program, compiled);
    }
    if (!compiled.defaults.has(type)) {
      compiled.defaults.set(type, getContextEntry(buildDefinesContext(compiled.defines, type), type, "$default"));
    }
    const defaults = compiled.defaults.get(type);
    return binding === "$default" ? defaults : readBinding(compiled.defines, program, binding, defaults);
  };
}
