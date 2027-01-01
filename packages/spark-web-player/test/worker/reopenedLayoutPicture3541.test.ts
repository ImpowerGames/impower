import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { RollBackGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/RollBackGameMessage";
import { RollForwardGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/RollForwardGameMessage";
import { describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const PICTURES = `define image.SEAL {
  src = "https://example.com/seal.svg"
}

define image.PLAIN {
  src = "https://example.com/plain.svg"
}
`;

const REOPENED = `${PICTURES}
layout holder {
  emblem {
    image
  }
  bare {
    image
  }
  note {
    text
  }
}

define style.holder {
  (>> emblem) {
    image = "PLAIN"
  }
}

scene start
  [[open holder]]
  [[show emblem SEAL]]
  [[show bare SEAL]]
  @note: Kept note.
  Line one.

  [[close holder]]
  Line two.

  [[open holder]]
  Line three.

  Line four.

  [[close holder]]
  Line five.

  [[show emblem SEAL]]
  [[show bare SEAL]]
  Line six.

  [[open holder]]
  Line seven.

  Line eight.

  [[show emblem SEAL]]
  Line nine.
end
`;

const SPOKEN = `${PICTURES}
replace layout dialogue {
  bare {
    image
  }
  content #clear {
    text
  }
}

scene start
  HERO: Line zero.

  [[show bare SEAL]]
  HERO: Line one.

  Line two.

  HERO: Line three.

  HERO: Line four.
end
`;

async function previewed(text: string, path: string[]) {
  const at = (find: string) => text.split("\n").findIndex((l) => l.includes(find));
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line: at(path[0]!) },
  });
  try {
    await h.compile();
    for (const step of path) {
      await h.select(at(step));
      await settle(40);
    }
    const element = (name: string) => h.overlay.querySelector<HTMLElement>(`.${name}`);
    const pictures = (name: string) =>
      [...(element(name)?.querySelectorAll(".instance") ?? [])].flatMap((el) => el.getAttribute("image") ?? []);
    const { image, styleImageNames, text: texts } = h.workerState.gameState.game!.module.ui.state;
    return {
      emblem: pictures("emblem"),
      bare: pictures("bare"),
      note: element("note")?.textContent ?? "",
      saved: {
        image: Object.keys(image ?? {}),
        held: Object.keys(styleImageNames ?? {}),
        note: texts?.["note"] !== undefined,
      },
    };
  } finally {
    h.dispose();
  }
}

const EMPTY = { emblem: [], bare: [], note: "", saved: { image: [], held: [], note: false } };

describe("a preview after a layout closes and opens again (#3541)", () => {
  it("shows the script's pictures and text until the layout closes", async () => {
    expect(await previewed(REOPENED, ["Line one."])).toEqual({
      emblem: ["SEAL"],
      bare: ["SEAL"],
      note: "Kept note.",
      saved: { image: ["emblem", "bare"], held: ["emblem"], note: true },
    });
  }, 120_000);

  for (const line of ["Line three.", "Line four.", "Line seven.", "Line eight."]) {
    it(`opens fresh at "${line}"`, async () => {
      expect(await previewed(REOPENED, [line])).toEqual(EMPTY);
      expect(await previewed(REOPENED, ["Line one.", line])).toEqual(EMPTY);
    }, 120_000);
  }

  it("draws a picture the script shows after the layout opens again", async () => {
    expect((await previewed(REOPENED, ["Line eight.", "Line nine."])).emblem).toEqual(["SEAL"]);
  }, 120_000);

  it("plays, steps back and steps forward alike", async () => {
    const from = REOPENED.split("\n").findIndex((l) => l.includes("Line one."));
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: REOPENED }],
      startFrom: { file: MAIN_URI, line: from },
      manualClock: true,
    });
    const c = h.controller as any;
    const line = () => /Line [a-z]+\./.exec(h.overlay.textContent ?? "")?.[0];
    const shown = () => ({
      line: line(),
      pictures: ["emblem", "bare"].map((name) =>
        [...h.overlay.querySelectorAll(`.${name} .instance`)].flatMap((el) => el.getAttribute("image") ?? []),
      ),
      note: h.overlay.querySelector(".note")?.textContent ?? "",
      open: h.overlay.querySelector(".emblem") !== null,
    });
    const tap = async () => {
      const before = line();
      for (let i = 0; i < 3 && line() === before; i += 1) {
        c._app.emit(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
        await settle(10);
        await h.tick(1000 / 60, 120);
      }
    };
    const roll = async (forward: boolean, to: string) => {
      for (let i = 0; i < 4 && line() !== to; i += 1) {
        const rolled = forward
          ? await c.handleRollForwardGame(RollForwardGameMessage.type.request({ to: "beat" }))
          : await c.handleRollBackGame(RollBackGameMessage.type.request({ to: "beat" }));
        expect(rolled.result).toMatchObject({ moved: true });
        await settle(20);
        await h.tick(1000 / 60, 60);
      }
    };
    const full = { line: "Line one.", pictures: [["SEAL"], ["SEAL"]], note: "Kept note.", open: true };
    const closed = { line: "Line two.", pictures: [[], []], note: "", open: false };
    const reopened = { line: "Line three.", pictures: [[], []], note: "", open: true };
    const later = { ...reopened, line: "Line four." };
    try {
      await h.compile();
      await h.select(from);
      await settle(40);
      expect(await c.startGameAndApp()).toBe(true);
      await settle(40);
      await h.tick(1000 / 60, 120);
      expect(shown()).toEqual(full);
      for (const expected of [closed, reopened, later]) {
        await tap();
        expect(shown()).toEqual(expected);
      }
      for (const expected of [reopened, closed, full]) {
        await roll(false, expected.line);
        expect(shown()).toEqual(expected);
      }
      for (const expected of [closed, reopened, later]) {
        await roll(true, expected.line);
        expect(shown()).toEqual(expected);
      }
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("forgets the picture of a layout a line opened by itself", async () => {
    expect((await previewed(SPOKEN, ["Line one."])).bare).toEqual(["SEAL"]);
    for (const line of ["Line three.", "Line four."]) {
      expect(await previewed(SPOKEN, [line])).toEqual(EMPTY);
    }
  }, 120_000);
});
