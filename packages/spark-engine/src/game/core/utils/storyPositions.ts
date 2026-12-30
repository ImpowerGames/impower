import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { START_FLOW_NAME } from "@impower/sparkdown/src/program/ProgramSymbols";
import type {
  Literal,
  SaveValue,
  StartFailure,
  StartPreset,
  Vm,
} from "@impower/sparkdown/src/vm";
import { instructionAfterChunk, instructionAt } from "./instructionPlaces";

export type PositionedVm = Pick<Vm, "standing" | "stack" | "start" | "applySaveValues">;

export interface StoryPositions {
  previous(): ProgramAddress | undefined;
  current(): ProgramAddress | undefined;
  next(): ProgramAddress | undefined;
  resumes(): readonly ProgramAddress[];
  scene(): string | undefined;
  stack(): readonly ProgramAddress[];
  jumpTo(
    address: ProgramAddress,
    args?: readonly Literal[],
    preset?: StartPreset,
  ): StartFailure | null;
  startFlow(
    flow: string,
    args?: readonly Literal[],
    preset?: StartPreset,
  ): StartFailure | null;
}

export const presetOrder = (values: readonly SaveValue[]): SaveValue[] => {
  const stores = values.map(({ key }) => key).filter((key) => key.startsWith("store:"));
  const within = (key: string): number =>
    key.startsWith("store:")
      ? stores.filter((other) => key.startsWith(`${other}.`) || key.startsWith(`${other}[`)).length
      : 0;
  return values
    .map((value, at) => ({ value, at, within: within(value.key) }))
    .sort((a, b) => a.within - b.within || a.at - b.at)
    .map(({ value }) => value);
};

const continuesRun = ({ draw, turn, visitedAt }: StartPreset): boolean =>
  draw !== undefined || turn !== undefined || visitedAt !== undefined;

export const storyPositions = (
  vm: PositionedVm,
  root: ProgramRoot,
): StoryPositions => {
  const startFlow = (
    flow: string,
    args?: readonly Literal[],
    preset?: StartPreset,
  ): StartFailure | null => {
    const atBeginning = flow === START_FLOW_NAME && !args?.length;
    if (atBeginning && !(preset && continuesRun(preset))) {
      if (preset && preset.values.length > 0) {
        vm.applySaveValues(presetOrder(preset.values));
      }
      return null;
    }
    const started = vm.start(
      atBeginning ? { kind: "beginning" } : { kind: "flow", name: flow, args: args ?? [] },
      preset,
    );
    return started.ok ? null : started.failure;
  };
  return {
    previous: () => vm.standing().previous ?? undefined,
    current: () => vm.standing().at ?? undefined,
    next: () => {
      const { at, restsAfter } = vm.standing();
      return (
        at ??
        (restsAfter === null
          ? undefined
          : instructionAfterChunk(root, restsAfter))
      );
    },
    resumes: () =>
      vm.stack().flatMap((address) => instructionAt(root, address) ?? []),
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
      if (address === TOP_LEVEL_START) {
        return startFlow(START_FLOW_NAME, args, preset);
      }
      const started = vm.start(
        { kind: "address", address, ...(args ? { args } : {}) },
        preset,
      );
      return started.ok ? null : started.failure;
    },
    startFlow,
  };
};
