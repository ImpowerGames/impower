import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const SOURCE = `define raffles as character with
  name = "RAFFLES"
end

define bunny as character with
  name = "BUNNY"
end

scene start
  RAFFLES [left]:
    Left one.
  BUNNY [right]:
    Right one.
  RAFFLES [left]:
    Left two.
  BUNNY [right]:
    Right two.
  The door opens.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").indexOf(`    ${text}`);

const DUEL = SOURCE.replaceAll("[left]", "[west]").replaceAll("[right]", "[east]").replace(
  "scene start",
  `layout duel in textbox {
  character_name.duel_name #variant=west { text }
  character_name.duel_name #variant=east { text }
  stream {
    template.dialogue #variant=west { text }
    template.dialogue #variant=east { text }
  }
}

scene start`,
);

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

function wire(messages: any[]): any[] {
  return messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );
}

function names(
  h: Harness,
  element = "character_name exchange_name",
  sides: readonly [string, string] = ["left", "right"],
): { left?: string; right?: string } {
  const all = wire(h.messages);
  const shown: { left?: string; right?: string } = {};
  for (const [index, side] of (["left", "right"] as const).entries()) {
    const created = all.findLastIndex(
      (m: any) =>
        m?.method === "ui/create" &&
        m.params?.name === element &&
        m.params?.attributes?.["data-variant"] === sides[index],
    );
    if (created < 0) {
      continue;
    }
    const id = all[created].params.element;
    const text = all
      .slice(created)
      .filter(
        (m: any) =>
          m?.method === "ui/write-text" &&
          m.params?.target === "character_name" &&
          (!m.params.elements || m.params.elements.includes(id)),
      )
      .map((m: any) => (m.params.instructions ?? []).map((i: any) => i.text ?? "").join(""))
      .at(-1);
    if (text) {
      shown[side] = text;
    }
  }
  return shown;
}

const BOTH = { left: "RAFFLES", right: "BUNNY" };

async function previewed(line: number) {
  const h = createHarness(SOURCE, line, { reactive: true, autoOpenAll: false, connect: false });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(10);
  await h.preview(line);
  await flushMicrotasks(30);
  return h;
}

const said = (h: Harness): string =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((e: any) => e.text).join("");

async function tick(h: Harness) {
  for (let i = 0; i < 10; i += 1) {
    coordinator(h)?.onUpdate({ deltaMS: 100 });
    await flushMicrotasks(5);
  }
}

async function clickTo(h: Harness, line: string) {
  for (let i = 0; i < 20 && said(h) !== line; i += 1) {
    await tick(h);
    coordinator(h)?.onMessage(
      EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
    );
    await tick(h);
  }
  expect(said(h)).toBe(line);
}

async function played() {
  const h = createHarness(DUEL, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await tick(h);
  return h;
}

describe("both names of an exchange stay until it closes (I-2744)", () => {
  test("in a preview at a right line", async () => {
    const h = await previewed(lineOf("Right one."));
    expect(names(h)).toEqual(BOTH);
  });

  test("in a preview at a later left line", async () => {
    const h = await previewed(lineOf("Left two."));
    expect(names(h)).toEqual(BOTH);
  });

  test("in a preview moved forward and back within the exchange", async () => {
    const h = await previewed(lineOf("Left two."));
    await h.preview(lineOf("Right two."));
    await flushMicrotasks(30);
    expect(names(h)).toEqual(BOTH);
    await h.preview(lineOf("Right one."));
    await flushMicrotasks(30);
    expect(names(h)).toEqual(BOTH);
  });

  test("after a step back into the exchange", async () => {
    const h = await played();
    await clickTo(h, "Right two.");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await tick(h);
    expect(said(h)).toBe("Left two.");
    expect(names(h, "character_name duel_name", ["west", "east"])).toEqual(BOTH);
  });

  test("after loading a save taken inside the exchange", async () => {
    const h = await played();
    await clickTo(h, "Left two.");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    await clickTo(h, "Right two.");
    expect(h.game.loadToResume(saved!.data)).toBe(true);
    await h.reconnect();
    h.game.start();
    await tick(h);
    expect(said(h)).toBe("Left two.");
    expect(names(h, "character_name duel_name", ["west", "east"])).toEqual(BOTH);
  });
});

describe("a box limited to a speaker keeps that speaker's last line (I-2744)", () => {
  test("after loading a save taken while the other speaker talks", async () => {
    const h = createHarness(
      `define raffles as character with
  name = "RAFFLES"
end

define bunny as character with
  name = "BUNNY"
end

layout main {
  box {
    dialogue.raffles_box #speaker=raffles { text }
    dialogue.bunny_box #speaker=bunny { text }
  }
}

scene start
  RAFFLES:
    Left one.
  BUNNY:
    Right one.
  RAFFLES:
    Left two.
end
`,
      0,
      { autoOpenAll: false },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await tick(h);
    await clickTo(h, "Right one.");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    await clickTo(h, "Left two.");
    expect(h.game.loadToResume(saved!.data)).toBe(true);
    await h.reconnect();
    h.game.start();
    await tick(h);
    expect(said(h)).toBe("Right one.");
    const all = wire(h.messages);
    const shows = (name: string) => {
      const created = all.findLastIndex((m: any) => m?.method === "ui/create" && m.params?.name === name);
      const id = all[created].params.element;
      return all
        .slice(created)
        .filter(
          (m: any) =>
            m?.method === "ui/write-text" &&
            m.params?.target === "dialogue" &&
            (!m.params.elements || m.params.elements.includes(id)),
        )
        .map((m: any) => (m.params.instructions ?? []).map((i: any) => i.text ?? "").join(""))
        .at(-1);
    };
    expect({ raffles: shows("dialogue raffles_box"), bunny: shows("dialogue bunny_box") }).toEqual({
      raffles: "Left one.",
      bunny: "Right one.",
    });
  });
});
