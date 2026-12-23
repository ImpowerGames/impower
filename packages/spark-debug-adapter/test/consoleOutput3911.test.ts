import { describe, expect, it } from "vitest";

import { GameEncounteredRuntimeErrorMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameEncounteredRuntimeError";
import { GameEndedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameEndedMessage";
import { GameExitedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExitedMessage";
import { GamePrintedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GamePrintedMessage";
import { ErrorType } from "@impower/spark-engine/src/game/core/enums/ErrorType";
import { compileProgram } from "@impower/spark-engine/test/harness/compileProgram";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";
import { SparkDebugSession } from "../src/SparkDebugSession";

const location = (line: number) => ({
  uri: "file:///project/main.sd",
  range: {
    start: { line, character: 2 },
    end: { line, character: 9 },
  },
});

const raised = (
  type: ErrorType,
  state: "running" | "previewing" = "running",
) =>
  GameEncounteredRuntimeErrorMessage.type.notification({
    message: "the lamp is out",
    type,
    location: location(4),
    state,
  });

const printed = (message: string, line: number) =>
  GamePrintedMessage.type.notification({ message, location: location(line) });

const session = (before?: any[]) => {
  const events: { event: string; body: any }[] = [];
  const connection = {
    connectInput() {},
    emit: async (message: { method: string }) =>
      message.method === "game/threads"
        ? { threads: [{ id: 0, name: "main" }] }
        : undefined,
  };
  const fileAccessor = {
    isWindows: false,
    showFile: async () => {},
    uriToPath: (uri: string) => uri.replace("file://", ""),
    pathToUri: (path: string) => `file://${path}`,
    getRootPath: () => "/project",
  };
  const s = new SparkDebugSession(fileAccessor as any, connection as any, {
    syncCursorToExecution: false,
    ...(before ? { takeMessagesBeforeSession: () => before.splice(0) } : {}),
  }) as any;
  s.sendEvent = (event: any) =>
    events.push({ event: event.event, body: event.body });
  s.sendResponse = () => events.push({ event: "response", body: null });
  return {
    events,
    outputs: () =>
      events
        .filter((e) => e.event === "output")
        .map(({ body }) => [
          body.category,
          body.output,
          body.source.path,
          body.line,
          body.column,
        ]),
    notify: (message: any) => s.onReceiveNotification(message),
    launch: () => s.launchRequest({ body: {} }, { program: "/project/main.sd" }),
  };
};

const PATH = "/project/main.sd";

const errorOutput = [
  ["stderr", "the lamp is out\n", PATH, 5, 3],
  ["stderr", "    at main.sd:4:2:\n", PATH, 5, 3],
];

describe("what a playing story writes to the debug console", () => {
  it("is each runtime warning, once, with its line, and the session continues", async () => {
    const { notify, events, outputs } = session();
    await notify(raised(ErrorType.Warning));
    expect(outputs()).toEqual([["console", "the lamp is out\n", PATH, 5, 3]]);
    expect(events.map((e) => e.event)).toEqual(["output"]);
  });

  it("is each printed message, once, with its line", async () => {
    const { notify, events, outputs } = session();
    await notify(printed("lamps: 3", 7));
    expect(outputs()).toEqual([["stdout", "lamps: 3\n", PATH, 8, 3]]);
    expect(events.map((e) => e.event)).toEqual(["output"]);
  });

  it("is one entry for an error that ends the run, beside its location", async () => {
    const { notify, outputs } = session();
    await notify(raised(ErrorType.Error));
    expect(outputs()).toEqual([]);
    await notify(
      GameEndedMessage.type.notification({
        kind: "error",
        location: location(4),
        error: { message: "the lamp is out", location: location(4) },
      }),
    );
    expect(outputs()).toEqual(errorOutput);
  });

  it("is one entry for an error that exits the game, beside its location", async () => {
    const { notify, outputs } = session();
    await notify(raised(ErrorType.Error));
    await notify(
      GameExitedMessage.type.notification({
        reason: "error",
        error: { message: "the lamp is out", location: location(4) },
      }),
    );
    expect(outputs()).toEqual(errorOutput);
  });

  it("starts with what the story wrote before the session launched, in order", async () => {
    const { launch, notify, events, outputs } = session([
      printed("first", 1),
      raised(ErrorType.Warning),
    ]);
    await launch();
    await notify(printed("later", 9));
    expect(outputs().map(([category, output]) => [category, output])).toEqual([
      ["stdout", "first\n"],
      ["console", "the lamp is out\n"],
      ["stdout", "later\n"],
    ]);
    expect(events.map((e) => e.event)).toEqual([
      "output",
      "output",
      "response",
      "output",
    ]);
  });

  it("launches with nothing written when its host keeps no earlier messages", async () => {
    const { launch, events } = session();
    await launch();
    expect(events.map((e) => e.event)).toEqual(["response"]);
  });
});

describe("what a previewed position writes to the debug console", () => {
  it("is nothing for a warning", async () => {
    const { notify, events } = session();
    await notify(raised(ErrorType.Warning, "previewing"));
    expect(events).toEqual([]);
  });

  it("is nothing for a story that prints and warns, which writes both when it plays", async () => {
    const uri = "inmemory:///main.sd";
    const program = compileProgram(
      [
        "function light()",
        '  print("checked")',
        '  warn("too dark")',
        '  print("lit a match")',
        '  return "dim"',
        "end",
        "",
        "scene start",
        "  First.",
        "  The light is {light()}.",
        "end",
        "",
      ].join("\n"),
      { seedBuiltinsIntoStory: true },
    );
    const run = async (previewFrom?: { file: string; line: number }) => {
      const { notify, outputs } = session();
      const game = gameUnderTest({
        program,
        now: () => 0,
        setTimeout: (() => 0) as never,
        resolve: (path: string) => path,
        fetch: async () => "",
        log: () => {},
        ...(previewFrom ? { previewFrom } : {}),
      } as never);
      const heard: string[] = [];
      const written: Promise<unknown>[] = [];
      for (const method of ["game/printed", "game/runtimeError"]) {
        game.connection.outgoing.addListener(method, (message: any) => {
          heard.push(message.params.message);
          written.push(notify(message));
        });
      }
      return { game, outputs, heard, written };
    };
    const preview = await run({ file: uri, line: 9 });
    preview.game.simulate();
    await preview.game.preview(uri, 9);
    await Promise.all(preview.written);
    expect(preview.game.routeErrors.map((e) => e.message)).toEqual(["too dark"]);
    expect(preview.outputs()).toEqual([]);

    const play = await run();
    play.game.start();
    for (let i = 0; i < 8 && play.heard.length < 3; i += 1) {
      play.game.clickedToContinue();
    }
    await Promise.all(play.written);
    expect(play.outputs().map(([category, output, , line]) => [category, output, line])).toEqual([
      ["stdout", "checked\n", 2],
      ["console", "too dark\n", 3],
      ["stdout", "lit a match\n", 4],
    ]);
  });
});
