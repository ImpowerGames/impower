import type { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import type { Message } from "@impower/jsonrpc/src/common/types/Message";
import { isRunnableProgram } from "@impower/sparkdown/src/compiler/workspace";
import { programLocator } from "@impower/sparkdown/src/compiler/workspace";
import { isNotification } from "@impower/jsonrpc/src/common/utils/isNotification";
import { isRequest } from "@impower/jsonrpc/src/common/utils/isRequest";
import { DISCONNECTED } from "@impower/spark-engine/src/game/core/classes/Connection";
import { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { StoredCheckpoint } from "@impower/spark-engine/src/game/core/classes/CheckpointStore";
import { GameEncounteredRuntimeErrorMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameEncounteredRuntimeError";
import type { GameEnding } from "@impower/spark-engine/src/game/core/types/GameEnding";
import type {
  PreviewRoute,
  RoutePin,
  RunMenu,
  ScriptSource,
} from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { SetRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import {
  installGameWorker,
  NoGameError,
} from "@impower/spark-engine/src/worker/installGameWorker";
import { AddCompilerFileMessage } from "@impower/sparkdown/src/compiler/messages";
import { RemoveCompilerFileMessage } from "@impower/sparkdown/src/compiler/messages";
import {
  PreviewCompileProgramMessage,
  type PreviewCompileProgramParams,
} from "@impower/sparkdown/src/compiler/messages";
import { SelectCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/messages";
import { SetGameStartingValuesMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameStartingValuesMessage";
import { SetStartingDisplayModeMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetStartingDisplayModeMessage";
import { UpdateCompilerFileMessage } from "@impower/sparkdown/src/compiler/messages";
import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types";
import type { SimulationError } from "@impower/sparkdown/src/route";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { installSparkdownWorker } from "@impower/sparkdown/src/worker/installSparkdownWorker";
import { InspectDefinitionMessage } from "@impower/sparkdown/src/compiler/messages";
import { EditDefinitionMessage } from "@impower/sparkdown/src/compiler/messages";
import { renderSynthOneShot } from "@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot";
import { RenderSynthMessage, TRACK_POINTS } from "./messages/RenderSynthMessage";
import { createDefinitionResolver } from "../../inspector/createDefinitionResolver";
import { profile } from "../../utils/profile";
import { compiledElsewhere } from "../../utils/compiledElsewhere";
import { programIdentity } from "../../utils/programIdentity";
import { editedLines } from "../utils/editedLines";
import {
  planPreviewCompileHint,
  planPreviewHint,
  type PreviewHintState,
} from "../utils/previewHint";
import { workerBeatOnly, type StandingDisplay } from "./classifyDisplay";
import { displayPreviewFrom, type DisplayPath } from "./displayPreviewFrom";
import {
  DisplayPreviewMessage,
  type DisplayPreviewParams,
  type DisplayPreviewResult,
} from "./messages/DisplayPreviewMessage";
import { PreviewHintMessage } from "./messages/PreviewHintMessage";
import { ConnectPlayMessage } from "./messages/ConnectPlayMessage";
import {
  NO_BEAT_REFUSAL,
  OUTSIDE_EVERY_SCENE_REFUSAL,
  PlayMessage,
  type PlayParams,
  type PlayResult,
} from "./messages/PlayMessage";
import { ProgramHeldMessage } from "./messages/ProgramHeldMessage";
import { SetPreviewAudioMessage } from "./messages/SetPreviewAudioMessage";
import { StartPlayMessage } from "./messages/StartPlayMessage";
import { WorkerBusyMessage } from "./messages/WorkerBusyMessage";
import {
  StopPlayMessage,
  type StopPlayParams,
  type StopPlayResult,
} from "./messages/StopPlayMessage";
import { LastRunMessage } from "./messages/LastRunMessage";
import { EditSaveMessage } from "./messages/EditSaveMessage";
import { SaveHereMessage } from "./messages/SaveHereMessage";
import { SaveRefusalsMessage } from "./messages/SaveRefusalsMessage";
import { PlayableSaveMessage } from "./messages/PlayableSaveMessage";
import { SaveListingMessage } from "./messages/SaveListingMessage";
import { SaveStartingValuesMessage } from "./messages/SaveStartingValuesMessage";
import { putAtStartPoint } from "./putAtStartPoint";
import { spansHold, startRefusalAt } from "../utils/startRefusal";
import { planRouteForSelection, routeGameTo } from "./planRouteForSelection";
import {
  RouteSearchLog,
  type RouteSearchOutcome,
  type RouteSearchReportTarget,
} from "./RouteSearchLog";
import { searchRouteFor } from "./searchRouteTo";
import { watchExecution } from "./watchExecution";

interface DisplayableProgram {
  id: string;
  program: SparkProgram;
  log: RouteSearchLog;
  speculative?: true;
}

type StartPoint = { file: string; line: number; address?: ProgramAddress };

const PLAY_SAVES = { saveHistory: 1, savesSceneEntries: true };

export function installPlayerWorker(connection: MessageConnection) {
  const player = {
    putAtStartPoint,
    keptPrograms: (): string[] => [...displayable.keys()],
    lastDisplayPath: (): DisplayPath | undefined => lastPath,
  };
  let lastHint: PreviewHintState | undefined;
  const resolveDefinition = createDefinitionResolver(() => gameState.game);
  connection.addEventListener("message", (e: MessageEvent) => {
    const message = e.data;
    if (InspectDefinitionMessage.isRequest(message)) {
      connection.sendResponse(message, () => {
        const programs = [...displayable.values()].reverse()
          .filter((entry) => !entry.speculative)
          .map((entry) => entry.program);
        if (latestCompile) programs.unshift(latestCompile);
        const displayed = displayedId && displayable.get(displayedId);
        if (displayed && !displayed.speculative) programs.unshift(displayed.program);
        const held = heldId && displayable.get(heldId);
        const owner = held && !held.speculative ? held.program : undefined;
        if (owner) programs.unshift(owner);
        const choices = owner && Object.hasOwn(owner.scripts, message.params.uri)
          ? [...programs.filter(program => program.uri === owner.uri), ...programs.filter(program => program.uri !== owner.uri)]
          : programs;
        return compiler.inspectDefinition(message.params, choices, resolveDefinition);
      });
      return;
    }
    if (EditDefinitionMessage.isRequest(message)) {
      connection.sendResponse(message, () => compiler.editDefinition(message.params));
      return;
    }
    if (RenderSynthMessage.isRequest(message)) {
      const { synth, sampleRate } = message.params;
      let buffer: ReturnType<typeof renderSynthOneShot>;
      try {
        buffer = renderSynthOneShot(synth, sampleRate);
      } catch (error) {
        connection.sendResponse(message, () => { throw error; });
        return;
      }
      const samples = buffer.soundBuffer;
      const count = Math.min(TRACK_POINTS, buffer.length);
      const sampleTrack = (track: Float32Array) =>
        Array.from({ length: count }, (_, index) =>
          track[Math.floor(index * (track.length - 1) / Math.max(1, count - 1))] ?? 0,
        );
      connection.sendResponse(message, {
        samples,
        sampleRate,
        envelope: sampleTrack(buffer.volumeBuffer),
        pitch: sampleTrack(buffer.pitchBuffer),
      }, [samples.buffer]);
      return;
    }
    if (!message) {
      return;
    }
    if (
      AddCompilerFileMessage.type.is(message) ||
      UpdateCompilerFileMessage.type.is(message) ||
      RemoveCompilerFileMessage.type.is(message)
    ) {
      lastHint = undefined;
      return;
    }
    if (SelectCompilerDocumentMessage.type.is(message)) {
      sendPreviewHint(message.params);
    }
    if (PreviewCompileProgramMessage.type.isRequest(message)) {
      sendPreviewCompileHint(message.params);
    }
    if (
      SetGameStartingValuesMessage.type.isRequest(message) ||
      SetStartingDisplayModeMessage.type.isRequest(message)
    ) {
      routeSearches.forget();
      for (const entry of displayable.values()) {
        entry.log.forget();
      }
      displayedId = undefined;
    }
  });

  const compilerState = installSparkdownWorker(connection, {
    summarize: true,
  });
  const gameState = installGameWorker(connection);
  const compiler = compilerState.compiler;

  compiler.configure({
    seedBuiltinsIntoStory: true,
  });

  const source: ScriptSource = {
    lineText: (uri, line) => compiler.documents.get(uri)?.getLineText(line),
    structure: (uri) => compiler.structureOf(uri),
  };
  gameState.scriptLineText = source.lineText;

  let routeSearches = new RouteSearchLog();

  let routePins: RoutePin[] = [];

  const searchRealRouteIn =
    (log: RouteSearchLog) => (game: Game, to: ProgramAddress) =>
      searchRouteFor(game, to, log, {
        profilerId: compiler.profilerId,
        source,
      });

  const displayable = new Map<string, DisplayableProgram>();
  let latestCompile: SparkProgram | undefined;
  let canonicalId: string | undefined;
  const nameableRealIds: string[] = [];
  const newestSuggestionIds: string[] = [];
  const newestElsewhereIds: string[] = [];
  let shownSuggestionId: string | undefined;
  let displayedId: string | undefined;
  let requestedId: string | undefined;
  let heldId: string | undefined;

  const pageHolds = (id: string | undefined) => {
    if (id) {
      heldId = id;
    }
    const at = id ? nameableRealIds.indexOf(id) : -1;
    if (at > 0) {
      nameableRealIds.splice(0, at);
    }
  };

  const retain = (entry: DisplayableProgram) => {
    displayable.set(entry.id, entry);
  };
  const releaseUnneeded = () => {
    const held = gameState.game?.program;
    for (const [id, entry] of displayable) {
      if (
        id !== canonicalId &&
        !nameableRealIds.includes(id) &&
        !newestSuggestionIds.includes(id) &&
        !newestElsewhereIds.includes(id) &&
        id !== shownSuggestionId &&
        id !== displayedId &&
        id !== requestedId &&
        id !== heldId &&
        entry.program !== held
      ) {
        displayable.delete(id);
      }
    }
  };

  let gameTouches = 0;
  let takeovers = 0;
  type GameHolder = {
    file: string;
    line: number;
    beatOnly: boolean;
    settled: Promise<void>;
    settle: () => void;
  };
  let holder: GameHolder | undefined;
  const heldBack: (() => void)[] = [];
  const whenGameFree = (work: () => void) => {
    if (holder?.beatOnly) {
      heldBack.push(work);
    } else {
      work();
    }
  };
  const freeGame = () => {
    const released = holder;
    holder = undefined;
    while (!holder && heldBack.length > 0) {
      try {
        heldBack.shift()!();
      } catch (e) {
        console.error(e);
      }
    }
    released?.settle();
  };
  const takeOverGame = (at: { file: string; line: number }) => {
    takeovers += 1;
    freeGame();
    let settle!: () => void;
    const held: GameHolder = {
      file: at.file,
      line: at.line,
      beatOnly: false,
      settled: new Promise<void>((resolve) => (settle = resolve)),
      settle: () => settle(),
    };
    holder = held;
    return {
      held,
      takeover: takeovers,
      release: () => {
        if (holder === held) {
          freeGame();
        }
        held.settle();
      },
    };
  };

  const updateGameProgram = (game: Game, program: SparkProgram) => {
    gameTouches += 1;
    profile("start", compiler.profilerId + " " + "game/update");
    game.updateProgram(program);
    profile("end", compiler.profilerId + " " + "game/update");
  };

  let previewAudio = false;

  const createOrUpdateGame = (program: SparkProgram) => {
    const profilerId = compiler.profilerId;
    if (!gameState.hasStartingValues() && compiler.config.startingValues) {
      gameState.setStartingValues(compiler.config.startingValues);
    }
    if (!gameState.game) {
      profile("start", profilerId + " " + "game/create");
      gameState.game = gameState.createGame({ program });
      gameState.game.setRoutePins(routePins);
      gameState.game.setPreviewAudio(previewAudio);
      profile("end", profilerId + " " + "game/create");
    } else if (gameState.game.program !== program) {
      updateGameProgram(gameState.game, program);
    }
    return gameState.game;
  };

  let routingTo: { file: string; line: number } | null = null;

  compiler.addEventListener("compiler/didCompile", (params) => {
    latestCompile = params.program;
    if (params.program.startFrom) {
      compiler.config.startFrom = params.program.startFrom;
    }
    if (
      params.produced &&
      compiledElsewhere(params.program, params.program.startFrom)
    ) {
      const entry: DisplayableProgram = {
        id: programIdentity(params.program)!,
        program: params.program,
        log: new RouteSearchLog(),
      };
      if (newestElsewhereIds.at(-1) !== entry.id) {
        newestElsewhereIds.push(entry.id);
        if (newestElsewhereIds.length > 2) {
          newestElsewhereIds.shift();
        }
      }
      if (!displayable.has(entry.id)) {
        retain(entry);
      }
      releaseUnneeded();
      return;
    }
    routingTo = params.program.startFrom ?? null;
    if (!params.produced) {
      return;
    }
    const log = new RouteSearchLog();
    routeSearches = log;
    const entry: DisplayableProgram = {
      id: programIdentity(params.program)!,
      program: params.program,
      log,
    };
    canonicalId = entry.id;
    if (nameableRealIds.at(-1) !== entry.id) {
      nameableRealIds.push(entry.id);
    }
    retain(entry);
    releaseUnneeded();

    whenGameFree(() => {
      gameTouches += 1;
      const game = createOrUpdateGame(params.program);
      if (params.program.startFrom) {
        profile("start", compiler.profilerId + " " + "game/setStartFrom");
        game.setStartFrom(params.program.startFrom, "last");
        profile("end", compiler.profilerId + " " + "game/setStartFrom");
        const to = game.startAddress;
        if (to != null) {
          searchRealRouteIn(log)(game, to);
          log.report(params, to);
        }
      }
    });
  });

  compiler.addEventListener("compiler/didPreviewCompile", (params) => {
    routingTo = params.startFrom;
    const profilerId = compiler.profilerId;
    if (!params.produced) {
      return;
    }
    const log = new RouteSearchLog();
    whenGameFree(() => {
      gameTouches += 1;
      const game = createOrUpdateGame(params.program);
      profile("start", profilerId + " " + "game/setStartFrom");
      game.setStartFrom(params.startFrom, "last");
      profile("end", profilerId + " " + "game/setStartFrom");
      const to = game.startAddress;
      if (to != null) {
        searchRouteFor(game, to, log, { profilerId, source });
        log.report(params, to);
      }
    });
    const entry: DisplayableProgram = {
      id: programIdentity(params.program)!,
      program: params.program,
      log,
      speculative: true,
    };
    newestSuggestionIds.push(entry.id);
    if (newestSuggestionIds.length > 2) {
      newestSuggestionIds.shift();
    }
    retain(entry);
    releaseUnneeded();
  });

  compiler.addEventListener("compiler/didRemove", (params) => {
    if (compiler.config.startFrom?.file === params.textDocument.uri) {
      compiler.config.startFrom = undefined;
    }
  });

  compiler.addEventListener("compiler/didSelect", (params) => {
    routingTo = {
      file: params.textDocument.uri,
      line: params.selectedRange.start.line,
    };
    if (gameState.game) {
      compiler.config.startFrom = {
        file: params.textDocument.uri,
        line: params.selectedRange.start.line,
      };
    }
    const log = routeSearches;
    const kept = canonicalId ? displayable.get(canonicalId) : undefined;
    whenGameFree(() => {
      const running = gameState.running != null;
      if (!running) {
        gameTouches += 1;
        if (kept && gameState.game && gameState.game.program !== kept.program) {
          createOrUpdateGame(kept.program);
          releaseUnneeded();
        }
      }
      planRouteForSelection(params, {
        game: gameState.game,
        running,
        searchRouteTo: searchRealRouteIn(log),
        routeSearches: log,
        profilerId: compiler.profilerId,
      });
    });
  });

  const sendPreviewHint = (params: {
    textDocument: { uri: string };
    selectedRange: { start: { line: number } };
  }) => {
    try {
      const canonical = canonicalId ? displayable.get(canonicalId) : undefined;
      const program = canonical?.program;
      if (!program?.sceneAssets) {
        return;
      }
      const plan = planPreviewHint(
        program,
        params.textDocument.uri,
        params.selectedRange.start.line,
        lastHint,
      );
      if (!plan) {
        return;
      }
      lastHint = plan.state;
      connection.sendNotification(PreviewHintMessage.type, {
        cursor: plan.cursor,
        near: plan.near,
        rest: plan.rest,
      });
    } catch (e) {
      console.warn("Could not prefetch the selected scene's images:", e);
    }
  };

  const sendPreviewCompileHint = (params: PreviewCompileProgramParams) => {
    try {
      const program = canonicalId
        ? displayable.get(canonicalId)?.program
        : undefined;
      const document = compiler.documents.get(params.textDocument.uri);
      if (!program || document?.version !== params.textDocument.version) {
        return;
      }
      const cursor = planPreviewCompileHint(
        program,
        params.textDocument.uri,
        editedLines(document, params.contentChanges),
      );
      if (cursor.length > 0) {
        connection.sendNotification(PreviewHintMessage.type, {
          cursor,
          near: [],
          rest: null,
        });
      }
    } catch (e) {
      console.warn("Could not prefetch the suggestion's images:", e);
    }
  };

  let displays = 0;

  let standing: StandingDisplay | undefined;
  let lastPath: DisplayPath | undefined;

  let displayErrors: SimulationError[] | undefined;

  const sendToPage = (message: Message, transfer?: ArrayBuffer[]) => {
    const game = gameState.game;
    if (!game || (!isRequest(message) && !isNotification(message))) {
      return;
    }
    if (
      displayErrors &&
      GameEncounteredRuntimeErrorMessage.type.isNotification(message)
    ) {
      const { message: text, type, location } = message.params;
      displayErrors.push({ message: text, type, location });
      return;
    }
    if (gameState.running) {
      if (isRequest(message)) {
        game.connection.receive({
          jsonrpc: "2.0",
          id: message.id,
          method: message.method,
          error: { code: DISCONNECTED, message: "PLAY's game holds the page" },
        } as Message);
      }
      return;
    }
    connection.postMessage(message, transfer);
  };

  type RouteReport = {
    checkpoint?: string | StoredCheckpoint;
    simulatedAddress?: ProgramAddress | null;
    simulatedProgramId?: string;
    simulationFailure?: any;
    simulationErrors?: SimulationError[];
    shownFrom?: { file: string; line: number };
    shownAddress?: ProgramAddress;
    route?: PreviewRoute;
    menus?: RunMenu[];
    ending?: GameEnding;
  };

  const reportOf = (
    log: RouteSearchLog,
    to: ProgramAddress | null | undefined,
  ): RouteReport => {
    const report: RouteSearchReportTarget = {};
    log.report(report, to);
    return {
      ...report,
      checkpoint: log.checkpointFor(to),
      route: log.outcomeFor(to)?.route,
      menus: log.outcomeFor(to)?.menus,
      ending: log.outcomeFor(to)?.ending ?? undefined,
    };
  };

  const routeTo = (
    game: Game,
    entry: DisplayableProgram,
    point: StartPoint,
    beat: "first" | "last",
  ): RouteReport => {
    const to = routeGameTo(
      game,
      point,
      beat,
      entry.log,
      searchIn(entry),
      compiler.profilerId,
    );
    const outcome = entry.log.outcomeFor(to);
    const shown =
      outcome && !outcome.reachedTarget && !outcome.checkpoint
        ? jumpedShownRoute(game, entry, outcome)
        : undefined;
    if (!shown) {
      return reportOf(entry.log, to);
    }
    const log = new RouteSearchLog();
    log.record(shown.outcome);
    return {
      ...reportOf(log, shown.outcome.address),
      ending: undefined,
      shownFrom: shown.point,
      shownAddress: shown.outcome.address,
    };
  };

  const searchIn =
    (entry: DisplayableProgram) =>
    (searched: Game, address: ProgramAddress) =>
      searchRouteFor(searched, address, entry.log, {
        profilerId: compiler.profilerId,
        source,
      });

  const jumpedShownRoute = (
    game: Game,
    entry: DisplayableProgram,
    outcome: RouteSearchOutcome,
  ): RouteSearchOutcome["shown"] => {
    if (outcome.jumpShows !== undefined) {
      return outcome.shown;
    }
    const to = outcome.address;
    const keep = (shown: RouteSearchOutcome["shown"], jumpShows: boolean) => {
      entry.log.record({ ...outcome, jumpShows, shown });
      return shown;
    };
    if (to === TOP_LEVEL_START || game.jumpShowsBeat(to)) {
      return keep(undefined, true);
    }
    const locator = programLocator(entry.program);
    const at = locator.locationOf(to);
    const scene = locator.sceneAt(to);
    if (!at) {
      return keep(undefined, false);
    }
    const tried = new Set<ProgramAddress>([to]);
    for (let line = at.startLine - 1; line >= 0; line -= 1) {
      const address = locator.addressAt(at.uri, line, { beat: "last" });
      if (address == null || tried.has(address)) {
        continue;
      }
      tried.add(address);
      const location = locator.locationOf(address);
      if (!location || location.startLine > line) {
        continue;
      }
      if (locator.sceneAt(address) !== scene) {
        break;
      }
      if (!game.jumpShowsBeat(address)) {
        continue;
      }
      const point = { file: at.uri, line };
      const reached = entry.log.outcomeFor(
        routeGameTo(
          game,
          point,
          "last",
          entry.log,
          searchIn(entry),
          compiler.profilerId,
        ),
      );
      return keep(reached ? { point, outcome: reached } : undefined, false);
    }
    return keep(undefined, false);
  };

  const display = async (
    params: DisplayPreviewParams,
  ): Promise<DisplayPreviewResult> => {
    const display = ++displays;
    requestedId = params.program;
    if (params.keep !== undefined) {
      shownSuggestionId = params.keep;
    }
    pageHolds(params.real);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (display !== displays) {
      return { displayed: false };
    }
    while (
      holder?.beatOnly &&
      holder.file === params.file &&
      holder.line === params.line
    ) {
      await holder.settled;
      if (display !== displays) {
        return { displayed: false };
      }
    }
    const { held, takeover, release } = takeOverGame(params);
    try {
      return await displayHolding(params, display, held, takeover);
    } finally {
      release();
    }
  };

  const displayHolding = async (
    params: DisplayPreviewParams,
    display: number,
    held: GameHolder,
    takeover: number,
  ): Promise<DisplayPreviewResult> => {
    routingTo = { file: params.file, line: params.line };
    let fresh = params.fresh === true;
    for (;;) {
      held.beatOnly = false;
      const entry = displayable.get(params.program);
      const game = entry
        ? (gameState.game ?? createOrUpdateGame(entry.program))
        : undefined;
      if (!entry || !game) {
        return { displayed: false, missing: true };
      }
      if (params.fresh) {
        game.module.audio.forgetHeard();
      }
      const programChanged =
        fresh || displayedId !== entry.id || game.program !== entry.program;
      if (game.program !== entry.program) {
        updateGameProgram(game, entry.program);
      }
      const touches = gameTouches;
      const superseded = () =>
        takeover !== takeovers ||
        gameState.game !== game ||
        gameTouches !== touches;
      const shown = previewPoint(entry.program, {
        file: params.file,
        line: params.line,
      });
      if (!shown) {
        displayedId = entry.id;
        standing = undefined;
        lastPath = undefined;
        releaseUnneeded();
        const displayed = await game.previewNothing(
          sendToPage,
          () => takeover !== takeovers || gameState.game !== game,
        );
        return {
          displayed,
          beatRefusal: OUTSIDE_EVERY_SCENE_REFUSAL,
          shownBeatDescription: null,
        };
      }
      const route = routeTo(game, entry, shown.point, shown.beat);
      displayedId = entry.id;
      releaseUnneeded();
      const stepErrors: SimulationError[] = [];
      displayErrors = stepErrors;
      const beatOnly = workerBeatOnly(standing, {
        game,
        fresh,
        checkpoint: route.checkpoint,
      });
      standing = undefined;
      let path: DisplayPath | undefined;
      const displaying = displayPreviewFrom(game, {
        program: entry.program,
        programChanged,
        file: shown.point.file,
        line: shown.point.line,
        address: shown.point.address,
        relocate: (from) =>
          startPoint(entry.program, { file: from.file, line: from.line }, "last")
            ?.point ?? from,
        speculative: params.speculative,
        checkpoint: route.checkpoint,
        simulationFailure: route.simulationFailure,
        route: route.route,
        ending: route.ending,
        runFrom: route.shownAddress,
        beatOnly,
        playId: params.playId,
        onPath: (taken) => {
          path = taken;
          held.beatOnly = taken.beatOnly;
        },
        send: sendToPage,
        superseded,
      });
      let displayed: boolean;
      try {
        displayed = await displaying;
      } finally {
        if (displayErrors === stepErrors) {
          displayErrors = undefined;
        }
      }
      if (
        !displayed &&
        display === displays &&
        gameState.game === game &&
        gameTouches !== touches &&
        programIdentity(game.program) === params.program
      ) {
        fresh = true;
        continue;
      }
      const taken: DisplayPath | undefined = path;
      lastPath = taken;
      if (displayed) {
        standing = { game };
      }
      return displayed
        ? {
            displayed,
            errors: [...(route.simulationErrors ?? []), ...stepErrors],
            ...(game.previewEnding ? { ending: game.previewEnding } : {}),
            ...(params.playId != null ? { playing: game.playingBeat } : {}),
            ...(game.previewShowsBeat
              ? game.previewedAddress != null
                ? { shownAddress: game.previewedAddress }
                : {}
              : { beatRefusal: NO_BEAT_REFUSAL }),
            shownBeatDescription: game.previewShownDescription,
            ...(taken
              ? taken.beatOnly
                ? { path: "beat" as const }
                : { path: "full" as const, refused: taken.refused }
              : { path: "repeat" as const }),
          }
        : { displayed };
    }
  };

  let current:
    | {
        run: number;
        game: Game;
        prefix: RunMenu[];
        stopped: Promise<void>;
        stop: () => void;
        channel?: BroadcastChannel;
      }
    | undefined;
  let runs = 0;
  let lastRun: RunMenu[] = [];

  const sendFromPlay =
    (running: Game, channel: BroadcastChannel) => (message: Message) => {
      if (
        gameState.running !== running ||
        !(isRequest(message) || isNotification(message))
      ) {
        return;
      }
      channel.postMessage(message);
    };

  const play = (params: PlayParams): PlayResult => {
    displays += 1;
    takeovers += 1;
    freeGame();
    standing = undefined;
    routingTo = params.startFrom ?? null;
    pageHolds(params.program);
    const entry = displayable.get(params.program);
    const game = entry
      ? (gameState.game ?? createOrUpdateGame(entry.program))
      : undefined;
    if (!entry || !game) {
      return { built: false };
    }
    stopPlay({});
    game.stopBeatPlay();
    const program = entry.program;
    if (game.program !== entry.program) {
      updateGameProgram(game, entry.program);
    }
    if (params.save !== undefined) {
      return playSave(game, program, params.save);
    }
    const refusal = params.startFrom
      ? startRefusalAt(program, params.startFrom)
      : null;
    if (refusal) {
      return {
        built: true,
        compiled: isRunnableProgram(program),
        refusal,
      };
    }
    const start = params.startFrom
      ? startPoint(program, params.startFrom, "first")
      : undefined;
    const route: RouteReport = start
      ? routeTo(game, entry, start.point, start.beat)
      : {};
    lastRun = [];
    releaseUnneeded();
    profile("start", compiler.profilerId + " " + "play/create");
    const running = gameState.createGame({
      program,
      startFrom: params.startFrom,
      restarted: params.restarted,
      ...PLAY_SAVES,
    });
    running.setRoutePins(routePins);
    profile("end", compiler.profilerId + " " + "play/create");
    if (route.shownFrom) {
      running.setStartFrom(route.shownFrom, "last");
    } else if (start && start.point !== params.startFrom) {
      running.setStartFrom(start.point, start.beat);
    }
    const errors = player.putAtStartPoint(
      running,
      {
        checkpoint:
          typeof route.checkpoint === "object"
            ? (game.checkpointJson(route.checkpoint) ?? undefined)
            : route.checkpoint,
        address: route.simulatedAddress,
        programId: route.simulatedProgramId,
        failure: route.simulationFailure,
        errors: route.simulationErrors,
      },
      compiler.profilerId,
    );
    return {
      built: true,
      compiled: isRunnableProgram(program),
      run: beginRun(running, route.menus ?? []),
      errors,
    };
  };

  const beginRun = (running: Game, prefix: RunMenu[]): number => {
    gameState.running = running;
    let stop!: () => void;
    const stopped = new Promise<void>((resolve) => (stop = resolve));
    const run = ++runs;
    current = { run, game: running, prefix, stopped, stop };
    return run;
  };

  const playSave = (
    game: Game,
    program: SparkProgram,
    save: string,
  ): PlayResult => {
    const compiled = isRunnableProgram(program);
    const refusal = game.saveRefusal(save);
    if (refusal) {
      return { built: true, compiled, refusal };
    }
    lastRun = [];
    releaseUnneeded();
    const running = gameState.createGame({
      program,
      ...PLAY_SAVES,
    });
    if (!running.loadToResume(save)) {
      running.destroy();
      return { built: true, compiled, refusal: "The save could not be loaded." };
    }
    return { built: true, compiled, run: beginRun(running, []), errors: [] };
  };

  const startPoint = (
    program: SparkProgram,
    point: StartPoint,
    beat: "first" | "last",
  ): { point: StartPoint; beat: "first" | "last" } | undefined =>
    spansHold(program.sceneSpans, point)
      ? startPointInScene(program, point, beat)
      : undefined;

  let lastScenePoint: { scene: string; offset: number } | undefined;

  const sceneHeaderOf = (program: SparkProgram, scene: string) => {
    const location = program.sceneLocations?.[scene];
    const file = location ? Object.keys(program.scripts)[location[0]] : undefined;
    return location && file ? { file, line: location[1] } : undefined;
  };

  const sceneNameAt = (program: SparkProgram, point: StartPoint) => {
    const span = (program.sceneSpans?.[point.file] ?? []).find(
      ([header, last]) => header <= point.line && point.line <= last,
    );
    return span
      ? Object.keys(program.sceneLocations ?? {}).find((scene) => {
          const header = sceneHeaderOf(program, scene);
          return header?.file === point.file && header.line === span[0];
        })
      : undefined;
  };

  const previewPoint = (
    program: SparkProgram,
    point: StartPoint,
  ): { point: StartPoint; beat: "first" | "last" } | undefined => {
    const shown = startPoint(program, point, "last");
    if (shown) {
      const scene = sceneNameAt(program, point);
      const header = scene ? sceneHeaderOf(program, scene) : undefined;
      lastScenePoint =
        scene && header ? { scene, offset: point.line - header.line } : undefined;
      return shown;
    }
    if (!spansHold(program.uiSpans, point)) {
      return undefined;
    }
    const kept = lastScenePoint
      ? sceneHeaderOf(program, lastScenePoint.scene)
      : undefined;
    const keptPoint =
      kept && lastScenePoint
        ? { file: kept.file, line: kept.line + lastScenePoint.offset }
        : undefined;
    if (keptPoint && sceneNameAt(program, keptPoint) === lastScenePoint?.scene) {
      return startPointInScene(program, keptPoint, "last");
    }
    const start = sceneHeaderOf(program, "start");
    return start ? startPointInScene(program, start, "last") : undefined;
  };

  const startPointInScene = (
    program: SparkProgram,
    point: StartPoint,
    beat: "first" | "last",
  ): { point: StartPoint; beat: "first" | "last" } => {
    const locator = programLocator(program);
    const ends = program.flowEnds?.[point.file] ?? [];
    const closed = ends.find(([, end]) => end === point.line);
    if (!closed && locator.addressAt(point.file, point.line, { beat }) != null) {
      return { point, beat };
    }
    const lineAbove = (
      from: number,
      floor: number,
      skipped: readonly (readonly [number, number])[],
    ) => {
      for (let line = from; line > floor; line -= 1) {
        if (skipped.some(([header, end]) => header <= line && line <= end)) {
          continue;
        }
        const closedAbove = ends.find(
          ([header, end]) =>
            end === line &&
            !ends.some(([h, e]) => h < header && end < e),
        );
        if (closedAbove) {
          return startPointInScene(program, { file: point.file, line }, "last");
        }
        const address = locator.addressAt(point.file, line, { beat: "last" });
        const location = locator.locationOf(address);
        if (location && location.startLine <= line) {
          return { point: { file: point.file, line }, beat: "last" as const };
        }
      }
      return undefined;
    };
    if (closed) {
      const [header] = closed;
      const address = program.chunks?.flowEndAddress(point.file, header);
      if (address !== undefined) {
        return { point: { ...point, address }, beat: "last" };
      }
      const nested = ends.filter(([h, e]) => h > header && e < point.line);
      const own = lineAbove(point.line - 1, header, nested);
      if (own) {
        return own;
      }
    }
    const scene = (program.sceneSpans?.[point.file] ?? []).find(
      ([header, last]) => header <= point.line && point.line <= last,
    );
    return lineAbove(point.line - 1, scene ? scene[0] - 1 : -1, []) ?? { point, beat };
  };

  const stopPlay = (params: StopPlayParams): StopPlayResult => {
    const ending = current;
    if (!ending || (params.run != null && params.run !== ending.run)) {
      return { location: null };
    }
    const location = ending.game.getLastExecutedDocumentLocation();
    lastRun = ending.game.runMenus(ending.prefix);
    current = undefined;
    gameState.running = undefined;
    ending.game.destroy();
    ending.channel?.close();
    ending.stop();
    return { location, choices: lastRun.length };
  };

  const runningAs = (run: number) => {
    if (!current || current.run !== run) {
      throw new NoGameError();
    }
    return current;
  };

  const busy = watchExecution<{ game: Game; at: ProgramAddress | null }>({
    now: () => performance.now(),
    afterYield: (callback) => queueMicrotask(callback),
    notice: ({ game, at }, busyMs) => {
      connection.sendNotification(WorkerBusyMessage.type, {
        busyMs: Math.round(busyMs),
        location:
          game.documentLocationOf(at) ?? game.getLastExecutedDocumentLocation(),
        routingTo: gameState.running === game ? null : routingTo,
      });
    },
  });
  gameState.systemConfiguration.progress = (game, at) => busy({ game, at });

  connection.addEventListener("message", (e: MessageEvent) => {
    const message = e.data;
    if (DisplayPreviewMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => display(message.params));
      return;
    }
    if (PlayMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => play(message.params));
      return;
    }
    if (SetPreviewAudioMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        previewAudio = message.params.enabled;
        gameState.game?.setPreviewAudio(previewAudio);
        return {};
      });
      return;
    }
    if (ConnectPlayMessage.type.isRequest(message)) {
      connection.sendResponse(message, async () => {
        const running = runningAs(message.params.run);
        const { game, stopped } = running;
        running.channel?.close();
        const channel = new BroadcastChannel(message.params.channel);
        running.channel = channel;
        const connected = await Promise.race([
          game.connect(sendFromPlay(game, channel)).then(() => true),
          stopped.then(() => false),
        ]);
        if (connected) {
          game.module.ui.sweepReconcile();
        }
        return {};
      });
      return;
    }
    if (StartPlayMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const { run, paused } = message.params;
        const { game } = runningAs(run);
        if (paused) {
          game.pause();
        }
        game.start();
        return {};
      });
      return;
    }
    if (LastRunMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const game = gameState.game;
        return {
          run:
            game && !gameState.running && lastRun.length > 0
              ? game.runMeetings(lastRun)
              : null,
        };
      });
      return;
    }
    if (StopPlayMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => stopPlay(message.params));
      return;
    }
    if (SaveHereMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => ({
        save: runningAs(message.params.run).game.saveHere(),
      }));
      return;
    }
    if (SaveRefusalsMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const game = gameState.game;
        if (!game) {
          throw new NoGameError();
        }
        const refusals: Record<string, string> = {};
        for (const { id, data } of message.params.saves) {
          const refusal = game.saveRefusal(data);
          if (refusal) {
            refusals[id] = refusal;
          }
        }
        return { refusals };
      });
      return;
    }
    if (SaveListingMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const game = gameState.game;
        if (!game) {
          throw new NoGameError();
        }
        return {
          listed: game.saveListing(
            message.params.save,
            message.params.start,
            message.params.keep,
          ),
        };
      });
      return;
    }
    if (SaveStartingValuesMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const game = gameState.game;
        if (!game) {
          throw new NoGameError();
        }
        return { values: game.saveStartingValuesOf(message.params.save, message.params.start) };
      });
      return;
    }
    if (EditSaveMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const game = gameState.game;
        if (!game) {
          throw new NoGameError();
        }
        return { save: game.editSave(message.params.save, message.params.key, message.params.value) };
      });
      return;
    }
    if (PlayableSaveMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        const game = gameState.game;
        if (!game) {
          throw new NoGameError();
        }
        return { save: game.playableSave(message.params.save) };
      });
      return;
    }
    if (SetRoutePinsMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        routePins = message.params.pins;
        gameState.game?.setRoutePins(routePins);
        for (const entry of displayable.values()) {
          entry.log = new RouteSearchLog();
        }
        routeSearches =
          (canonicalId && displayable.get(canonicalId)?.log) ||
          new RouteSearchLog();
        displayedId = undefined;
        standing = undefined;
        return {};
      });
      return;
    }
    if (ProgramHeldMessage.type.isRequest(message)) {
      connection.sendResponse(message, () => {
        pageHolds(message.params.program);
        releaseUnneeded();
        return {};
      });
      return;
    }
  });

  return { compilerState, gameState, player };
}
