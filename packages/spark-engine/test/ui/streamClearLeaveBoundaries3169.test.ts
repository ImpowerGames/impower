import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const story = (previous: string, next: string, hide = true, carry = 1) => `
define RAFFLES as character with
  name = "RAFFLES"
end

define BUNNY as character with
  name = "BUNNY"
end

store alternate = false

component incoming {
  if alternate then
    dialogue.bubble.alternate { text }
  else
    dialogue.bubble.original { text }
  end
}

layout phone {
  stream { incoming.dialogue }
}

style bubble {
  transition = layout 0.38s
  ${hide ? "@hide { opacity = 0; transition-duration = 0.22s }" : ""}
}

stream phone {
  advance = auto
  pause = 0.2s
  stack = bottom
  carry = ${carry}
}

scene start
  [[open phone]]
${previous}
${next}
end
`;

const before = "  RAFFLES: one\n  RAFFLES: two\n  BUNNY: kept .. >";
const extension = "  [[clear phone]] BUNNY: .. and more\n  BUNNY: later >";
type Harness = ReturnType<typeof createHarness>;
const coordinator = (h: Harness) => (h.game as any)._coordinator;
const shown = (h: Harness) =>
  (coordinator(h)?._instructions?.text?.dialogue ?? []).map((e: any) => e.text).join("");
const wire = (messages: any[]): any[] => messages.flatMap((message) =>
  ["ui/batch", "ui/beat"].includes(message?.method) ? wire(message.params.messages) : [message],
);

const tick = async (h: Harness, ms: number) => {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(30);
};

const atWait = async (source: string, confirm = "kept") => {
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  for (let i = 0; i < 100 && !(shown(h) === confirm && coordinator(h)?._finishedExecution); i++) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 100);
  }
  expect(shown(h)).toBe(confirm);
  expect(coordinator(h)?._finishedExecution).toBe(true);
  return h;
};

const press = async (h: Harness) => {
  h.reset();
  coordinator(h).onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 10; i++) await tick(h, 0);
};

const pending = async (source: string, next = "kept and more") => {
  const h = await atWait(source);
  await press(h);
  expect(shown(h)).toBe(next);
  expect(h.heldPresence().flatMap((msg) => msg.params.effects)
    .filter((effect) => effect.presence === "hide")).not.toHaveLength(0);
  return h;
};

const writes = (h: Harness, id: string) =>
  wire(h.messages).filter((m) => m?.method === "ui/write-text" && m.params.elements?.includes(id))
    .map((m) => m.params.instructions.map((i: any) => i.text).join(""));

const bubbleIds = (h: Harness, variant: string) =>
  wire(h.messages).filter((m) => m?.method === "ui/create" && m.params.name === "dialogue bubble " + variant)
    .map((m) => m.params.element as string);

const page = (h: Harness) => {
  const ui = h.game.module.ui as any;
  const mount = ui.streams._mounted.get("phone/0")?.[0];
  return mount?.entries?.map((view: any, index: number) => ({
    text: ui.streams.entries("phone")[index]?.text.dialogue?.map((e: any) => e.text).join(""),
    id: ui.collectNodes(view.group)[0]?.id,
    reserved: Boolean(view.reserved),
    carried: Boolean(view.carried),
  }));
};

describe("a clear in a stream with `stack = bottom` while its leaving entries are on screen (I-3169)", () => {
for (const [name, input, next, text] of [
  ["same variant", extension, "kept and more", "kept"],
  ["new variant", extension.replace("BUNNY: ..", "BUNNY [quiet]: .."), "kept and more", "kept"],
  ["no continuation", "  [[clear phone]] RAFFLES: another", "another", "kept"],
] as const) {
  test("replays the existing bubble on remount during the leave, " + name, async () => {
    const h = await pending(story(before, input), next);
    (h.game.story as any).variablesState.$("alternate", true);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
    const replacement = bubbleIds(h, "alternate");
    expect(replacement).toHaveLength(1);
    expect(writes(h, replacement[0]!)).toEqual([text]);
  });
}

test("a continued bubble keeps its rendered element when no entries leave", async () => {
  const h = await atWait(story("  BUNNY: kept .. >", extension));
  const [kept] = page(h);
  expect(kept.text).toBe("kept");
  await press(h);
  expect(shown(h)).toBe("kept and more");
  expect(page(h)[0].id).toBe(kept.id);
  expect(wire(h.messages).some((m) => m?.method === "ui/destroy" && m.params.element === kept.id)).toBe(false);
});

test("a continued bubble keeps its rendered element if the departing entries have no hide style", async () => {
  const h = await atWait(story(before, extension, false));
  const kept = page(h).at(-1);
  expect(kept.text).toBe("kept");
  await press(h);
  expect(shown(h)).toBe("kept and more");
  expect(page(h)[0].id).toBe(kept.id);
  expect(wire(h.messages).some((m) => m?.method === "ui/destroy" && m.params.element === kept.id)).toBe(false);
});

test("rollback while the leave is pending restores the previous page even after stale replies", async () => {
  const h = await pending(story(before, extension));
  const moved = await h.game.rollBack("beat");
  expect(moved.moved).toBe(true);
  expect(shown(h)).toBe("kept");
  expect(page(h).map((entry: any) => [entry.text, entry.reserved, entry.carried]))
    .toEqual([["one", false, false], ["two", false, false], ["kept", false, false]]);
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(60);
  expect(page(h).map((entry: any) => entry.text)).toEqual(["one", "two", "kept"]);
});

test("reconnection during the leave restores the current run without waiting on stale replies", async () => {
  const h = await pending(story(before, extension));
  await h.reconnect();
  await flushMicrotasks(30);
  expect(page(h).map((entry: any) => [entry.text, entry.reserved, entry.carried]))
    .toEqual([["kept and more", false, true], ["later", true, false]]);
  const [kept] = page(h);
  expect(writes(h, kept.id)).toContain("kept and more");
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(60);
  expect(page(h).map((entry: any) => entry.text)).toEqual(["kept and more", "later"]);
});

test("a reactive retirement started while the removal beat is realizing is finalized", async () => {
  const h = await pending(story(before, extension));
  const ui = h.game.module.ui as any;
  const endCompose = ui.endCompose.bind(ui);
  let retired: string | undefined;
  ui.endCompose = (...args: unknown[]) => {
    if (ui._compose?.adopted && !retired) {
      const bubble = page(h)[0].id;
      queueMicrotask(() => {
        (h.game.story as any).variablesState.$("alternate", true);
        h.game.module.ui.refreshLayouts();
        retired = bubble;
      });
    }
    return endCompose(...args);
  };
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(60);
  expect(retired).toBeDefined();
  expect(h.heldPresence().some((m) => m.params.effects.some(
    (effect: any) => effect.element === retired && effect.presence === "hide",
  ))).toBe(true);
  for (let i = 0; i < 6; i++) {
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(30);
  }
  expect(wire(h.messages).some((m) => m?.method === "ui/destroy" && m.params.element === retired)).toBe(true);
});
});
