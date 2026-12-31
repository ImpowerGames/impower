import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test, vi } from "vitest";
import type { ValueRef, Vm } from "@impower/sparkdown/src/vm";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const GAME = join(dirname(fileURLToPath(import.meta.url)), "../../src/game");

const SPARKDOWN = "@impower/sparkdown/src/";

const SPARKDOWN_SRC = join(GAME, "../../../sparkdown/src");

const VM_MODULES = [/^program\//, /^ts-vm\//];

const sparkdownModule = (spec: string, file: string): string | null => {
  if (spec.startsWith(SPARKDOWN)) return spec.slice(SPARKDOWN.length);
  if (!spec.startsWith(".")) return null;
  const path = relative(SPARKDOWN_SRC, resolve(dirname(file), spec)).replace(/\\/g, "/");
  return path.startsWith("..") || isAbsolute(path) ? null : path;
};

const vmModulesImportedBy = (text: string, file: string): string[] =>
  ts
    .preProcessFile(text, true, true)
    .importedFiles.map((imported) => sparkdownModule(imported.fileName, file))
    .filter((module): module is string => module !== null)
    .map((module) => module.replace(/\.(m?ts|m?js)$/, ""))
    .filter((module) => VM_MODULES.some((vm) => vm.test(module)));

const spanTexts = (h: UIHarness, prefix: string): unknown[] =>
  h
    .snapshotFiltered(prefix)
    .map((m: any) => m.params?.content?.text)
    .filter((text) => typeof text === "string");

const expiringUnheld = (vm: Vm): void => {
  const held = new Map<number, number>();
  const fresh = new Set<number>();
  const expired = new Set<number>();
  const callTracked = vm.callTracked.bind(vm);
  const entries = vm.entries.bind(vm);
  const holdRef = vm.holdRef.bind(vm);
  const releaseRef = vm.releaseRef.bind(vm);
  vi.spyOn(vm, "callTracked").mockImplementation((name, args) => {
    const index = args.findIndex((arg) => arg.kind === "table" && expired.has(arg.table));
    if (index >= 0) {
      return { ok: false, failure: { kind: "staleArgument", index } };
    }
    for (const id of fresh) {
      if (!held.get(id)) expired.add(id);
    }
    fresh.clear();
    const called = callTracked(name, args);
    if (called.ok) {
      for (const value of called.values) {
        if (value.kind === "table") fresh.add(value.table);
      }
    }
    return called;
  });
  vi.spyOn(vm, "entries").mockImplementation((table) => {
    if (expired.has(table)) return null;
    const found = entries(table);
    for (const { value } of found ?? []) {
      if (value.kind === "table") fresh.add(value.table);
    }
    return found;
  });
  vi.spyOn(vm, "holdRef").mockImplementation((ref) => {
    if (ref.kind === "table" && expired.has(ref.table)) return false;
    const ok = holdRef(ref);
    if (ok && ref.kind === "table") held.set(ref.table, (held.get(ref.table) ?? 0) + 1);
    return ok;
  });
  vi.spyOn(vm, "releaseRef").mockImplementation((ref) => {
    if (ref.kind === "table") held.set(ref.table, (held.get(ref.table) ?? 0) - 1);
    releaseRef(ref);
  });
};

const runtimeErrors = (h: UIHarness): string[] =>
  h.messages
    .filter((m: any) => m.method === "game/runtimeError")
    .map((m: any) => String(m.params?.message));

describe("the UI modules, the interpreter module and the defines context reach the story VM through its surface", () => {
  test.each([
    "modules/ui/classes/UIModule.ts",
    "modules/ui/wiring/UICollaborators.ts",
    "modules/ui/wiring/createUICollaborators.ts",
    "modules/ui/wiring/storyWiring.ts",
    "modules/ui/wiring/beatWiring.ts",
    "modules/ui/wiring/screenWiring.ts",
    "modules/ui/wiring/channelWiring.ts",
    "modules/ui/wiring/redrawWiring.ts",
    "modules/ui/state/UIStateStore.ts",
    "modules/ui/inspect/LayoutCatalog.ts",
    "modules/ui/inspect/UndeclaredTargets.ts",
    "modules/ui/tree/ElementTree.ts",
    "modules/ui/tree/ScreenElements.ts",
    "modules/ui/tree/RootElements.ts",
    "modules/ui/tree/ElementEvents.ts",
    "modules/ui/media/PictureResolver.ts",
    "modules/ui/media/MorphCoordinator.ts",
    "modules/ui/media/StyleImageController.ts",
    "modules/ui/media/StyleImagePort.ts",
    "modules/ui/compose/BeatComposer.ts",
    "modules/ui/compose/BeatMotionPort.ts",
    "modules/ui/compose/BeatMotions.ts",
    "modules/ui/compose/ComposePort.ts",
    "modules/ui/compose/Composition.ts",
    "modules/ui/compose/Presence.ts",
    "modules/ui/compose/PresencePort.ts",
    "modules/ui/compose/PresenceTimeline.ts",
    "modules/ui/compose/SettledPictures.ts",
    "modules/ui/compose/ShowingClaims.ts",
    "modules/ui/compose/ScreenStanding.ts",
    "modules/ui/compose/RedrawSweep.ts",
    "modules/ui/channels/TextChannel.ts",
    "modules/ui/channels/TextPort.ts",
    "modules/ui/channels/ImageChannel.ts",
    "modules/ui/channels/ImagePort.ts",
    "modules/ui/channels/TargetPatchChannels.ts",
    "modules/ui/channels/PageChannel.ts",
    "modules/ui/channels/CastRecorder.ts",
    "modules/ui/channels/CastChannel.ts",
    "modules/ui/channels/StreamRecorder.ts",
    "modules/ui/channels/StreamChannel.ts",
    "modules/ui/channels/StreamEntryViews.ts",
    "modules/ui/channels/GameScreens.ts",
    "modules/ui/channels/HeldRooms.ts",
    "modules/ui/channels/Cutscenes.ts",
    "modules/ui/channels/BeatPlayback.ts",
    "modules/ui/channels/TargetVisibility.ts",
    "modules/ui/channels/TemplatedMounts.ts",
    "modules/ui/channels/SavedContent.ts",
    "modules/ui/channels/LineTexts.ts",
    "modules/ui/channels/LoadedContent.ts",
    "modules/ui/channels/ContentRestorer.ts",
    "modules/ui/channels/UnwrittenTargets.ts",
    "modules/ui/channels/ReplayMounts.ts",
    "modules/ui/channels/WriteTargets.ts",
    "modules/ui/navigation/OpenShowings.ts",
    "modules/ui/navigation/LineClaims.ts",
    "modules/ui/navigation/ClosedLayouts.ts",
    "modules/ui/navigation/ScreenLayouts.ts",
    "modules/ui/reactive/VmBindingRuntime.ts",
    "modules/ui/reactive/ScreenBuild.ts",
    "modules/ui/reactive/ScopeRefArena.ts",
    "modules/ui/reactive/PropResolver.ts",
    "modules/ui/reactive/ReactiveTreeReconciler.ts",
    "modules/ui/reactive/ReactiveTreePort.ts",
    "modules/ui/reactive/ControlFlow.ts",
    "modules/ui/reactive/reactiveRegions.ts",
    "modules/ui/reactive/RegionLifetimes.ts",
    "modules/ui/reactive/SlotCallers.ts",
    "modules/ui/reactive/SparkleDomRenderer.ts",
    "modules/ui/reactive/storyValues.ts",
    "modules/interpreter/classes/InterpreterModule.ts",
    "../../../sparkdown/src/compiler/context/buildContextFromStory.ts",
    "core/utils/describeShownBeat.ts",
  ])("%s imports nothing from the VM's program or runtime modules", (file) => {
    const path = join(GAME, file);
    expect(vmModulesImportedBy(readFileSync(path, "utf8"), path)).toEqual([]);
  });
});

describe("the scan the check is held to", () => {
  test("names an import of the program or the runtime, and passes the surface and the compiler", () => {
    const text = [
      'import { ProgramStory } from "@impower/sparkdown/src/ts-vm/ProgramStory";',
      'import { stripStyleCodes } from "@impower/sparkdown/src/ts-vm/displayStyle";',
      'import type { Vm } from "@impower/sparkdown/src/vm";',
      'import { linePick } from "@impower/sparkdown/src/compiler/syntax";',
    ].join("\n");
    expect(vmModulesImportedBy(text, join(GAME, "core/utils/example.ts"))).toEqual(["ts-vm/ProgramStory", "ts-vm/displayStyle"]);
  });

  test("resolves a relative import from a file inside sparkdown, and ignores one that stays in the engine", () => {
    const text = [
      'import { ProgramStory } from "../../ts-vm/ProgramStory";',
      'import { stripStyleCodes } from "../../ts-vm/displayStyle";',
      'import type { Define } from "../../vm";',
      'import { MORPH_OWN_FIELDS } from "../morph/morphSchema";',
    ].join("\n");
    expect(vmModulesImportedBy(text, join(SPARKDOWN_SRC, "compiler/context/example.ts")))
      .toEqual(["ts-vm/ProgramStory", "ts-vm/displayStyle"]);
    expect(vmModulesImportedBy('import { Game } from "../../program/Game";', join(GAME, "core/utils/example.ts")))
      .toEqual([]);
  });
});

describe("tables a layout keeps cross the surface by id", () => {
  test("a component given a table reads its fields", async () => {
    const h = createHarness(
      `store hero = {name = "Ada"}
replace component card(who) {
  text "name: {who.name}"
}
replace layout main {
  card(hero)
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(spanTexts(h, "ui/create")).toContain("name: Ada");
    expect(runtimeErrors(h)).toEqual([]);
  });

  test("a component binding whose argument has no value reports it and shows nothing", async () => {
    const h = createHarness(
      `component detail_card(detail) {
  text "detail: {detail or 'fallback'}"
}
replace layout main {
  detail_card()
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = spanTexts(h, "ui/create");
    expect(texts).toContain("detail: ");
    expect(texts).not.toContain("detail: fallback");
    expect(runtimeErrors(h)).toHaveLength(1);
  });

  test("a component given a table shows the field a handler changes", async () => {
    const h = createHarness(
      `store hero = {name = "Ada"}
replace component card(who) {
  text "name: {who.name}"
}
replace layout main {
  card(hero)
  button "Rename" @click={ hero.name = "Grace" }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const button = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", button);
    await flushMicrotasks(10);
    expect(spanTexts(h, "ui/update")).toContain("name: Grace");
  });

  test("a loop's item reaches the handler of the element it shows", async () => {
    const h = createHarness(
      `store items = { {name = "sword"}, {name = "shield"} }
store picked = "none"
replace layout main {
  text "picked: {picked}"
  for it in items do
    button "{it.name}" @click={ picked = it.name }
  end
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const buttons = h.observedElementIds();
    expect(buttons.length).toBe(2);
    h.reset();
    h.emitEvent("click", buttons[1]!);
    await flushMicrotasks(10);
    expect(spanTexts(h, "ui/update")).toContain("picked: shield");
  });

  test("a layout holds the items of a list it shows", async () => {
    const source = `replace layout main {
  for it in { {name = "sword"}, {name = "shield"} } do
    text "{it.name}"
  end
}
`;
    const h = createHarness(source, 0, { reactive: true, connect: false });
    const holds = new Map<number, number>();
    const count = (ref: ValueRef, by: number) => {
      if (ref.kind === "table") holds.set(ref.table, (holds.get(ref.table) ?? 0) + by);
    };
    const hold = h.game.vm.holdRef.bind(h.game.vm);
    const release = h.game.vm.releaseRef.bind(h.game.vm);
    vi.spyOn(h.game.vm, "holdRef").mockImplementation((ref) => {
      const held = hold(ref);
      if (held) count(ref, 1);
      return held;
    });
    vi.spyOn(h.game.vm, "releaseRef").mockImplementation((ref) => {
      count(ref, -1);
      release(ref);
    });
    await h.reconnect();
    await flushMicrotasks(10);
    expect(spanTexts(h, "ui/create")).toEqual(expect.arrayContaining(["sword", "shield"]));
    expect([...holds.values()].filter((n) => n > 0)).toEqual([1, 1]);

    const shown = new Set([...holds].filter(([, n]) => n > 0).map(([id]) => id));
    h.reset();
    (h.game.module.ui as any).refreshLayouts();
    expect(spanTexts(h, "ui/create")).toEqual(expect.arrayContaining(["sword", "shield"]));
    expect([...shown].map((id) => holds.get(id))).toEqual([0, 0]);
    expect([...holds].filter(([id, n]) => !shown.has(id) && n > 0).map(([, n]) => n)).toEqual([1, 1]);
  });

  test("a row hidden with a transition keeps its items held until its elements go", async () => {
    const source = `replace layout main {
  for it in { {name = "sword"}, {name = "shield"} } do
    text "{it.name}"
  end
}
`;
    const h = createHarness(source, 0, { reactive: true, connect: false, holdPresence: true });
    const holds = new Map<number, number>();
    const count = (ref: ValueRef, by: number) => {
      if (ref.kind === "table") holds.set(ref.table, (holds.get(ref.table) ?? 0) + by);
    };
    const hold = h.game.vm.holdRef.bind(h.game.vm);
    const release = h.game.vm.releaseRef.bind(h.game.vm);
    vi.spyOn(h.game.vm, "holdRef").mockImplementation((ref) => {
      const held = hold(ref);
      if (held) count(ref, 1);
      return held;
    });
    vi.spyOn(h.game.vm, "releaseRef").mockImplementation((ref) => {
      count(ref, -1);
      release(ref);
    });
    await h.reconnect();
    await flushMicrotasks(10);
    h.releasePresence();
    await flushMicrotasks(10);
    const shown = new Set([...holds].filter(([, n]) => n > 0).map(([id]) => id));
    expect(shown.size).toBe(2);

    const ui = h.game.module.ui as any;
    ui.timeline.moving = () => true;
    ui.timeline.styled = () => true;
    ui.refreshLayouts();
    await flushMicrotasks(10);
    expect([...shown].map((id) => holds.get(id))).toEqual([1, 1]);

    h.releasePresence();
    await flushMicrotasks(10);
    expect([...shown].map((id) => holds.get(id))).toEqual([0, 0]);
  });

  test("a named handler's returned table crosses by id rather than as a copy", async () => {
    const h = createHarness(
      `store count = 0
function hit()
  count = count + 1
  local node = {}
  for i = 1, 3 do
    node = {left = node, right = node}
  end
  return node
end
replace layout main {
  text "count: {count}"
  button "Hit" @click=hit
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const copied = vi.spyOn(h.game.vm, "call");
    const button = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", button);
    await flushMicrotasks(10);
    expect(spanTexts(h, "ui/update")).toContain("count: 1");
    expect(copied).not.toHaveBeenCalled();
  });

  test("a list's items stay good while the loop mounts each of them", async () => {
    const source = `replace layout main {
  for it in { {name = "sword"}, {name = "shield"} } do
    text "row: {it.name}"
  end
}
`;
    const h = createHarness(source, 0, { reactive: true, connect: false });
    expiringUnheld(h.game.vm);
    await h.reconnect();
    await flushMicrotasks(10);
    expect(spanTexts(h, "ui/create")).toEqual(
      expect.arrayContaining(["row: sword", "row: shield"]),
    );
    expect(runtimeErrors(h)).toEqual([]);

    h.reset();
    (h.game.module.ui as any).refreshLayouts();
    expect(spanTexts(h, "ui/create")).toEqual(
      expect.arrayContaining(["row: sword", "row: shield"]),
    );
    expect(runtimeErrors(h)).toEqual([]);
  });

  test("a loop's key over a list reaches its bindings as the text of its index", async () => {
    const h = createHarness(
      `store items = { "apple" }
replace layout main {
  for key, item in items do
    if key == "1" then
      text "first: {item}"
    else
      text "other: {item}"
    end
  end
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(spanTexts(h, "ui/create")).toContain("first: apple");
  });

  test("an event handler reads the event's fields", async () => {
    const h = createHarness(
      `store said = "nothing"
replace layout main {
  text "said: {said}"
  button "Say" @click={ said = event.type }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const button = h.observedElementIds()[0]!;
    h.reset();
    h.emitEvent("click", button);
    await flushMicrotasks(10);
    expect(spanTexts(h, "ui/update")).toContain("said: click");
  });

  test("a binding that raises an error reports it once", async () => {
    const h = createHarness(
      `store hero = nil
replace layout main {
  text "name: {hero.name}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(runtimeErrors(h).length).toBe(1);
  });
});
