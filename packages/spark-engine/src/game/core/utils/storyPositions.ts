import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  START_FLOW_NAME,
  SymbolKind,
} from "@impower/sparkdown/src/program/ProgramSymbols";
import type { Literal, StartFailure, Vm } from "@impower/sparkdown/src/vm";

export type PositionedVm = Pick<Vm, "standing" | "stack" | "start">;

export interface StoryPositions {
  previous(): ProgramAddress | undefined;
  current(): ProgramAddress | undefined;
  scene(): string | undefined;
  stack(): readonly ProgramAddress[];
  jumpTo(
    address: ProgramAddress,
    args?: readonly Literal[],
  ): StartFailure | null;
  startsAwayFromStart(flow: string): boolean;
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
  jumpTo: (address, args) => {
    const started = vm.start(
      address === TOP_LEVEL_START
        ? { kind: "beginning" }
        : { kind: "address", address, ...(args ? { args } : {}) },
    );
    return started.ok ? null : started.failure;
  },
  startsAwayFromStart: (flow) => {
    const symbol = root.table.symbolIds.get(flow);
    if (symbol === undefined) {
      return false;
    }
    const kind = root.kindOf(symbol);
    return (
      kind === SymbolKind.Branch ||
      (kind === SymbolKind.Scene &&
        (flow !== START_FLOW_NAME || Boolean(root.tables?.luauEntry)))
    );
  },
});
