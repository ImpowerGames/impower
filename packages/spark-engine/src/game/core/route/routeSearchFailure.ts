import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  lastSearchStats,
  type SimulationError,
} from "@impower/sparkdown/src/route";
import type { SimulationFailure } from "../classes/messages/GameExecutedMessage";
import { ErrorType } from "../enums/ErrorType";
import type { ProgramView } from "../program/ProgramView";

export const searchErrorsIn = (view: ProgramView): SimulationError[] =>
  lastSearchStats.errors.map(({ message, address }) => ({
    message,
    type: ErrorType.Error,
    location: view.documentLocation(view.scriptLocationOf(address)),
  }));

export const routeSearchFailure = (
  view: ProgramView,
  to: ProgramAddress | null | undefined,
): SimulationFailure => {
  if (to == null || view.locationOf(to) === undefined) {
    return "unroutable";
  }
  if (lastSearchStats.endReason === "exhausted") {
    return "exhausted";
  }
  return lastSearchStats.endReason === "errored" ? "errored" : "timeout";
};
