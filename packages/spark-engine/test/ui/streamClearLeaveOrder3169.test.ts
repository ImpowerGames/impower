import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { collectNodes } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";

const PROPS = "#advance=auto #pause=0.2s #stack=bottom #carry=1";

const fixture = ({ double = false, departure = true, hide = true, continuation = false } = {}) => `
define character.ADA {
  name = "Ada"
}

define character.BO {
  name = "Bo"
}

store swap = false

component incoming {
  if swap then
    dialogue.bubble.changed { text }
  else
    dialogue.bubble.original { text }
  end
}

layout phone {
  stream ${PROPS} { template.dialogue { incoming } }
  ${double ? `stream ${PROPS} { template.dialogue { incoming } }` : ""}
}

define style.bubble {
  transition = "layout 0.38s"
  ${hide ? '(@hide) { opacity = 0, transition_duration = "0.22s" }' : ""}
}

scene start
  [[open phone]]
  ${departure ? "ADA: old" : ""}
  BO: kept .. >
  [[clear phone]] ${continuation ? "BO: .. adds these words" : "ADA: this is the next line"} >
  ADA: after that >
end
`;

type Harness = ReturnType<typeof createHarness>;
const coordinator = (h: Harness) => (h.game as any)._coordinator;
const uiOf = (h: Harness) => h.game.module.ui as any;
const storyText = (h: Harness) =>
  coordinator(h)?._instructions?.text?.dialogue?.map((entry: any) => entry.text).join("");
const wire = (messages: any[]): any[] => messages.flatMap((message) =>
  message.method === "ui/batch" ? wire(message.params.messages) : [message],
);
const destroys = (h: Harness) => wire(h.messages).filter((message) => message.method === "ui/destroy")
  .map((message) => message.params.element);
const writes = (h: Harness, text: string) => wire(h.messages).filter((message) =>
  message.method === "ui/write-text" && message.params.instructions.map((entry: any) => entry.text).join("") === text,
);
const hides = (h: Harness) => h.heldPresence().filter((message) =>
  message.params.effects.some((effect: any) => effect.presence === "hide"),
);
const roots = (h: Harness, index = 0): string[] => {
  const ui = uiOf(h);
  const mount = ui.streams._mounted.get(`phone/${index}`)?.[0];
  return mount.entries.map((view: any) => collectNodes(view.group)[0]!.id);
};
const bubbles = (h: Harness, index = 0): string[] => {
  const ui = uiOf(h);
  const mount = ui.streams._mounted.get(`phone/${index}`)?.[0];
  return mount.entries.map((view: any) => collectNodes(view.group)[0]!.children[0]!.id);
};

async function tick(h: Harness, deltaMS: number) {
  coordinator(h).onUpdate({ deltaMS });
  await flushMicrotasks(50);
}

async function press(h: Harness) {
  coordinator(h).onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 10; i++) await tick(h, 0);
}

async function start(source: string, compose = true) {
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = compose;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  for (let i = 0; i < 100 && !(storyText(h) === "kept" && coordinator(h)._finishedExecution); i++) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 100);
  }
  expect(storyText(h)).toBe("kept");
  expect(coordinator(h)._finishedExecution).toBe(true);
  h.reset();
  return h;
}

function complete(h: Harness, request: any) {
  h.game.connection.receive({ jsonrpc: "2.0", id: request.id, method: request.method, result: "" } as never);
}

