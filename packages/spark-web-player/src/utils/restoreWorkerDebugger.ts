import {
  SetRoutePinsMessage,
  type SetRoutePinsParams,
} from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import { DisableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/DisableGameDebugMessage";
import { EnableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/EnableGameDebugMessage";
import { SetGameBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameBreakpointsMessage";
import { SetGameDataBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameDataBreakpointsMessage";
import { SetGameFunctionBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameFunctionBreakpointsMessage";
import {
  SetGameStartingValuesMessage,
  type SetGameStartingValuesParams,
} from "@impower/spark-engine/src/game/core/classes/messages/SetGameStartingValuesMessage";
import {
  SetStartingDisplayModeMessage,
  type StartingDisplayMode,
} from "@impower/spark-engine/src/game/core/classes/messages/SetStartingDisplayModeMessage";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type { StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
import { SetPreviewAudioMessage } from "../main/workers/messages/SetPreviewAudioMessage";
import type { WorkerGameLink } from "../main/workers/WorkerGameLink";
import { reportUnlessRestarted } from "./reportUnlessRestarted";

export interface GamePlayerOptions {
  workspace?: string;
  startFrom?: { file: string; line: number } | null;
  breakpoints?: { file: string; line: number }[];
  functionBreakpoints?: { name: string }[];
  dataBreakpoints?: { dataId: string }[];
  debugging?: boolean;
  startingValues?: StartingValues;
  playedValues?: PlayedValues;
  followPlayedValues?: boolean;
  startingDisplayMode?: StartingDisplayMode;
}

export const gameStartingValues = ({
  startingValues,
  playedValues,
  followPlayedValues,
}: GamePlayerOptions): SetGameStartingValuesParams | undefined =>
  startingValues && {
    values: startingValues,
    ...(playedValues
      ? { played: playedValues, followPlayed: followPlayedValues !== false }
      : {}),
  };

export function restoreWorkerDebugger(
  link: WorkerGameLink,
  playAudio: boolean,
  options: GamePlayerOptions | undefined,
  routeChoices: SetRoutePinsParams,
) {
  const sent: Promise<unknown>[] = [
    link.request(SetPreviewAudioMessage.type, { enabled: playAudio }),
  ];
  const startingValues = gameStartingValues(options ?? {});
  if (startingValues) {
    sent.push(link.request(SetGameStartingValuesMessage.type, startingValues));
  }
  if (options?.startingDisplayMode) {
    sent.push(
      link.request(SetStartingDisplayModeMessage.type, {
        mode: options.startingDisplayMode,
      }),
    );
  }
  if (options?.breakpoints) {
    sent.push(
      link.request(SetGameBreakpointsMessage.type, {
        breakpoints: options.breakpoints,
      }),
    );
  }
  if (routeChoices.pins.length > 0 || routeChoices.played) {
    sent.push(link.request(SetRoutePinsMessage.type, routeChoices));
  }
  if (options?.functionBreakpoints) {
    sent.push(
      link.request(SetGameFunctionBreakpointsMessage.type, {
        functionBreakpoints: options.functionBreakpoints,
      }),
    );
  }
  if (options?.dataBreakpoints) {
    sent.push(
      link.request(SetGameDataBreakpointsMessage.type, {
        dataBreakpoints: options.dataBreakpoints,
      }),
    );
  }
  if (options?.debugging !== undefined) {
    sent.push(
      link.request(
        options.debugging
          ? EnableGameDebugMessage.type
          : DisableGameDebugMessage.type,
        {},
      ),
    );
  }
  for (const request of sent) {
    request.catch((e) => reportUnlessRestarted(e));
  }
}
