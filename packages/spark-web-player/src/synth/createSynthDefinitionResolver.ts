import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { buildDefinesContext, readRuntimeDefine } from "@impower/spark-engine/src/game/core/utils/buildContextFromStory";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { getContextEntry } from "@impower/sparkdown/src/compiler/utils/getContextEntry";
import { SYNTH_TYPE } from "@impower/sparkdown/src/compiler/utils/synthDeclarationAt";
import { ProgramStory } from "@impower/sparkdown/src/program/ProgramStory";

export function createSynthDefinitionResolver(currentGame?: () => Game | undefined) {
  const programs = new WeakMap<SparkProgram, {
    story: ProgramStory;
    defaults: Record<string, unknown> | undefined;
  }>();
  return (program: SparkProgram, binding: string): Record<string, unknown> | undefined => {
    const game = currentGame?.();
    if (game?.program === program && game.context[SYNTH_TYPE]) {
      const defaults = getContextEntry(game.context, SYNTH_TYPE, "$default");
      return binding === "$default" ? defaults : readRuntimeDefine(game.story, binding, defaults);
    }
    if (!program.chunks) return undefined;
    let compiled = programs.get(program);
    if (!compiled) {
      const story = new ProgramStory(program.chunks);
      const defaults = getContextEntry(buildDefinesContext(story, SYNTH_TYPE), SYNTH_TYPE, "$default");
      compiled = { story, defaults };
      programs.set(program, compiled);
    }
    return binding === "$default" ? compiled.defaults
      : readRuntimeDefine(compiled.story, binding, compiled.defaults);
  };
}
