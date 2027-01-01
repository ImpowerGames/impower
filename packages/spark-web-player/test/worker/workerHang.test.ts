import { GameExecutedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExecutedMessage";
import { GameExitedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExitedMessage";
import { GameWorkerRestartedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameWorkerRestartedMessage";
import { DEFAULT_SEARCH_TIMEOUT } from "@impower/sparkdown/src/route";
import { describe, expect, it, vi } from "vitest";
import { DisplayPreviewMessage } from "../../src/main/workers/messages/DisplayPreviewMessage";
import { WorkerBusyMessage } from "../../src/main/workers/messages/WorkerBusyMessage";
import {
  BUSY_NOTICE_AFTER_MS,
  BUSY_NOTICE_EVERY_MS,
  watchExecution,
} from "../../src/main/workers/watchExecution";
import {
  WORKER_HANG_AFTER_MS,
  WorkerWatchdog,
} from "../../src/main/workers/WorkerWatchdog";
import { workerHangMessage } from "../../src/utils/workerHangMessage";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = `-> start

scene start
  HERO:
    The first beat.

  HERO:
    The beat that loops.

  HERO:
    The last beat.
end
`;

const lineOf = (text: string) =>
  SOURCE.split("\n").findIndex((l) => l.includes(text));
const FIRST = lineOf("The first beat.");
const LOOPS = lineOf("The beat that loops.");
const LAST = lineOf("The last beat.");
const START = lineOf("scene start");

const at = (line: number) => ({
  uri: MAIN_URI,
  range: {
    start: { line, character: 4 },
    end: { line, character: 24 },
  },
});

const framesForStop = (h: { overlay: HTMLElement }) => {
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) =>
    setTimeout(callback, 0);
};

const settlesWithin = async (work: Promise<unknown>, ms: number) =>
  Promise.race([
    work.then(
      () => "settled",
      () => "settled",
    ),
    new Promise((resolve) => setTimeout(() => resolve("waiting"), ms)),
  ]);

const recordDisplays = (h: any) => {
  const lines: number[] = [];
  const request = h.link.request.bind(h.link);
  h.link.request = (type: any, params: any) => {
    if (type.method === DisplayPreviewMessage.method) {
      lines.push(params.line);
    }
    return request(type, params);
  };
  return lines;
};

describe("timing a stretch of story execution", () => {
  const watch = () => {
    let now = 0;
    let passed = 0;
    let route = {};
    const yields: (() => void)[] = [];
    const notices: number[] = [];
    const listener = watchExecution({
      now: () => now,
      afterYield: (callback) => yields.push(callback),
      headway: () => ({ of: route, passed }),
      notice: (_story, busyMs) => notices.push(busyMs),
    });
    return {
      step(ms: number) {
        now += ms;
        listener(null);
      },
      passRouteStep() {
        passed += 1;
      },
      changeGame() {
        route = {};
        passed += 1;
      },
      yieldThread() {
        for (const callback of yields.splice(0)) callback();
      },
      notices,
    };
  };

  it("reports a stretch once it has run past the notice, and again as it goes on", () => {
    const w = watch();
    w.step(0);
    w.step(BUSY_NOTICE_AFTER_MS - 1);
    expect(w.notices).toEqual([]);
    w.step(1);
    expect(w.notices).toEqual([BUSY_NOTICE_AFTER_MS]);
    w.step(BUSY_NOTICE_EVERY_MS - 1);
    expect(w.notices.length).toBe(1);
    w.step(1);
    expect(w.notices).toEqual([
      BUSY_NOTICE_AFTER_MS,
      BUSY_NOTICE_AFTER_MS + BUSY_NOTICE_EVERY_MS,
    ]);
  });

  it("starts again once the thread yields, so short stretches never add up", () => {
    const w = watch();
    for (let i = 0; i < 10; i++) {
      w.step(0);
      w.step(BUSY_NOTICE_AFTER_MS - 1);
      w.yieldThread();
    }
    expect(w.notices).toEqual([]);
  });

  it("starts again each time a route replay passes a step, however long the replay is", () => {
    const w = watch();
    w.step(0);
    for (let i = 0; i < 100; i++) {
      w.passRouteStep();
      w.step(BUSY_NOTICE_AFTER_MS - 1);
    }
    expect(w.notices).toEqual([]);
  });

  it("counts from the last step passed when a replay stops moving", () => {
    const w = watch();
    w.step(0);
    w.passRouteStep();
    w.step(WORKER_HANG_AFTER_MS);
    for (let i = 0; i < WORKER_HANG_AFTER_MS / BUSY_NOTICE_EVERY_MS; i++) {
      w.step(BUSY_NOTICE_EVERY_MS);
    }
    expect(w.notices[0]).toBe(BUSY_NOTICE_AFTER_MS);
    expect(w.notices.at(-1)).toBe(WORKER_HANG_AFTER_MS);
  });

  it("does not take a change of game for a step passed", () => {
    const w = watch();
    w.step(0);
    w.changeGame();
    w.step(BUSY_NOTICE_AFTER_MS);
    expect(w.notices).toEqual([BUSY_NOTICE_AFTER_MS]);
  });
});

describe("a route that takes long to search or replay", () => {
  const SEARCH_PROGRESS_MS = 2;
  const REPLAY_PROGRESS_MS = 250;

  const longestBusy = async (
    body: string[],
    target: string,
    searchProgressMs = SEARCH_PROGRESS_MS,
    replayProgressMs = REPLAY_PROGRESS_MS,
  ) => {
    const text = ["-> start", "", "scene start", ...body, "end", ""].join("\n");
    const line = text.split("\n").findIndex((l) => l.includes(target));
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text }],
      startFrom: { file: MAIN_URI, line: 3 },
    });
    try {
      const { systemConfiguration } = h.workerState!.gameState;
      const progress = systemConfiguration.progress!;
      let elapsed = 0;
      let replaying = 0;
      let searching = 0;
      systemConfiguration.progress = (game, at) => {
        if (game.replaying) {
          elapsed += replayProgressMs;
          replaying += replayProgressMs;
        } else {
          elapsed += searchProgressMs;
          searching += searchProgressMs;
        }
        progress(game, at);
      };
      await h.compile();
      const earlier = h.toPage.length;
      elapsed = 0;
      replaying = 0;
      searching = 0;
      const now = vi
        .spyOn(performance, "now")
        .mockImplementation(() => 1_000 + elapsed);
      try {
        await h.select(line);
      } finally {
        now.mockRestore();
      }
      const busy = h.toPage
        .slice(earlier)
        .filter((m: any) => m.method === WorkerBusyMessage.method)
        .map((m: any) => m.params.busyMs as number);
      const executed = h.toPage
        .slice(earlier)
        .filter((m: any) => m.method === GameExecutedMessage.method)
        .at(-1)?.params;
      return {
        replaying,
        searching,
        longest: Math.max(0, ...busy),
        shown: h.overlay.textContent ?? "",
        failure:
          executed?.simulation === "fail" ? executed.simulationFailure : null,
      };
    } finally {
      h.dispose();
    }
  };

  it("is not reported stuck while it passes the route's steps", async () => {
    const body = Array.from({ length: 40 }, (_, i) => [
      "  for i = 1, 30 do",
      "    & total += i",
      "  end",
      `  Line ${i} of the way.`,
      "",
    ]).flat();
    const { replaying, longest, shown } = await longestBusy(
      ["  The way in.", "", "  & total = 0", ...body, "  The end of the way.", ""],
      "The end of the way.",
    );
    expect(replaying).toBeGreaterThan(WORKER_HANG_AFTER_MS);
    expect(shown).toContain("The end of the way.");
    expect(longest).toBeLessThan(WORKER_HANG_AFTER_MS);
  }, 60_000);

  const BUILD = [
    "  The way in.",
    "",
    "  & total = build()",
    "  The list holds {total} items.",
    "end",
    "",
    "function build()",
    "  local t = {}",
    "  for i = 1, 8000 do t[i] = i end",
    "  return #t",
  ];

  it("is not reported stuck while it looks above an unreachable line, past long loops, for one that shows", async () => {
    const { searching, longest, shown } = await longestBusy(
      [
        "  The way in.",
        "",
        "  -> DONE",
        "  & first = build()",
        "  & second = build()",
        "  & third = 1",
        ...BUILD.slice(4),
      ],
      "& third = 1",
      10,
      10,
    );
    expect(searching).toBeGreaterThan(WORKER_HANG_AFTER_MS);
    expect(longest).toBeLessThan(WORKER_HANG_AFTER_MS);
    expect(shown).toContain("The way in.");
  }, 60_000);

  it("is not reported stuck while it searches past and replays a long loop", async () => {
    const { searching, replaying, longest, shown, failure } = await longestBusy(
      BUILD,
      "The list holds",
      20,
      100,
    );
    expect(searching).toBeGreaterThan(WORKER_HANG_AFTER_MS);
    expect(replaying).toBeGreaterThan(WORKER_HANG_AFTER_MS);
    expect(longest).toBeLessThan(WORKER_HANG_AFTER_MS);
    expect(failure).toBeNull();
    expect(shown).toContain("The list holds 8000 items.");
  }, 60_000);

  const SPIN = [
    "end",
    "",
    "function spin(n)",
    "  while true do",
    "    n += 1",
    "  end",
    "  return n",
  ];

  it("ends at the search's own limit when the way there loops without end, and says so", async () => {
    const { searching, longest, shown, failure } = await longestBusy(
      ["  The way in.", "", "  & total = spin(1)", "  The way out.", ...SPIN],
      "The way out.",
    );
    expect(searching).toBeGreaterThan(WORKER_HANG_AFTER_MS);
    expect(longest).toBeLessThan(WORKER_HANG_AFTER_MS);
    expect(failure).toBe("timeout");
    expect(shown).toContain("The way out.");
  }, 60_000);

  it("stops looking above an unreachable line at a limit when the lines there loop without end", async () => {
    const { searching, longest } = await longestBusy(
      [
        "  The way in.",
        "",
        "  -> DONE",
        ...Array.from({ length: 6 }, () => "  & total = spin(1)"),
        "  & third = 1",
        ...SPIN,
      ],
      "& third = 1",
      10,
      10,
    );
    expect(searching).toBeGreaterThan(DEFAULT_SEARCH_TIMEOUT);
    expect(searching).toBeLessThan(2 * DEFAULT_SEARCH_TIMEOUT);
    expect(longest).toBeLessThan(WORKER_HANG_AFTER_MS);
  }, 60_000);

  it("is still reported stuck when the line itself loops without end", async () => {
    const { longest } = await longestBusy(
      ["  The way in.", "", "  The way {spin(1)} out.", ...SPIN],
      "out.",
    );
    expect(longest).toBeGreaterThanOrEqual(WORKER_HANG_AFTER_MS);
  }, 60_000);
});

