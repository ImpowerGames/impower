import { describe, expect, test } from "vitest";
import { compileUI, createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { QUIET_HOST, globalOf, setGlobal } from "@impower/sparkdown/test/vmReads";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { type Vm } from "@impower/sparkdown/src/vm";
import { type Game } from "../../src/game/core/classes/Game";

const SOURCE = `store hp = 100

function hit()
  hp = hp - 10
end

view main {
  column {
    text "HP: {hp}"
    button "Hit" @click=hit
  }
}


scene start
  Hello.
  Goodbye.
end
`;

const tracksChanges = (vm: Vm): boolean => {
  const held = vm.takeChanges();
  const hp = globalOf(vm, "hp") as number;
  setGlobal(vm, "hp", hp + 1);
  const { globals } = vm.takeChanges();
  setGlobal(vm, "hp", hp);
  vm.takeChanges();
  vm.restoreChanges(held);
  return globals.includes("hp");
};

const depsEnabled = (game: Game): boolean => tracksChanges(game.vm);

const withoutLayouts = (program: any) => ({
  ...program,
  sparkle: { ...program.sparkle, views: undefined },
});

describe("reactive dependency tracking is a setting of the VM", () => {
  test("a VM told to track changes keeps tracking them after a reset", () => {
    const { program } = compileUI(SOURCE);
    const { vm } = vmBackendUnderTest.create(program.chunks!, QUIET_HOST);
    vm.trackChanges("on");
    expect(tracksChanges(vm)).toBe(true);
    vm.reset();
    expect(tracksChanges(vm)).toBe(true);
  });

  test("a VM not told to track changes does not", () => {
    const { program } = compileUI(SOURCE);
    const { vm } = vmBackendUnderTest.create(program.chunks!, QUIET_HOST);
    expect(tracksChanges(vm)).toBe(false);
    vm.reset();
    expect(tracksChanges(vm)).toBe(false);
  });

  test("layout mount finds it on", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    expect(depsEnabled(h.game)).toBe(true);
  });

  test("rewindStory (the STOP then PLAY restart path) keeps it", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    setGlobal(h.game.vm, "hp", 42);
    (h.game as any)._runner.rewindStory();
    expect(globalOf(h.game.vm, "hp")).toBe(100);
    expect(depsEnabled(h.game)).toBe(true);
  });

  test("updateProgram (the live-edit recompile path) keeps it", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const { program } = compileUI(SOURCE);
    (h.game as any).updateProgram(program);
    expect(h.game.program).toBe(program);
    expect(depsEnabled(h.game)).toBe(true);
  });

  test("updateProgram to a program without layouts turns it off", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const { program } = compileUI(SOURCE);
    (h.game as any).updateProgram(withoutLayouts(program));
    expect(depsEnabled(h.game)).toBe(false);
    (h.game as any)._runner.rewindStory();
    expect(depsEnabled(h.game)).toBe(false);
  });

  test("checkpoint restore keeps it", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const { program } = compileUI(SOURCE);
    (h.game as any).updateProgram(program);
    h.game.checkpoint();
    setGlobal(h.game.vm, "hp", 42);
    expect(h.game.restoreCheckpoint(h.game.checkpoints.length - 1)).toBe(true);
    expect(globalOf(h.game.vm, "hp")).toBe(100);
    expect(depsEnabled(h.game)).toBe(true);
  });

  test("a preview jump keeps it", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const { program } = compileUI(SOURCE);
    (h.game as any).updateProgram(program);
    setGlobal(h.game.vm, "hp", 42);
    await h.preview(16);
    expect(h.game.previewedAddress).toBeTruthy();
    expect(globalOf(h.game.vm, "hp")).toBe(100);
    expect(depsEnabled(h.game)).toBe(true);
  });

  test("updateProgram invalidates the preview memo", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    await h.preview();
    expect(h.game.previewedAddress).toBeTruthy();
    const { program } = compileUI(SOURCE);
    (h.game as any).updateProgram(program);
    expect(h.game.previewedAddress).toBeUndefined();
    expect((h.game as any).context.system.previewing).toBeTruthy();
  });

  test("the full PLAY fail-branch flow keeps tracking and paints a clicked refresh", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const buttonId = h.observedElementIds()[0]!;
    expect(buttonId).toBeTruthy();
    (h.game as any)._simulation = "fail";
    h.game.start();
    await flushMicrotasks(10);
    expect(depsEnabled(h.game)).toBe(true);

    h.reset();
    h.emitEvent("click", buttonId);
    await flushMicrotasks(10);
    expect(JSON.stringify(h.messages)).toContain("HP: 90");
  });

  test("start() forces the first refresh to repaint what the reset changed", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const buttonId = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", buttonId);
    await flushMicrotasks(10);
    expect(JSON.stringify(h.messages)).toContain("HP: 90");

    h.reset();
    (h.game as any)._simulation = "fail";
    h.game.start();
    await flushMicrotasks(10);
    (h.game.module.ui as any).refreshLayouts();
    expect(JSON.stringify(h.messages)).toContain("HP: 100");
  });

  test("a force-all refresh repaints a binding whose memo already matches", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const buttonId = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", buttonId);
    await flushMicrotasks(10);
    expect(JSON.stringify(h.messages)).toContain("HP: 90");

    h.reset();
    const ui = h.game.module.ui as any;
    ui.onStart();
    ui.refreshLayouts();
    expect(JSON.stringify(h.messages)).toContain("HP: 90");
  });

  test("no reactive refresh runs while the route simulation is active", async () => {
    const h = createHarness(SOURCE);
    await h.ready;
    const buttonId = h.observedElementIds()[0]!;
    (h.game.context.system as any).simulating = true;
    h.reset();
    h.emitEvent("click", buttonId);
    await flushMicrotasks(10);
    expect(JSON.stringify(h.messages)).not.toContain("HP: 90");

    (h.game.context.system as any).simulating = undefined;
    (h.game.module.ui as any).refreshLayouts();
    expect(JSON.stringify(h.messages)).toContain("HP: 90");
  });
});
