import {
  SetRoutePinsMessage,
  type RoutePin,
} from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import { DisableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/DisableGameDebugMessage";
import { EnableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/EnableGameDebugMessage";
import { SetGameBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameBreakpointsMessage";
import { SetGameDataBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameDataBreakpointsMessage";
import { SetGameFunctionBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameFunctionBreakpointsMessage";
import { SetGameStartingValuesMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameStartingValuesMessage";
import {
  SetStartingDisplayModeMessage,
  type StartingDisplayMode,
} from "@impower/spark-engine/src/game/core/classes/messages/SetStartingDisplayModeMessage";
import type { StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
import { SetPreviewAudioMessage } from "../main/workers/messages/SetPreviewAudioMessage";
import type { WorkerGameLink } from "../main/workers/WorkerGameLink";
import { reportUnlessRestarted } from "./reportUnlessRestarted";

export interface GamePlayerOptions {
  workspace?: string;
  startFrom?: { file: string; line: number } | null;
  breakpoints?: { file: string; line: number }[];
  routePins?: RoutePin[];
  functionBreakpoints?: { name: string }[];
  dataBreakpoints?: { dataId: string }[];
  debugging?: boolean;
  startingValues?: StartingValues;
  startingDisplayMode?: StartingDisplayMode;
}

export function restoreWorkerDebugger(
  link: WorkerGameLink,
  playAudio: boolean,
  options: GamePlayerOptions | undefined,
) {
  const sent: Promise<unknown>[] = [
    link.request(SetPreviewAudioMessage.type, { enabled: playAudio }),
  ];
  if (options?.startingValues) {
    sent.push(
      link.request(SetGameStartingValuesMessage.type, {
        values: options.startingValues,
      }),
    );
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
  if (options?.routePins?.length) {
    sent.push(
      link.request(SetRoutePinsMessage.type, { pins: options.routePins }),
    );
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