describe("the order of a clear's leave in a stream with `#stack=bottom` (I-3169)", () => {
test.each([false, true])("two streams on the cleared layout swap together, and the next line waits for both hides (abandon=%s)", async (abandon) => {
  const h = await start(fixture({ double: true }));
  const [first] = roots(h);
  const [second] = roots(h, 1);
  await press(h);
  expect(storyText(h)).toBe("this is the next line");
  const leave = hides(h);
  expect(leave.map((request) => request.params.effects[0].element)).toEqual([first, second]);
  const swapped = h.messages
    .filter((message) => (message.method === "ui/batch" && message.params?.beat !== undefined) && message.params?.swap === true)
    .flatMap((message) => wire(message.params.messages))
    .filter((message) => message.method === "ui/destroy")
    .map((message) => message.params.element);
  expect(swapped).toEqual(expect.arrayContaining([first, second]));
  if (abandon) void uiOf(h).beginBeat(h.game.context.system.now());
  complete(h, leave[0]);
  h.releaseLayout();
  await flushMicrotasks(100);
  const earlyWrites = writes(h, "this is the next line").filter((message) => !message.params.held);
  complete(h, leave[1]);
  h.releaseLayout();
  await flushMicrotasks(100);
  expect(destroys(h)).toEqual(expect.arrayContaining([first, second]));
  expect(earlyWrites).toEqual([]);
});

async function lateRetirement(setup?: (h: Harness) => void) {
  const h = await start(fixture({ continuation: true }));
  const kept = bubbles(h).at(-1)!;
  const ui = uiOf(h);
  setup?.(h);
  const endCompose = ui.composer.end.bind(ui.composer);
  let swapped = false;
  ui.composer.end = (...args: unknown[]) => {
    if ((args[0] as { swap?: boolean } | undefined)?.swap && !swapped) {
      swapped = true;
      queueMicrotask(() => {
        setGlobal(h.game.vm, "swap", true);
        ui.refreshLayouts();
      });
    }
    return endCompose(...args);
  };
  await press(h);
  expect(storyText(h)).toBe("kept adds these words");
  expect(swapped).toBe(true);
  const isLate = (request: any) => request.params.effects.some((effect: any) => effect.element === kept);
  const late = hides(h).filter(isLate);
  expect(late).toHaveLength(1);
  const leaving = hides(h).filter((request) => !isLate(request));
  expect(leaving.length).toBeGreaterThan(0);
  for (const request of leaving) {
    complete(h, request);
  }
  h.releaseLayout();
  await flushMicrotasks(100);
  expect(destroys(h)).not.toContain(kept);
  return { h, kept, late: late[0] };
}


test("the timed continuation does not wait for the content of an `if` in its own entry that leaves late", async () => {
  const { h, kept } = await lateRetirement();
  h.releaseLayout();
  await flushMicrotasks(100);
  expect(destroys(h)).not.toContain(kept);
  const early = writes(h, "kept adds these words").filter((message) => !message.params.held);
  expect(early.length).toBeGreaterThan(0);
  expect(early.flatMap((message) => message.params.elements)).not.toContain(kept);
  for (let i = 0; i < 5; i++) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 100);
  }
  expect(destroys(h).filter((id) => id === kept)).toHaveLength(1);
  const sent = wire(h.messages);
  const destroyed = sent.findIndex((message) => message.method === "ui/destroy" && message.params.element === kept);
  const live = sent.findIndex(
    (message) =>
      message.method === "ui/write-text" &&
      !message.params.held &&
      message.params.instructions.map((entry: any) => entry.text).join("") === "kept adds these words",
  );
  expect(live).toBeGreaterThan(-1);
  expect(destroyed).toBeGreaterThan(live);
});

test.each(["click", "settle", "abandon"] as const)("a late retirement is destroyed exactly once after %s", async (action) => {
  const { h, kept } = await lateRetirement();
  if (action === "click") await press(h);
  else if (action === "settle") uiOf(h).setMotion(false);
  else void uiOf(h).beginBeat(h.game.context.system.now());
  await flushMicrotasks(100);
  expect(destroys(h).filter((id) => id === kept)).toHaveLength(action === "abandon" ? 0 : 1);
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(100);
  expect(destroys(h).filter((id) => id === kept)).toHaveLength(1);
});

test("a late hide the renderer never answers does not stall the line, and a click ends it", async () => {
  const plays: { done: boolean }[] = [];
  const { h, kept } = await lateRetirement((h) => {
    const { motions } = uiOf(h);
    const playOut = motions.playOut.bind(motions);
    motions.playOut = (line: unknown) => {
      const play = { done: false };
      plays.push(play);
      return playOut(line).finally(() => {
        play.done = true;
      });
    };
  });
  h.releaseLayout();
  await flushMicrotasks(100);
  expect(plays.length).toBeGreaterThan(0);
  expect(plays.every((play) => play.done)).toBe(true);
  expect(destroys(h)).not.toContain(kept);
  await press(h);
  await flushMicrotasks(100);
  expect(destroys(h).filter((id) => id === kept)).toHaveLength(1);
});

async function continueWithoutWait(compose: boolean, departure: boolean, instant: boolean) {
  const h = await start(fixture({ departure, hide: false, continuation: true }), compose);
  const kept = roots(h).at(-1);
  const streams = uiOf(h).streams;
  if (instant) {
    const show = streams.show.bind(streams);
    streams.show = () => show(true);
  }
  await press(h);
  h.releaseLayout();
  await flushMicrotasks(100);
  return { h, kept };
}

test.each([[true, false, false], [true, true, false], [true, false, true], [false, false, false], [false, true, true]] as const)(
  "a continuation actually reaches the renderer (compose=%s, departing=%s, instant=%s)",
  async (compose, departure, instant) => {
    const { h, kept } = await continueWithoutWait(compose, departure, instant);
    expect(storyText(h)).toBe("kept adds these words");
    expect(roots(h)[0]).toBe(kept);
    expect(destroys(h)).not.toContain(kept);
    expect(writes(h, "kept adds these words").some((message) => message.params.instant === instant)).toBe(true);
  },
);
});