describe("what the author is told", () => {
  const hang = (previewWithheld: boolean) => ({
    busyMs: 3_400,
    location: at(LOOPS),
    previewWithheld,
  });

  it("names the time, the line and the file, and what became of PLAY or the preview", () => {
    const opening = `The script ran for 3 seconds at line ${LOOPS + 1} of main.sd without stopping, possibly in an infinite loop, so the game preview was restarted.`;
    expect(workerHangMessage(hang(false), "play")).toBe(
      `${opening} PLAY has stopped.`,
    );
    expect(workerHangMessage(hang(true), "play")).toBe(
      `${opening} PLAY has stopped, and the preview is paused until the script changes.`,
    );
    expect(workerHangMessage(hang(false), "preview")).toBe(
      `${opening} The preview will not show the line you were on until the script changes.`,
    );
    expect(workerHangMessage(hang(true), "preview")).toBe(
      `${opening} The preview is paused until the script changes.`,
    );
  });
});

describe("the page's watchdog", () => {
  const connection = () => {
    const listeners = new Set<(e: MessageEvent) => void>();
    return {
      addEventListener: (_: string, l: (e: MessageEvent) => void) =>
        listeners.add(l),
      removeEventListener: (_: string, l: (e: MessageEvent) => void) =>
        listeners.delete(l),
      send(busyMs: number) {
        const data = WorkerBusyMessage.type.notification({
          busyMs,
          location: null,
          routingTo: null,
        });
        for (const l of [...listeners]) l({ data } as MessageEvent);
      },
      listeners,
    };
  };

  it("takes the worker for stuck once, when a stretch reaches the wait", () => {
    const c = connection();
    const hangs: number[] = [];
    new WorkerWatchdog(c as any, (busy) => hangs.push(busy.busyMs));
    c.send(BUSY_NOTICE_AFTER_MS);
    c.send(WORKER_HANG_AFTER_MS - 1);
    expect(hangs).toEqual([]);
    c.send(WORKER_HANG_AFTER_MS);
    c.send(WORKER_HANG_AFTER_MS + BUSY_NOTICE_EVERY_MS);
    expect(hangs).toEqual([WORKER_HANG_AFTER_MS]);
  });

  it("stops listening once disposed", () => {
    const c = connection();
    const watchdog = new WorkerWatchdog(c as any, () => {});
    expect(c.listeners.size).toBe(1);
    watchdog.dispose();
    expect(c.listeners.size).toBe(0);
  });
});

