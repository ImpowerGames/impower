import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type {
  SimulationError,
  SimulationFailure,
} from "@impower/sparkdown/src/route";
import { profile } from "../../utils/profile";
import { programIdentity, type IdentifiableProgram } from "../../utils/programIdentity";

export interface StartPointRoute {
  checkpoint?: string;
  address?: ProgramAddress | null;
  programId?: string;
  failure?: SimulationFailure;
  errors?: SimulationError[];
  recordsArrivals?: boolean;
}

export interface StartableGame {
  readonly program: IdentifiableProgram;
  readonly startAddress: ProgramAddress | null | undefined;
  simulateFlow: string | null | undefined;
  jumpStartOf(address: ProgramAddress): string;
  simulation: string | undefined;
  simulationFailure: SimulationFailure | undefined;
  readonly routeErrors: SimulationError[];
  readonly passedSceneJump: boolean;
  load(checkpoint: string): boolean;
  simulate(): unknown;
}

const simulatedAgain = (
  game: StartableGame,
  checkpoint: string,
  errors: SimulationError[],
): SimulationError[] => {
  game.simulate();
  if (game.simulation === "success") {
    return game.routeErrors;
  }
  game.load(checkpoint);
  return errors;
};

export function putAtStartPoint(
  game: StartableGame,
  route: StartPointRoute | undefined,
  profilerId?: string,
): SimulationError[] {
  const mark = (profilerId ? profilerId + " " : "") + "game/simulate";
  profile("start", mark);
  const {
    checkpoint,
    address: simulatedAddress,
    programId,
    failure,
    errors,
    recordsArrivals,
  } = route ?? {};
  let raised: SimulationError[] = [];
  const startAddress = game.startAddress;
  const answersThisRun =
    startAddress != null &&
    simulatedAddress === startAddress &&
    programId != null &&
    programId === programIdentity(game.program);
  if (answersThisRun) {
    if (checkpoint) {
      if (game.load(checkpoint)) {
        raised =
          recordsArrivals && game.passedSceneJump
            ? simulatedAgain(game, checkpoint, errors ?? [])
            : (errors ?? []);
      } else {
        game.simulate();
        raised = game.routeErrors;
      }
    } else {
      game.simulateFlow = game.jumpStartOf(startAddress);
      game.simulation = "fail";
      game.simulationFailure = failure;
      raised = errors ?? [];
    }
  } else {
    game.simulate();
    raised = game.routeErrors;
  }
  profile("end", mark);
  return raised;
}
