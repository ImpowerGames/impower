import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test, vi } from "vitest";
import type { ValueRef } from "@impower/sparkdown/src/vm";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const GAME = join(dirname(fileURLToPath(import.meta.url)), "../../src/game");

const SPARKDOWN = "@impower/sparkdown/src/";

const VM_MODULES = [/^program\//, /^runtime\//];

const vmModulesImportedBy = (text: string): string[] =>
  ts
    .preProcessFile(text, true, true)
    .importedFiles.map((file) => file.fileName)
    .filter((spec) => spec.startsWith(SPARKDOWN))
    .map((spec) => spec.slice(SPARKDOWN.length).replace(/\.(m?ts|m?js)$/, ""))
    .filter((module) => VM_MODULES.some((vm) => vm.test(module)));

const spanTexts = (h: UIHarness, prefix: string): unknown[] =>
  h
    .snapshotFiltered(prefix)
    .map((m: any) => m.params?.content?.text)
    .filter((text) => typeof text === "string");

const runtimeErrors = (h: UIHarness): string[] =>
  h.messages
    .filter((m: any) => m.method === "game/runtimeError")
    .map((m: any) => String(m.params?.message));

describe("the UI module, the interpreter module and the defines context reach the story VM through its surface", () => {
  test.each([
    "modules/ui/classes/UIModule.ts",
    "modules/interpreter/classes/InterpreterModule.ts",
    "core/utils/buildContextFromStory.ts",
    "core/utils/describeShownBeat.ts",
  ])("%s imports nothing from the VM's program or runtime modules", (file) => {
    expect(vmModulesImportedBy(readFileSync(join(GAME, file), "utf8"))).toEqual([]);
  });
});

describe("the scan the check is held to", () => {
  test("names an import of the program or the runtime, and passes the surface and the compiler", () => {
    const text = [
      'import { ProgramStory } from "@impower/sparkdown/src/program/ProgramStory";',
      'import { stripStyleCodes } from "@impower/sparkdown/src/runtime/displayStyle";',
      'import type { Vm } from "@impower/sparkdown/src/vm";',
      'import { linePick } from "@impower/sparkdown/src/compiler/utils/linePick";',
    ].join("\n");
    expect(vmModulesImportedBy(text)).toEqual(["program/ProgramStory", "runtime/displayStyle"]);
  });
});

describe("tables a layout keeps cross the surface by id", () => {
  test("a component given a table reads its fields", async () => {
    const h = createHarness(
      `store hero = {name = "Ada"}
component card(who) {
  text "name: {who.name}"
}
layout main {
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

  test("a component given a table shows the field a handler changes", async () => {
    const h = createHarness(
      `store hero = {name = "Ada"}
component card(who) {
  text "name: {who.name}"
}
layout main {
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
layout main {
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
    const source = `layout main {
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
  });

  test("an event handler reads the event's fields", async () => {
    const h = createHarness(
      `store said = "nothing"
layout main {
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
layout main {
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
