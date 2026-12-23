import { beforeAll, describe, expect, it, vi } from "vitest";
import { compileProgram } from "../harness/compileProgram";
import { beatText } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "inmemory:///main.sd";

const THREE_BEATS = [
  "scene start",
  "  First beat.",
  "  Second beat.",
  "  Third beat.",
  "end",
  "",
].join("\n");

let program: ReturnType<typeof compileProgram>;

const createGame = () => {
  const game = gameUnderTest({
    program,
    now: () => 0,
    setTimeout: (handler: Function) => {
      handler();
      return 0;
    },
  } as never);
  const methods: string[] = [];
  game.connection.outgoing.addListener("*", (message) => {
    methods.push((message as unknown as { method: string }).method);
  });
  const shown = () => beatText(game.vm);
  return { game, methods, shown };
};

describe("deciding whether Resume advances the story", () => {
  beforeAll(() => {
    program = compileProgram(THREE_BEATS);
  });

  it("resumes in place after a Pause, keeping the beat on screen", () => {
    const { game, methods, shown } = createGame();
    game.start();
    game.pause();
    methods.length = 0;
    expect(game.resume()).toBe(false);
    expect(game.paused).toBe(false);
    expect(shown()).toBe("First beat.\n");
    expect(methods).not.toContain("game/awaitingInteraction");
  });

  it("runs on after a Step, even when paused after the Step", () => {
    const { game, methods } = createGame();
    game.start();
    game.step("over");
    expect(methods).toContain("game/stepped");
    expect(game.awaitingResume).toBe(true);
    game.pause();
    methods.length = 0;
    game.resume();
    expect(game.paused).toBe(false);
    expect(game.awaitingResume).toBe(false);
    expect(methods).toContain("game/awaitingInteraction");
  });

  it("runs on after a breakpoint, even when paused after it", () => {
    const { game, methods, shown } = createGame();
    game.setBreakpoints([{ file: MAIN, line: 2 }]);
    game.start();
    game.clickedToContinue();
    expect(methods).toContain("game/hitBreakpoint");
    expect(game.awaitingResume).toBe(true);
    game.pause();
    game.resume();
    expect(game.awaitingResume).toBe(false);
    expect(shown()).toBe("Second beat.\n");
  });

  it("resumes in place after rolling back past a Step, keeping the restored beat and its future", async () => {
    const { game, methods, shown } = createGame();
    game.start();
    game.clickedToContinue();
    game.step("over");
    expect(game.awaitingResume).toBe(true);
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect(shown()).toBe("First beat.\n");
    expect(game.awaitingResume).toBe(false);
    game.pause();
    methods.length = 0;
    expect(game.resume()).toBe(false);
    expect(shown()).toBe("First beat.\n");
    expect(methods).not.toContain("game/awaitingInteraction");
    expect(game.history.behindLatest).toBe(true);
  });

  it("describes the stop it is held at until execution moves", () => {
    const { game } = createGame();
    game.start();
    expect(game.stop).toBeNull();
    game.step("over");
    expect(game.stop?.reason).toBe("step");
    expect(game.stop?.beat).toBe((game as any)._runHistory.run.current);
    game.pause();
    expect(game.stop?.reason).toBe("step");
    game.resume();
    expect(game.stop).toBeNull();
  });

  it("stops being held once execution moves within the same beat", () => {
    const { game } = createGame();
    game.start();
    game.step("over");
    const beat = (game as any)._runHistory.run.current;
    expect(game.awaitingResume).toBe(true);
    game.step();
    expect((game as any)._runHistory.run.current).toBe(beat);
    expect(game.awaitingResume).toBe(false);
  });

  it("resumes in place after history leaves a stopped beat and returns to it", async () => {
    const { game, methods, shown } = createGame();
    game.start();
    game.clickedToContinue();
    const stopped = shown();
    game.step("over");
    expect(game.awaitingResume).toBe(true);
    expect((await game.rollBack("beat")).moved).toBe(true);
    expect((await game.rollForward("beat")).moved).toBe(true);
    expect(shown()).toBe(stopped);
    expect(game.awaitingResume).toBe(false);
    game.pause();
    methods.length = 0;
    expect(game.resume()).toBe(false);
    expect(shown()).toBe(stopped);
    expect(methods).not.toContain("game/awaitingInteraction");
  });

  it("stops being held when a loop presents a new beat at the stop's address", () => {
    const loop = compileProgram("scene start\n  Again.\n  -> start\nend\n");
    const game = gameUnderTest({
      program: loop,
      now: () => 0,
      setTimeout: (handler: Function) => {
        handler();
        return 0;
      },
    } as never);
    game.start();
    game.step("over");
    expect(game.awaitingResume).toBe(true);
    const address = game.vm.standing().previous;
    game.clickedToContinue();
    for (let i = 0; i < 20 && game.vm.standing().previous !== address; i += 1) {
      game.vm.run({ steps: 1 });
    }
    expect(game.vm.standing().previous).toBe(address);
    expect(game.awaitingResume).toBe(false);
  });

  it("stays held when the story is repositioned and then restored to the stop", () => {
    const { game } = createGame();
    game.start();
    game.clickedToContinue();
    game.step("over");
    const snapshot = game.vm.capture("keyframe");
    game.jumpToFlow("start");
    expect(game.awaitingResume).toBe(false);
    expect(game.vm.restore(snapshot).ok).toBe(true);
    expect(game.awaitingResume).toBe(true);
  });

  it("advances a playing game, as a click does", () => {
    const { game, shown } = createGame();
    game.start();
    game.resume();
    expect(shown()).toBe("Second beat.\n");
  });

  it("stops waiting for Resume once the story runs on by itself", () => {
    const { game } = createGame();
    game.start();
    game.step("over");
    game.clickedToContinue();
    game.pause();
    expect(game.awaitingResume).toBe(false);
    expect(game.resume()).toBe(false);
  });

  it("keeps a paused game paused and held at its stop when its advance fails, so Resume can retry", () => {
    const { game, methods } = createGame();
    game.start();
    game.step("over");
    game.pause();
    const execute = vi
      .spyOn(game.vm, "run")
      .mockImplementationOnce(() => {
        throw new Error("refused");
      });
    expect(() => game.resume()).toThrow("refused");
    expect(execute).toHaveBeenCalledOnce();
    execute.mockRestore();
    expect(game.paused).toBe(true);
    expect(game.awaitingResume).toBe(true);
    methods.length = 0;
    game.resume();
    expect(game.paused).toBe(false);
    expect(methods).toContain("game/awaitingInteraction");
  });

  it("stays held at its stop when a later Step fails, so Resume still runs on", () => {
    const { game, methods } = createGame();
    game.start();
    game.step("over");
    game.pause();
    const execute = vi
      .spyOn(game.vm, "run")
      .mockImplementationOnce(() => {
        throw new Error("refused");
      });
    expect(() => game.step("over")).toThrow("refused");
    execute.mockRestore();
    expect(game.awaitingResume).toBe(true);
    methods.length = 0;
    game.resume();
    expect(methods).toContain("game/awaitingInteraction");
  });
});