describe("the worker's notices", () => {
  const runFor = async (h: any, game: any, busyMs: number) => {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    const progress = h.workerState.gameState.systemConfiguration.progress;
    const at = game.vm.standing().previous;
    const now = vi.spyOn(performance, "now");
    try {
      now.mockReturnValue(1_000);
      progress(game, at);
      now.mockReturnValue(1_000 + busyMs);
      progress(game, at);
    } finally {
      now.mockRestore();
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
  };

  const busyNotices = (h: any) =>
    h.toPage.filter((m: any) => m.method === WorkerBusyMessage.method);

  it("name the point a preview's route was headed for, and the line it ran", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      await h.select(LAST);
      const earlier = busyNotices(h).length;
      await runFor(h, h.workerState.gameState.game!, BUSY_NOTICE_AFTER_MS);
      await settle();
      const notice = busyNotices(h)[earlier];
      expect(notice.params.busyMs).toBe(BUSY_NOTICE_AFTER_MS);
      expect(notice.params.routingTo).toEqual({ file: MAIN_URI, line: LAST });
      expect(notice.params.location?.uri).toBe(MAIN_URI);
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("name no point for PLAY's game, which routes nowhere", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    framesForStop(h);
    try {
      await h.compile();
      await h.select(FIRST);
      await h.controller.startGameAndApp();
      await settle();
      const running = h.playing();
      expect(running != null).toBe(true);
      const earlier = busyNotices(h).length;
      await runFor(h, running!, BUSY_NOTICE_AFTER_MS);
      await settle();
      const notice = busyNotices(h)[earlier];
      expect(notice.params.routingTo).toBeNull();
      await h.controller.stopGame("quit");
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("ignores an earlier unmocked stretch when timing a busy notice", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      await h.select(LAST);
      const game = h.workerState.gameState.game!;
      const progress = h.workerState.gameState.systemConfiguration.progress;
      const at = game.vm.standing().previous;
      const earlier = busyNotices(h).length;
      const now = vi.spyOn(performance, "now");
      try {
        now.mockReturnValue(998);
        progress!(game, at);
      } finally {
        now.mockRestore();
      }
      await runFor(h, game, BUSY_NOTICE_AFTER_MS);
      await settle();
      const notice = busyNotices(h)[earlier];
      expect(notice.params.busyMs).toBe(BUSY_NOTICE_AFTER_MS);
    } finally {
      h.dispose();
    }
  }, 60_000);
});

describe("the page, when the worker is restarted", () => {
  it("ends PLAY that STOP was waiting on, and the preview returns", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    framesForStop(h);
    try {
      await h.compile();
      await h.select(FIRST);
      await h.controller.startGameAndApp();
      await settle();
      expect(h.controller.playing).toBe(true);

      h.stall();
      const stopped = h.controller.stopGame("quit");
      expect(await settlesWithin(stopped, 200)).toBe("waiting");

      await h.hang({
        busyMs: WORKER_HANG_AFTER_MS,
        location: at(LOOPS),
        routingTo: null,
      });
      expect(await settlesWithin(stopped, 2000)).toBe("settled");
      expect(h.controller.playing).toBe(false);
      const restarted = h.toEditor.find(
        (m) => m.method === GameWorkerRestartedMessage.method,
      );
      expect(restarted?.params.during).toBe("play");
      expect(restarted?.params.location).toEqual(at(LOOPS));
      expect(restarted?.params.message).toContain(`line ${LOOPS + 1}`);
      expect(
        h.toEditor.some((m) => m.method === GameExitedMessage.method),
      ).toBe(true);
      expect(h.workspace.selections).toEqual([]);

      await h.compile();
      expect(h.overlay.textContent).toContain("The first beat.");
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("ends PLAY the author had not stopped, as a run that raised an error", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    framesForStop(h);
    try {
      await h.compile();
      await h.select(FIRST);
      await h.controller.startGameAndApp();
      await settle();
      h.stall();
      await h.hang({
        busyMs: WORKER_HANG_AFTER_MS,
        location: at(LOOPS),
        routingTo: null,
      });
      await settle(40);
      expect(h.controller.playing).toBe(false);
      const exited = h.toEditor.find(
        (m) => m.method === GameExitedMessage.method,
      );
      expect(exited?.params.reason).toBe("error");
      expect(exited?.params.error?.location).toEqual(at(LOOPS));
      expect(h.workspace.selections).toEqual([]);
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("gives up a stopped preview whose route never yields, and does not ask for it again", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      await h.select(FIRST);
      expect(h.overlay.textContent).toContain("The first beat.");

      h.stall();
      const program = h.controller._program!;
      h.controller._options!.startFrom = { file: MAIN_URI, line: LOOPS };
      const previewing = h.controller.updatePreview(program, MAIN_URI, LOOPS);
      expect(await settlesWithin(previewing, 200)).toBe("waiting");
      await h.hang({
        busyMs: WORKER_HANG_AFTER_MS,
        location: at(LOOPS),
        routingTo: { file: MAIN_URI, line: LOOPS },
      });
      expect(await previewing).toBe(false);
      const restarted = h.toEditor.find(
        (m) => m.method === GameWorkerRestartedMessage.method,
      );
      expect(restarted?.params.during).toBe("preview");

      const displays = recordDisplays(h);
      await h.compile();
      expect(displays).not.toContain(LOOPS);
      expect(
        await h.controller.updatePreview(
          h.controller._program!,
          MAIN_URI,
          LOOPS,
        ),
      ).toBe(false);
      expect(displays).not.toContain(LOOPS);

      await h.select(LAST);
      expect(displays).toContain(LAST);
      expect(h.overlay.textContent).toContain("The last beat.");

      h.workspace.filesRevision += 1;
      expect(h.workspace.isSetAside({ file: MAIN_URI, line: LOOPS })).toBe(
        false,
      );
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("pauses the preview until the script changes once a second route runs into the loop", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      await h.select(FIRST);
      for (const line of [LOOPS, LAST]) {
        h.stall();
        await h.hang({
          busyMs: WORKER_HANG_AFTER_MS,
          location: at(LOOPS),
          routingTo: { file: MAIN_URI, line },
        });
        await h.compile();
      }
      const messages = h.toEditor
        .filter((m) => m.method === GameWorkerRestartedMessage.method)
        .map((m) => m.params.message);
      expect(messages[0]).toContain("will not show the line you were on");
      expect(messages[1]).toContain("paused until the script changes");

      const displays = recordDisplays(h);
      expect(h.workspace.isSetAside({ file: MAIN_URI, line: START })).toBe(
        true,
      );
      expect(
        await h.controller.updatePreview(
          h.controller._program!,
          MAIN_URI,
          START,
        ),
      ).toBe(false);
      expect(displays).toEqual([]);

      h.workspace.documentsRevision += 1;
      await h.select(FIRST);
      expect(displays).toContain(FIRST);
      expect(h.overlay.textContent).toContain("The first beat.");
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("holds PLAY asked for while the worker restarts until the new worker's program arrives", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    framesForStop(h);
    try {
      await h.compile();
      await h.select(FIRST);
      h.stall();
      await h.hang({
        busyMs: WORKER_HANG_AFTER_MS,
        location: at(LOOPS),
        routingTo: { file: MAIN_URI, line: LOOPS },
      });
      const played = h.controller.startGameAndApp();
      expect(await settlesWithin(played, 200)).toBe("waiting");
      await h.compile();
      expect(await played).toBe(true);
      expect(h.controller.playing).toBe(true);
      await h.controller.stopGame("quit");
    } finally {
      h.dispose();
    }
  }, 60_000);

  it("holds PLAY only once, for its bound, when the restarted worker delivers no program", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    framesForStop(h);
    try {
      await h.compile();
      await h.select(FIRST);
      h.controller._programAfterRestartWaitMs = 100;
      h.stall();
      await h.hang({
        busyMs: WORKER_HANG_AFTER_MS,
        location: at(LOOPS),
        routingTo: { file: MAIN_URI, line: LOOPS },
      });
      const first = h.controller.startGameAndApp();
      expect(await settlesWithin(first, 50)).toBe("waiting");
      expect(await settlesWithin(first, 2000)).toBe("settled");
      expect(h.controller._programAfterRestart).toBeUndefined();
      h.controller._programAfterRestartWaitMs = 60_000;
      expect(
        await settlesWithin(h.controller.startGameAndApp(), 2000),
      ).toBe("settled");
    } finally {
      h.dispose();
    }
  }, 60_000);
});
