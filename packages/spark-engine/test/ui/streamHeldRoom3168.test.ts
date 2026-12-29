import { describe, expect, test } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flattenMessages, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { callInStory } from "../harness/gameUnderTest";

const LAYOUT = (props = "") => `layout phone {
  handset {
    stream.thread ${props} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

define style.handset { width = "220px" }

define style.draft {
  transition = "opacity 0.2s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`;

const AUTO = "#advance=auto #pause=0.6s";

const REPLY = "Anything you can do about it? Because I would rather not wait out here all night.";

const EXAMPLE = `${LAYOUT(AUTO)}
scene start
  [[open phone]]
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: ${REPLY} >
end
`;

const TWO_REPLIES = `${LAYOUT(AUTO)}
scene start
  [[open phone]]
  SAM [send]: first reply
  MIA [receive]: slight problem
  SAM [send]: second reply >
end
`;

const CLICKED = `${LAYOUT()}
scene start
  [[open phone]]
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: ${REPLY}
end
`;

const REACTIVE = `store expanded = true

function toggle()
  expanded = not expanded
end

${EXAMPLE.replace(
  `      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }`,
  `      content.draft #kind=dialogue #variant=send #clear {
        rule
        if expanded then
          text.first
        else
          text.second
        end
      }`,
)}`;

const PROTO = EXAMPLE.replace("layout phone {", "layout __proto__ {").replace("[[open phone]]", "[[open __proto__]]");

const SWAPPED = `store expanded = true

function toggle()
  expanded = not expanded
end

${EXAMPLE.replace(
  `      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }`,
  `      if expanded then
        content.draft #kind=dialogue #variant=send #clear {
          rule
          text
        }
      else
        content.draft #kind=dialogue #variant=send #clear {
          text
        }
      end`,
)}`;

const BESIDE = `store expanded = true

function toggle()
  expanded = not expanded
end

${EXAMPLE.replace(
  "    compose {",
  `    if expanded then
      box.side
    end
    compose {`,
)}`;

const INLINE_HIDDEN = EXAMPLE.replace(
  "content.draft #kind=dialogue #variant=send #clear {",
  "content.draft #kind=dialogue #variant=send #clear #visibility=hidden {",
);

const REMOVED = `store showing = true

function hide_draft()
  showing = false
end

${EXAMPLE.replace(
  `      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }`,
  `      if showing then
        content.draft #kind=dialogue #variant=send #clear {
          rule
          text
        }
      end`,
)}`;

const REVARIED = `store side = "send"

function turn()
  side = "other"
end

${EXAMPLE.replace("content.draft #kind=dialogue #variant=send #clear {", "content.draft #kind=dialogue #variant={side} #clear {")}`;

const NESTED = EXAMPLE.replace(
  `layout phone {
  handset {`,
  `layout handset_screen {
  slot { phone }
  compose {
    content.draft #kind=dialogue #variant=send #clear {
      rule
      text
    }
  }
}

layout phone {
  handset {`,
).replace(
  `    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
`,
  "",
).replace("[[open phone]]", "[[open handset_screen]]");

const EXCHANGE = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}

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

const DUEL = EXCHANGE.replaceAll("[left]", "[west]").replaceAll("[right]", "[east]").replace(
  "scene start",
  `layout duel {
  speakername.duel_name #variant=west { text }
  speakername.duel_name #variant=east { text }
  stream {
    template #kind=dialogue #variant=west { text }
    template #kind=dialogue #variant=east { text }
  }
}

scene start`,
);

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

const said = (h: Harness): string =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((e: any) => e.text).join("");

const wire = (h: Harness): any[] => flattenMessages(h.messages) as any[];

function idOf(h: Harness, name: string, variant?: string): string {
  const created = wire(h).findLast(
    (m) =>
      m?.method === "ui/create" &&
      m.params?.name === name &&
      (variant === undefined || m.params?.attributes?.["data-variant"] === variant),
  );
  expect(created).toBeDefined();
  return created.params.element;
}

function lastSent(h: Harness, id: string, field: "style" | "attributes", key: string): unknown {
  let value: unknown;
  for (const m of wire(h)) {
    if (
      (m?.method === "ui/create" || m?.method === "ui/update") &&
      m.params?.element === id &&
      m.params[field] &&
      key in m.params[field]
    ) {
      value = m.params[field][key];
    }
  }
  return value;
}

function sentSince(h: Harness, mark: number, id: string, key: string, value: unknown): boolean {
  return wire(h)
    .slice(mark)
    .some(
      (m) =>
        (m?.method === "ui/create" || m?.method === "ui/update") &&
        m.params?.element === id &&
        m.params.attributes?.[key] === value,
    );
}

