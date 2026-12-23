import type { StoredCheckpoint } from "@impower/spark-engine/src/game/core/classes/CheckpointStore";
import type { Message } from "@impower/jsonrpc/src/common/types/Message";
import type { GameEnding } from "@impower/spark-engine/src/game/core/types/GameEnding";
import type { PreviewRoute } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type { SimulationFailure } from "@impower/sparkdown/src/route";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { resolvePreviewPoint, type PreviewFrom, type PreviewPoint } from "./resolvePreviewPoint";

export interface DisplayingGame {
  readonly state: string;
  readonly previewFrom: PreviewFrom | undefined;
  readonly previewAddress: ProgramAddress | undefined;
  readonly previewedAddress: ProgramAddress | undefined;
  reportsExecutedLines: boolean;
  simulateFlow: string | null | undefined;
  simulation: string | undefined;
  simulationFailure: SimulationFailure | undefined;
  previewRoute: PreviewRoute | undefined;
  previewEnding: GameEnding | null | undefined;
  markPreviewing(previewAddress?: ProgramAddress): void;
  jumpStartOf(address: ProgramAddress): string;
  load(checkpoint: string): unknown;
  loadCheckpoint(checkpoint: StoredCheckpoint): unknown;
  connect(
    send: (message: Message, transfer?: ArrayBuffer[]) => void,
  ): Promise<void>;
  redisplay?(
    send: (message: Message, transfer?: ArrayBuffer[]) => void,
    moved?: boolean,
  ): Promise<void>;
  beatOnlyRefusal?(cursor: ProgramAddress | null | undefined): string | null;
  standsForMoveTo?(cursor: ProgramAddress | null | undefined): boolean;
  preview(
    file: string,
    line: number,
    runFrom?: ProgramAddress,
    address?: ProgramAddress,
    options?: { playId?: number },
  ): Promise<ProgramAddress | null>;
  module: {
    ui: {
      forgetDisplayedImages(): void;
      sweepReconcile(): void;
      losesOwnContent?(): boolean;
    };
  };
}

export type DisplayPath =
  | { beatOnly: true }
  | { beatOnly: false; refused: string };

export interface DisplayRequest {
  program: SparkProgram;
  programChanged: boolean;
  file: string;
  line: number;
  address?: ProgramAddress;
  relocate?: (from: PreviewFrom) => PreviewFrom;
  speculative: boolean;
  checkpoint?: string | StoredCheckpoint;
  simulationFailure?: SimulationFailure;
  route?: PreviewRoute;
  ending?: GameEnding;
  runFrom?: ProgramAddress;
  beatOnly?: true | string;
  playId?: number;
  onPath?: (path: DisplayPath) => void;
  send: (message: Message, transfer?: ArrayBuffer[]) => void;
  superseded: () => boolean;
}

export async function displayPreviewFrom(
  game: DisplayingGame,
  request: DisplayRequest,
): Promise<boolean> {
  const { program, programChanged, superseded } = request;
  const point = resolvePreviewPoint(
    program,
    { file: request.file, line: request.line, address: request.address },
    programChanged,
    game,
    request.relocate,
  );
  if (point.repeat && request.playId == null) {
    await game.preview(
      point.from.file,
      point.from.line,
      undefined,
      point.from.address,
    );
    if (superseded()) {
      return false;
    }
    game.module.ui.sweepReconcile();
    return true;
  }

  return displayPoint(game, request, point);
}

async function displayPoint(
  game: DisplayingGame,
  request: DisplayRequest,
  point: PreviewPoint,
): Promise<boolean> {
  const { speculative, send, superseded } = request;
  const validPreviewFrom = point.from;
  const resolvedPreviewAddress = point.address;
  const validPreviewAddress = point.validAddress;

  let path = classifyPath(game, request, resolvedPreviewAddress);

  game.reportsExecutedLines = !speculative;
  game.markPreviewing(resolvedPreviewAddress ?? undefined);
  game.module.ui.forgetDisplayedImages();
  const checkpoint = request.checkpoint;
  game.previewRoute = checkpoint ? request.route : undefined;
  game.previewEnding = checkpoint ? request.ending : undefined;
  if (typeof checkpoint === "string" && checkpoint) {
    game.load(checkpoint);
  } else if (checkpoint && typeof checkpoint === "object") {
    game.loadCheckpoint(checkpoint);
  } else {
    if (validPreviewAddress != null) {
      game.simulateFlow = game.jumpStartOf(validPreviewAddress);
    }
    game.simulation = "fail";
    game.simulationFailure = request.simulationFailure;
  }
  const moved =
    !path.beatOnly &&
    request.beatOnly === true &&
    path.refused === "checkpoint" &&
    game.standsForMoveTo?.(resolvedPreviewAddress) === true;
  if (moved) {
    path = { beatOnly: true };
  }
  request.onPath?.(path);
  if (path.beatOnly) {
    await game.redisplay!(send, moved);
  } else {
    await game.connect(send);
  }
  if (superseded()) {
    return false;
  }
  await game.preview(
    validPreviewFrom.file,
    validPreviewFrom.line,
    request.runFrom,
    validPreviewFrom.address,
    request.playId != null ? { playId: request.playId } : undefined,
  );
  if (superseded()) {
    return false;
  }
  if (path.beatOnly && request.playId == null && game.module.ui.losesOwnContent?.()) {
    return displayPoint(game, { ...request, beatOnly: "content" }, point);
  }
  game.module.ui.sweepReconcile();
  return true;
}

function classifyPath(
  game: DisplayingGame,
  request: DisplayRequest,
  cursor: ProgramAddress | null | undefined,
): DisplayPath {
  if (request.beatOnly !== true) {
    return { beatOnly: false, refused: request.beatOnly ?? "unoffered" };
  }
  if (!game.redisplay || !game.beatOnlyRefusal) {
    return { beatOnly: false, refused: "unoffered" };
  }
  const refused = game.beatOnlyRefusal(cursor);
  return refused ? { beatOnly: false, refused } : { beatOnly: true };
}
