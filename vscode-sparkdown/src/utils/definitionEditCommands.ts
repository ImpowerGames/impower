import { SYNTH_TYPE } from "@impower/sparkdown/src/compiler/inspector";

export interface DefinitionEditCommand {
  command: string;
  type: string;
}

export const definitionEditCommands: readonly DefinitionEditCommand[] = [
  { command: "sparkdown.editSynth", type: SYNTH_TYPE },
];