interface Written {
  text: string;
  instant: boolean;
  held: boolean;
}

function written(h: Harness, id: string, from = 0): Written[] {
  return wire(h)
    .slice(from)
    .filter((m) => m?.method === "ui/write-text" && m.params?.elements?.includes(id))
    .map((m) => ({
      text: (m.params.instructions ?? []).map((i: any) => i.text ?? "").join(""),
      instant: Boolean(m.params.instant),
      held: Boolean(m.params.held),
    }));
}

type Look = "absent" | "held" | "shown";

function look(h: Harness, id: string): Look {
  if (lastSent(h, id, "style", "display") === "none") {
    return "absent";
  }
  return lastSent(h, id, "attributes", "data-held-room") === "" ? "held" : "shown";
}

const heldRoom = (h: Harness): Map<any, any> => (h.game.module.ui as any).heldRooms._rooms;

async function tick(h: Harness, ms: number) {
  coordinator(h)?.onUpdate({ deltaMS: ms });
  await flushMicrotasks(5);
}

async function settle(h: Harness) {
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !said(h); i += 1) {
    await tick(h, 0);
  }
  await settle(h);
  return h;
}

async function tickUntil(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && said(h) !== line; elapsed += 20) {
    await tick(h, 20);
  }
  expect(said(h)).toBe(line);
  await settle(h);
}

