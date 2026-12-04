import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { START_FLOW_NAME } from "@impower/sparkdown/src/program/ProgramSymbols";
import type { Literal, StartFailure, StartPreset, Vm } from "@impower/sparkdown/src/vm";

export type PositionedVm = Pick<Vm, "standing" | "stack" | "start" | "applySaveValues">;

export interface StoryPositions {
  previous(): ProgramAddress | undefined;
  current(): ProgramAddress | undefined;
  scene(): string | undefined;
  stack(): readonly ProgramAddress[];
  jumpTo(
    address: ProgramAddress,
    args?: readonly Literal[],
    preset?: StartPreset,
  ): StartFailure | null;
}

export const storyPositions = (
  vm: PositionedVm,
  root: ProgramRoot,
): StoryPositions => ({
  previous: () => vm.standing().previous ?? undefined,
  current: () => vm.standing().at ?? undefined,
  scene: () => {
    const standing = vm.standing();
    if (standing.status === "stopped" || standing.status === "choosing") {
      return undefined;
    }
    const address = standing.at ?? standing.restsAfter ?? standing.previous;
    return address === null ? undefined : root.sceneAt(address);
  },
  stack: () => vm.stack(),
  jumpTo: (address, args, preset) => {
    if (address === TOP_LEVEL_START && !args?.length) {
      if (preset && preset.values.length > 0) {
        vm.applySaveValues(preset.values);
      }
      return null;
    }
    const started = vm.start(
      address !== TOP_LEVEL_START
        ? { kind: "address", address, ...(args ? { args } : {}) }
        : { kind: "flow", name: START_FLOW_NAME, args: args! },
      preset,
    );
    return started.ok ? null : started.failure;
  },
});
