import { describe, expect, test, vi } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";
import { setGlobal } from "@impower/sparkdown/test/vmReads";

type Harness = ReturnType<typeof createHarness>;

const coordinator = (h: Harness): any => (h.game as any)._coordinator;

async function update(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

async function press(h: Harness) {
  await h.game.onReceive(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await update(h);
}

async function finishLine(h: Harness) {
  for (let i = 0; i < 80 && !coordinator(h)?._finishedExecution; i++) {
    h.releasePresence();
    h.releaseLayout();
    h.releaseWords();
    await flushMicrotasks(20);
    await update(h, 100);
  }
  expect(coordinator(h)?._finishedExecution).toBe(true);
}

const ANIMATED = `define character.ada {
  name = "ADA"
}

define image.sky {
  src = "https://example.com/sky.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear {
    stroke
    text
  }
}

scene start
  [[show backdrop sky]]
  ADA: Ready.
  [[animate backdrop with shake]] ADA: This is a long line that keeps typing for a good while so a click lands in the middle of it.
  ADA: Done. >
end
`;

const HELD = (props: string) => `override config.ui {
  layouts_initial = { }
}

define character.ada {
  name = "ADA"
}

define image.first_picture {
  src = "https://example.com/first.png"
}

define image.second_picture {
  src = "https://example.com/second.png"
}

replace layout textbox {
  frame {
    illustration { image }
    backdrop { image }
    slot { dialogue | action | title | heading | transitional | exchange | phone }
  }
}

replace layout dialogue {
  content #clear { text }
}

layout phone {
  thread {
    stream ${props} {
      template.bubble #kind=dialogue #variant=receive { text }
    }
  }
}

override style.textbox {
  (>> frame) {
    min_height = "160px"
    transition = "layout 0.2s"
  }
  (@showing(phone)) { (>> frame) { min_height = "340px" } }
  (>> illustration) {
    image = "first_picture"
  }
}

scene start
  [[show illustration first_picture]]
  [[show backdrop first_picture]]
  ADA: Ready.
  ADA [receive]: The new picture, on a line long enough to still be typing when the click lands. [[show illustration second_picture]] [[animate backdrop with shake]]
  ADA [receive]: Read this as well.
  ADA [receive]: And this.
end
`;

describe("a click that shows a started line whole leaves its picture writes as they were (#3128)", () => {
  test("a picture animation on a typing line is saved once", async () => {
    const h = createHarness(ANIMATED, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    const animates = () =>
      (h.game.module.ui.state.image?.["backdrop"] ?? []).filter((i: any) => i.control === "animate");
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    await press(h);
    await update(h, 100);
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(animates()).toHaveLength(1);
    await press(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(animates()).toHaveLength(1);
  });

  for (const [path, props] of [
    ["a plain line", ""],
    ["a stream run", "#advance=auto"],
  ] as const) {
    test(`a click on ${path} while its frame moves delivers the picture the line held`, async () => {
      const h = createHarness(HELD(props), 0, {
        reactive: true,
        autoOpenAll: false,
        holdPresence: true,
        holdLayout: true,
        holdWords: true,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      });
      const pictureWrites = () =>
        wire(h.messages).filter(
          (message) =>
            message?.method === "ui/write-image" &&
            message.params.target === "illustration" &&
            JSON.stringify(message.params.instructions).includes("second.png"),
        );
      await h.ready;
      expect(h.errors).toEqual([]);
      h.game.start();
      await flushMicrotasks(20);
      await finishLine(h);
      h.reset();
      await press(h);
      for (let i = 0; i < 12 && h.heldLayout().length === 0; i++) {
        h.releasePresence();
        await update(h);
      }
      expect(h.heldLayout().length).toBeGreaterThan(0);
      expect(coordinator(h)._beatStartedMS).toBeNull();
      expect(pictureWrites()).toHaveLength(0);
      const line = "The new picture, on a line long enough to still be typing when the click lands.";
      const lineWrites = () =>
        wire(h.messages).filter(
          (message) =>
            message?.method === "ui/write-text" &&
            message.params.instructions.map((part: { text?: string }) => part.text ?? "").join("").trim() === line,
        );
      expect(lineWrites().some((write) => write.params.held)).toBe(true);
      const entries = structuredClone(h.game.module.ui.streams.entries("phone"));

      await press(h);
      expect(lineWrites().some((write) => !write.params.held && write.params.instant)).toBe(true);
      expect(h.game.module.ui.streams.entries("phone")).toEqual(entries);
      for (let i = 0; i < 12; i++) {
        h.releasePresence();
        h.releaseLayout();
        await update(h);
      }
      expect(pictureWrites()).toHaveLength(1);
      expect(pictureWrites()[0]?.params).toMatchObject({ instant: true, elements: h.game.module.ui.findIds("illustration") });
      const saved = h.game.module.ui.state.image?.["illustration"] ?? [];
      expect(saved.filter((record: any) => record.assets?.includes("second_picture"))).toHaveLength(1);
      const backdrop = h.game.module.ui.state.image?.["backdrop"] ?? [];
      expect(backdrop.filter((record: any) => record.control === "animate")).toHaveLength(1);
    });
  }

  test("a click before the line's beat reaches the player sends the settled picture after the timed one", async () => {
    const h = createHarness(PICTURE(), 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    const pictureWrites = () =>
      wire(h.messages).filter(
        (message) =>
          message?.method === "ui/write-image" &&
          message.params.target === "picture" &&
          JSON.stringify(message.params.instructions).includes("new.png"),
      );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    h.reset();
    let release!: () => void;
    const realization = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ui = h.game.module.ui;
    const closeBeat = ui.closeBeat.bind(ui);
    vi.spyOn(ui, "closeBeat").mockImplementationOnce(() => {
      ui.composeWait(realization);
      closeBeat();
    });
    await press(h);
    for (let i = 0; i < 20 && coordinator(h)._beatStartedMS !== null; i++) {
      await update(h, 100);
    }
    expect(coordinator(h)._beatStartedMS).toBeNull();
    expect(pictureWrites()).toEqual([]);
    await press(h);
    release();
    await flushMicrotasks(30);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(pictureWrites().map((write) => write.params.instant)).toEqual([false, true]);
    expect(ui.state.image?.["picture"]?.at(-1)?.assets).toEqual(["new_picture"]);
  });

  test("a held show reaches every holder when an indexed animation on one holder follows it", async () => {
    const h = createHarness(PICTURE(true), 0, {
      reactive: true,
      autoOpenAll: false,
      holdLayout: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    const pictureWrites = () =>
      wire(h.messages).filter(
        (message) => message?.method === "ui/write-image" && JSON.stringify(message.params.instructions).includes("new.png"),
      );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    const ui = h.game.module.ui;
    const ids = ui.findIds("picture");
    expect(ids).toHaveLength(2);
    h.reset();
    await press(h);
    for (let i = 0; i < 20 && h.heldLayout().length === 0; i++) {
      await update(h, 100);
    }
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(pictureWrites()).toEqual([]);
    await press(h);
    h.releaseLayout();
    await flushMicrotasks(30);
    expect(ui.state.image?.["picture"]?.at(-1)?.assets).toEqual(["new_picture"]);
    expect(pictureWrites().flatMap((write) => write.params.elements ?? ids).sort()).toEqual([...ids].sort());
  });

  test("a click after a reconnect rebuilt the screen settles no picture on an element the line never wrote", async () => {
    const h = createHarness(PICTURE(), 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    await press(h);
    await update(h, 100);
    expect(coordinator(h)._finishedExecution).toBe(false);
    const ui = h.game.module.ui as any;
    const recorded = (ui.motions._beatPictures ?? []).flatMap((picture: any) => picture.elements);
    expect(recorded.length).toBeGreaterThan(0);
    await h.reconnect();
    await flushMicrotasks(30);
    h.reset();
    expect(recorded.every((el: any) => !ui.attached(el))).toBe(true);
    expect(recorded.every((el: any) => ui.findIds("picture").includes(el.id))).toBe(true);
    await press(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    const settled = wire(h.messages).filter(
      (message) => message?.method === "ui/write-image" && message.params.target === "picture",
    );
    expect(settled).toEqual([]);
    expect(ui.state.image?.["picture"]?.at(-1)?.assets).toEqual(["new_picture"]);
  });

  for (const composeBeats of [true, false]) {
    test(`a click settles the line's picture only on the holders it wrote, with composeBeats ${composeBeats}`, async () => {
      const h = createHarness(HOLDERS(), 0, {
        reactive: true,
        autoOpenAll: false,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = composeBeats;
        },
      });
      const ui = h.game.module.ui;
      const writes = (name: string) =>
        wire(h.messages).filter(
          (message) =>
            message?.method === "ui/write-image" &&
            message.params.instructions.some((instruction: any) => instruction.content?.imageNames === name),
        );
      await h.ready;
      expect(h.errors).toEqual([]);
      h.game.start();
      await flushMicrotasks(30);
      await finishLine(h);
      const [original] = ui.findIds("picture");
      expect(original).toBeDefined();
      h.reset();
      await press(h);
      await update(h, 100);
      expect(coordinator(h)._finishedExecution).toBe(false);
      expect(writes("scripted").map((write) => write.params.instant)).toEqual([false]);
      setGlobal(h.game.vm, "extra", true);
      ui.refreshLayouts();
      await flushMicrotasks(30);
      const [kept, added] = ui.findIds("picture");
      expect(kept).toBe(original);
      expect(added).toBeDefined();
      h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: added, image: "resting" } } as never);
      await flushMicrotasks(30);
      h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: added, image: "hovered" } } as never);
      await flushMicrotasks(30);
      expect(writes("hovered").at(-1)?.params.elements).toEqual([added]);
      h.reset();
      await press(h);
      expect(coordinator(h)._finishedExecution).toBe(true);
      const settled = writes("scripted");
      expect(settled.map((write) => write.params.instant)).toEqual([true]);
      expect(settled.map((write) => write.params.elements)).toEqual([[original]]);
    });
  }

  test("a click sends a held show to the holder a style left alone and not to the one it hovered", async () => {
    const h = createHarness(HOLDERS(true).replace("store extra = false", "store extra = true").replace("exchange }\n  }\n}", "exchange }\n  }\n}\n\noverride style.textbox {\n  (>> frame) {\n    transition = \"layout 0.2s\"\n  }\n}"), 0, {
      reactive: true,
      autoOpenAll: false,
      holdLayout: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    const ui = h.game.module.ui;
    const writes = (name: string) =>
      wire(h.messages).filter(
        (message) =>
          message?.method === "ui/write-image" &&
          message.params.instructions.some((instruction: any) => instruction.content?.imageNames === name),
      );
    const style = async (element: string, image: string) => {
      h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image } } as never);
      await flushMicrotasks(30);
    };
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(30);
    await finishLine(h);
    const ids = ui.findIds("picture");
    expect(ids).toHaveLength(2);
    const [unchanged, hovered] = ids as [string, string];
    await style(unchanged, "resting");
    await style(hovered, "resting");
    h.reset();
    await press(h);
    for (let i = 0; i < 20 && h.heldLayout().length === 0; i++) {
      await update(h, 10);
    }
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(writes("scripted")).toEqual([]);
    await style(hovered, "hovered");
    expect(writes("hovered").at(-1)?.params.elements).toEqual([hovered]);
    h.reset();
    await press(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(writes("scripted").map((write) => ({ instant: write.params.instant, elements: write.params.elements }))).toEqual([
      { instant: true, elements: [unchanged] },
    ]);
  });

  test("a click with beat composition off finishes the line's animated layout close at once", async () => {
    const h = createHarness(HUD, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = false;
      },
    });
    const lineIsWhole = () =>
      wire(h.messages).some(
        (message) =>
          message?.method === "ui/write-text" &&
          message.params.instant &&
          message.params.instructions
            .map((part: { text?: string }) => part.text ?? "")
            .join("")
            .includes("This line is long enough"),
      );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(25);
    for (let i = 0; i < 20; i++) {
      h.releaseAnimations();
      await update(h, 100);
    }
    expect(h.game.module.ui.findIds("hud_label")).toHaveLength(1);
    h.reset();
    await press(h);
    await update(h, 100);
    expect(wire(h.messages).some((message) => message?.method === "ui/animate")).toBe(true);
    expect(h.game.module.ui.findIds("hud_label")).toHaveLength(1);
    expect(lineIsWhole()).toBe(false);
    await press(h);
    expect(lineIsWhole()).toBe(true);
    expect(h.game.module.ui.findIds("hud_label")).toEqual([]);
    h.releaseAnimations();
  });

  test("a click leaves a cast entry's picture animation saved once", async () => {
    const h = createHarness(CAST_ANIMATED, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    const animates = () =>
      Object.values(h.game.module.ui.state.casts ?? {})
        .flatMap((cast) => cast.entries.flatMap((entry) => entry.image?.["portrait"] ?? []))
        .filter((picture) => picture.control === "animate").length;
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(25);
    for (let i = 0; i < 12; i++) {
      await update(h, 100);
    }
    h.reset();
    await press(h);
    await update(h, 100);
    expect(animates()).toBe(1);
    expect(coordinator(h)._finishedExecution).toBe(false);
    await press(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(animates()).toBe(1);
  });

  test("a click keeps a holder empty when the line shows a picture in it and then hides every holder", async () => {
    const h = createHarness(MIXED, 0, {
      reactive: true,
      autoOpenAll: false,
      holdLayout: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    const ids = h.game.module.ui.findIds("picture");
    expect(ids).toHaveLength(2);
    h.reset();
    await press(h);
    for (let i = 0; i < 20 && h.heldLayout().length === 0; i++) {
      await update(h, 100);
    }
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(Object.keys(coordinator(h)._instructions.image)).toEqual(["picture#0", "picture"]);
    await press(h);
    h.releaseLayout();
    await flushMicrotasks(30);
    const first = ids[0];
    const writes = wire(h.messages).filter(
      (message) =>
        message?.method === "ui/write-image" &&
        (message.params.elements?.includes(first) ?? message.params.target.startsWith("picture")),
    );
    expect(writes.at(-1)?.params.instructions.map((entry: any) => entry.control)).toEqual(["hide"]);
  });

  async function clickDuringFrameMotion(source: string, picture: string) {
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      holdLayout: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    const imageWrites = () =>
      wire(h.messages)
        .filter((message) => message?.method === "ui/write-image")
        .map((message) => message.params);
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    const drawn = imageWrites().findLast(
      (write) => write.target === "portrait" && JSON.stringify(write.instructions).includes(picture),
    );
    expect(drawn?.elements).toHaveLength(1);
    const holder: string = drawn.elements[0];
    h.reset();
    await press(h);
    for (let i = 0; i < 12 && h.heldLayout().length === 0; i++) {
      h.releasePresence();
      await update(h);
    }
    expect(h.heldLayout().length).toBeGreaterThan(0);
    const read = () => ({
      clears: imageWrites().filter(
        (write) => write.target === "portrait" && write.elements?.includes(holder) && write.instructions.length === 0,
      ),
      removed: wire(h.messages).filter(
        (message) => message?.method === "ui/destroy" && holder.startsWith(`${message.params.element}-`),
      ).length,
      standing: ((h.game.module.ui as any).findElements("portrait") as { id: string }[]).some(({ id }) => id === holder),
    });
    const before = read();
    await press(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    return { before, after: read() };
  }

  test("a click during the frame's motion sends the cast's held picture clear at once", async () => {
    const { before, after } = await clickDuringFrameMotion(CAST_CLEAR, "ada.png");
    expect(before).toEqual({ clears: [], removed: 0, standing: true });
    expect(after.clears).toHaveLength(1);
    expect(after.clears[0]?.instant).toBe(true);
    expect(after).toMatchObject({ removed: 0, standing: true });
  });

  const OTHER_ENTRY = CAST_CLEAR.replace("show portrait ada", "show portrait first_picture");

  test("a picture in an entry of its own is gone with that entry before a click during the frame's motion", async () => {
    const { before, after } = await clickDuringFrameMotion(OTHER_ENTRY, "first.png");
    expect(before).toMatchObject({ removed: 1, standing: false });
    expect(after).toMatchObject({ removed: 1, standing: false });
  });

  test("a click during the frame's motion ends the @hide of an entry that the line drops", async () => {
    const { before, after } = await clickDuringFrameMotion(`${PORTRAIT_HIDE}${OTHER_ENTRY}`, "first.png");
    expect(before.removed).toBe(0);
    expect(after).toMatchObject({ removed: 1, standing: false });
  });

  test("a click during the frame's motion shows the line whole in its cast entry", async () => {
    const h = createHarness(CAST, 0, {
      reactive: true,
      autoOpenAll: false,
      holdLayout: true,
      holdWords: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    const line = "This line still has words to reveal when the next click arrives.";
    const castWrites = () =>
      wire(h.messages).filter(
        (message) =>
          message?.method === "ui/write-text" &&
          message.params.target !== "dialogue" &&
          message.params.instructions.map((part: { text?: string }) => part.text ?? "").join("") === line,
      );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(20);
    await finishLine(h);
    h.reset();
    await press(h);
    for (let i = 0; i < 20 && h.heldLayout().length === 0; i++) {
      await update(h, 100);
    }
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(castWrites().at(-1)?.params.held).toBe(true);
    await press(h);
    h.releaseLayout();
    await flushMicrotasks(30);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(castWrites().at(-1)?.params.instant).toBe(true);
  });
});

const PICTURE = (holders = false) => `define character.ada {
  name = "ADA"
}

define image.old_picture {
  src = "https://example.com/old.png"
}

define image.new_picture {
  src = "https://example.com/new.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    picture { image }
${holders ? "    picture { image }\n" : ""}    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}
${holders ? "\noverride style.textbox {\n  (>> frame) {\n    transition = \"layout 0.2s\"\n  }\n}\n" : ""}
scene start
  [[show picture old_picture]]
  ADA: Ready.
  ${holders ? "" : "[[show picture new_picture with fadein over 1s]] "}ADA: This line is long enough to be typing when the player clicks again.${holders ? " [[show picture new_picture with fadein over 1s]] [[animate picture#0 with shake]]" : ""}
  ADA: Done. >
end
`;

const HOLDERS = (afterWords = false) => `store extra = false

define character.ada {
  name = "ADA"
}

define image.resting {
  src = "https://example.com/resting.png"
}

define image.scripted {
  src = "https://example.com/scripted.png"
}

define image.hovered {
  src = "https://example.com/hovered.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    picture { image }
    if extra then
      picture { image }
    end
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

override style.picture {
  image = "resting"
  (@hovered) { image = "hovered" }
}

scene start
  ADA: Ready.
  ${afterWords ? "" : "[[show picture scripted with fadein over 4s]] "}ADA: A long line the player will complete early, after another holder has arrived with its own picture.${afterWords ? " [[show picture scripted with fadein over 4s]]" : ""}
  ADA: Done. >
end
`;

const MIXED = `define character.ada {
  name = "ADA"
}

define image.old_picture {
  src = "https://example.com/old.png"
}

define image.new_picture {
  src = "https://example.com/new.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    picture { image }
    picture { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

override style.textbox {
  (>> frame) {
    transition = "layout 0.2s"
  }
}

override style.picture {
  (@hide) {
    opacity = 0
    transition = "opacity 0.2s"
  }
}

scene start
  [[show picture#0 old_picture]]
  ADA: Ready.
  [[show picture#0 new_picture with fadein over 1s]] [[hide picture]] ADA: This line is long enough to still be typing when the player clicks again.
  ADA: Done. >
end
`;

const CAST_CLEAR = `define character.ada {
  name = "ADA"
}

define image.ada {
  src = "https://example.com/ada.png"
}

define image.first_picture {
  src = "https://example.com/first.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame { slot { dialogue | action | title | heading | transitional | exchange } }
}

replace layout dialogue {
  content #clear { text }
  cast {
    template.actor {
      portrait #clear { image }
      content { text }
    }
  }
}

override style.textbox { (>> frame) { transition = "layout 0.2s" } }

scene start
  ADA: Ready. [[show portrait ada]]
  ADA: This line still has words to reveal when the next click arrives.
  ADA: Done. >
end
`;

const PORTRAIT_HIDE = `override style.dialogue {
  (>> portrait) {
    transition = "opacity 2s"
    (@hide) { opacity = 0 }
  }
}

`;

const HUD = `replace layout main {
  talkbox { content #kind=dialogue #clear { text } }
}

layout hud {
  hud_label { text "HUD" }
}

scene start
  [[open hud]] Ready.
  [[close hud with fadeout over 3s]] This line is long enough for the player to click while the words are still coming up on the screen.
  Done. >
end
`;

const CAST_ANIMATED = `define character.ada {
  name = "ADA"
}

define image.portrait_asset {
  src = "https://example.com/portrait.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame { slot { dialogue | action | title | heading | transitional | exchange } }
}

replace layout dialogue {
  content #clear { text }
  cast { template.actor { portrait { image } } }
}

scene start
  [[show portrait portrait_asset]] ADA: Ready.
  [[animate portrait with shake]] ADA: This line is long enough for the player to click while the words are still coming up on the screen.
  ADA: Done. >
end
`;

const CAST = `define character.ada {
  name = "ADA"
}

define image.landscape {
  src = "https://example.com/landscape.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    picture { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
  cast { template.actor { content { text } } }
}

override style.textbox { (>> frame) { transition = "layout 0.2s" } }

scene start
  [[show picture landscape]]
  ADA: Ready.
  ADA: This line still has words to reveal when the next click arrives.
  ADA: Done. >
end
`;