async function press(h: Harness) {
  coordinator(h)?.onMessage(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await settle(h);
}

async function typed(h: Harness) {
  for (let i = 0; i < 100 && !coordinator(h)?._finishedExecution; i += 1) {
    await tick(h, 100);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
}

async function previewed(source: string, text: string) {
  const line = source.split("\n").findIndex((row) => row.includes(text));
  const h = createHarness(source, line, { reactive: true, autoOpenAll: false, connect: false });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(10);
  await h.preview(line);
  await flushMicrotasks(30);
  return h;
}

describe("an empty element beside a gathered stream (I-3168)", () => {
  test("holds the reply's content, unseen, from the run's first line, and shows it when the reply starts", async () => {
    const h = await play(EXAMPLE);
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("slight problem");
    expect(look(h, draft)).toBe("held");
    expect(lastSent(h, draft, "attributes", "data-held-room")).toBe("");
    expect(written(h, draft).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
    expect(sentSince(h, 0, draft, "data-presence", "initial")).toBe(false);

    await tickUntil(h, "doors locked");
    expect(look(h, draft)).toBe("held");
    expect(sentSince(h, 0, draft, "data-presence", "initial")).toBe(false);

    const before = wire(h).length;
    await tickUntil(h, REPLY);
    expect(look(h, draft)).toBe("shown");
    expect(lastSent(h, draft, "attributes", "data-held-room")).toBeNull();
    expect(sentSince(h, before, draft, "data-presence", "initial")).toBe(true);
    expect(written(h, draft, before).at(-1)).toEqual({ text: REPLY, instant: false, held: false });
    expect(heldRoom(h).size).toBe(0);
  });

  test("an element holding an earlier line's content gets no room for a later line until `#clear` empties it", async () => {
    const h = await play(TWO_REPLIES);
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("first reply");
    expect(look(h, draft)).toBe("shown");
    expect(written(h, draft).map((w) => w.text)).not.toContain("second reply");

    await tickUntil(h, "slight problem");
    await typed(h);
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft).at(-1)).toEqual({ text: "second reply", instant: false, held: true });

    const before = wire(h).length;
    await tickUntil(h, "second reply");
    expect(look(h, draft)).toBe("shown");
    expect(sentSince(h, before, draft, "data-presence", "initial")).toBe(true);
    expect(written(h, draft, before).at(-1)).toEqual({ text: "second reply", instant: false, held: false });
  });

  test("an element `#clear` empties is cleared in the player before the next reply's room is held in it", async () => {
    const h = await play(TWO_REPLIES);
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("first reply");
    const from = wire(h).length;
    await tickUntil(h, "slight problem");
    await typed(h);
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft, from).map((w) => w.text)).toEqual(["", "second reply"]);
  });

  test("a reactive replacement of the element's text leaf is given the held words again", async () => {
    const h = await play(REACTIVE);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    const from = wire(h).length;
    callInStory(h.game, "toggle");
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
    expect(said(h)).toBe("slight problem");
    expect(
      wire(h)
        .slice(from)
        .some((m) => m?.method === "ui/create" && m.params?.name === "text second"),
    ).toBe(true);
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft, from).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
  });

  test("a layout named `__proto__` holds room as any other layout does", async () => {
    const h = await play(PROTO);
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("slight problem");
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
  });

  test("replacing the held element over and over leaves no record of the replaced ones", async () => {
    const h = await play(SWAPPED);
    expect(look(h, idOf(h, "dialogue draft"))).toBe("held");
    for (let i = 0; i < 4; i += 1) {
      callInStory(h.game, "toggle");
      h.game.module.ui.refreshLayouts();
      await flushMicrotasks(30);
    }
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    expect([...(h.game.module.ui as any).heldRooms._rooms.keys()].map((el: any) => el.id)).toEqual([draft]);
  });

  test("a reactive remount elsewhere in the layout leaves the held element's words alone", async () => {
    const h = await play(BESIDE);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    const from = wire(h).length;
    for (let i = 0; i < 2; i += 1) {
      callInStory(h.game, "toggle");
      h.game.module.ui.refreshLayouts();
      await flushMicrotasks(30);
    }
    expect(
      wire(h)
        .slice(from)
        .some((m) => m?.method === "ui/create" && m.params?.name === "box side"),
    ).toBe(true);
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft, from)).toEqual([]);
  });

  test("an empty element in the stream layout's outer layout holds room as one in the layout does", async () => {
    const h = await play(NESTED);
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("slight problem");
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
    await tickUntil(h, REPLY);
    expect(look(h, draft)).toBe("shown");
  });

  test("holding room leaves an element's own inline visibility as the author wrote it", async () => {
    const h = await play(INLINE_HIDDEN);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    await tickUntil(h, REPLY);
    expect(look(h, draft)).toBe("shown");
    expect(
      wire(h).filter(
        (m) =>
          m?.method === "ui/update" &&
          m.params?.element === draft &&
          m.params.style &&
          "visibility" in m.params.style,
      ),
    ).toEqual([]);
  });

  test("removing the held element in a reactive refresh releases its hold", async () => {
    const h = await play(REMOVED);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    callInStory(h.game, "hide_draft");
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
    expect(said(h)).toBe("slight problem");
    expect((h.game.module.ui as any).heldRooms._rooms.size).toBe(0);
  });

  test("a reactive change of the held element's variant releases the room it no longer needs", async () => {
    const h = await play(REVARIED);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    callInStory(h.game, "turn");
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(30);
    expect(said(h)).toBe("slight problem");
    expect(look(h, draft)).toBe("absent");
    expect(lastSent(h, draft, "attributes", "data-held-room")).toBeNull();
  });

  test("a content-only redisplay writes the held words again before the player sweeps", async () => {
    const h = await play(EXAMPLE);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    expect(h.game.load(saved!.data)).toBe(true);
    const from = wire(h).length;
    const connect = h.game.connect;
    h.game.connect = (send) => h.game.redisplay(send);
    try {
      await h.reconnect();
      h.game.module.ui.sweepReconcile();
      await flushMicrotasks(30);
    } finally {
      h.game.connect = connect;
    }
    expect(written(h, draft, from).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
  });

  test("an element held before a reconnect shows when the beat the game reconnects at has written it", async () => {
    const later = await play(EXAMPLE);
    await tickUntil(later, REPLY);
    await typed(later);
    const saved = later.game.saveHere();
    expect(saved).not.toBeNull();

    const h = await play(EXAMPLE);
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    expect(h.game.loadToResume(saved!.data)).toBe(true);
    await h.reconnect();
    h.game.start();
    await flushMicrotasks(10);
    await settle(h);
    expect(said(h)).toBe(REPLY);
    const restored = idOf(h, "dialogue draft");
    expect(restored).toBe(draft);
    const created = wire(h).findLastIndex(
      (m) => m?.method === "ui/create" && m.params?.element === restored,
    );
    expect(sentSince(h, created, restored, "data-held-room", "")).toBe(false);
    expect((h.game.module.ui as any).heldRooms._rooms.size).toBe(0);
    expect(written(h, restored).at(-1)?.text).toBe(REPLY);
  });

  test("a line that ends with `>>` in a stream that waits for a click gathers the reply, which holds its room", async () => {
    const h = await play(CLICKED.replace("doors locked", "doors locked >>"));
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("slight problem");
    expect(look(h, draft)).toBe("absent");
    await typed(h);
    await press(h);
    expect(said(h)).toBe("doors locked");
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
  });

  test("a stream that waits for a click at each line, in a layout the script opened, writes the element when its line starts", async () => {
    const h = await play(CLICKED);
    const draft = idOf(h, "dialogue draft");
    expect(said(h)).toBe("slight problem");
    expect(look(h, draft)).toBe("absent");
    await typed(h);
    await press(h);
    expect(said(h)).toBe("doors locked");
    expect(look(h, draft)).toBe("absent");
    expect(written(h, draft).map((w) => w.text)).not.toContain(REPLY);
    await typed(h);
    const before = wire(h).length;
    await press(h);
    expect(said(h)).toBe(REPLY);
    expect(look(h, draft)).toBe("shown");
    expect(written(h, draft, before).at(-1)).toEqual({ text: REPLY, instant: false, held: false });
  });

  test("a click during the run shows every line and leaves no held room", async () => {
    const h = await play(EXAMPLE);
    const draft = idOf(h, "dialogue draft");
    await tick(h, 10);
    expect(look(h, draft)).toBe("held");
    await press(h);
    expect(said(h)).toBe(REPLY);
    expect(look(h, draft)).toBe("shown");
    expect(written(h, draft).at(-1)?.text).toBe(REPLY);
    expect(heldRoom(h).size).toBe(0);
  });

  test("the preview on a line inside the run holds the room the game holds there", async () => {
    const h = await previewed(EXAMPLE, "doors locked");
    const draft = idOf(h, "dialogue draft");
    expect(look(h, draft)).toBe("held");
    expect(written(h, draft).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
  });

  test("a save taken during the run loads with the room held", async () => {
    const h = await play(EXAMPLE);
    await tickUntil(h, "doors locked");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();

    const loaded = createHarness(EXAMPLE, 0, { autoOpenAll: false });
    await loaded.ready;
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    await loaded.reconnect();
    loaded.game.start();
    await flushMicrotasks(10);
    await settle(loaded);
    const draft = idOf(loaded, "dialogue draft");
    expect(look(loaded, draft)).toBe("held");
    expect(written(loaded, draft).at(-1)).toEqual({ text: REPLY, instant: false, held: true });
  });

});

describe("a layout that opened by itself, gathered to its close across clicks (I-3168)", () => {
  test("holds the second speaker's name at the first line and again after a step back to it", async () => {
    const h = await play(DUEL);
    const east = idOf(h, "speakername duel_name", "east");
    expect(said(h)).toBe("Left one.");
    expect(look(h, east)).toBe("held");
    expect(written(h, east).at(-1)).toEqual({ text: "BUNNY", instant: false, held: true });

    await typed(h);
    await press(h);
    expect(said(h)).toBe("Right one.");
    expect(look(h, east)).toBe("shown");

    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await flushMicrotasks(10);
    await settle(h);
    expect(said(h)).toBe("Left one.");
    const restored = idOf(h, "speakername duel_name", "east");
    expect(look(h, restored)).toBe("held");
    expect(written(h, restored).at(-1)).toEqual({ text: "BUNNY", instant: false, held: true });
  });
});

describe("a reserved entry of a gathered run (I-3210)", () => {
  test("is written held while reserved and typed by its line's identical write when its line starts", async () => {
    const h = await play(EXAMPLE);
    const writesOf = (text: string, from = 0) =>
      wire(h)
        .slice(from)
        .filter(
          (m) =>
            m?.method === "ui/write-text" &&
            (m.params.instructions ?? []).map((i: any) => i.text ?? "").join("") === text,
        )
        .map((m) => ({ instant: Boolean(m.params.instant), held: Boolean(m.params.held) }));
    expect(said(h)).toBe("slight problem");
    expect(writesOf("doors locked")).toEqual([{ instant: false, held: true }]);
    const before = wire(h).length;
    await tickUntil(h, "doors locked");
    expect(writesOf("doors locked", before)).toEqual([{ instant: false, held: false }]);
  });
});

describe("the built-in `exchange` layout (I-3168)", () => {
  test("the second speaker's name holds its room from the first line and shows at every later line of the run", async () => {
    const h = await play(EXCHANGE);
    const right = idOf(h, "speakername exchangename", "right");
    expect(said(h)).toBe("Left one.");
    expect(look(h, right)).toBe("held");
    expect(written(h, right).at(-1)).toEqual({ text: "BUNNY", instant: false, held: true });

    const from = wire(h).length;
    for (const line of ["Right one.", "Left two.", "Right two."]) {
      await tickUntil(h, line);
      expect(look(h, right), `the right name at "${line}"`).toBe("shown");
    }
    const heldAgain = wire(h)
      .slice(from)
      .some(
        (m) =>
          m?.method === "ui/update" &&
          m.params?.element === right &&
          m.params.attributes?.["data-held-room"] === "",
      );
    expect(heldAgain).toBe(false);
  });
});
