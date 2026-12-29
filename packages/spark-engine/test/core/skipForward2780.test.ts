import { beatText } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test, vi } from "vitest";
import {
  createHarness,
  flushMicrotasks,
  MAIN_URI,
  type UIHarness,
} from "../ui/harness/uiTestHarness";
import { updateGame } from "../ui/harness/reactiveDrivers";
import { wire } from "../ui/harness/wireMessages";

const DEFINES = `define character.HERO {
  name = "HERO"
}

define image.SPRITE {
  src = "https://example.com/hero.png"
}

define audio.theme {
  src = "https://example.com/theme.wav"
}

define audio.hello {
  src = "https://example.com/hello.wav"
}
`;

const story = (body: string) => `${DEFINES}
scene start
${body}
end
`;

const LINES = story(`  The first line.

  HERO:
    [[show portrait SPRITE with fadein over 2s]]
    ((play music theme loop))
    ((play voice hello))
    The passing line. >>

  HERO:
    [[hide portrait after 1s over 2s]]
    The second <wait=3>line.

  The third line.
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      Left.
  end`);

const SCREENS = `${DEFINES}
define video.intro {
  src = "https://example.com/intro.mp4"
}

scene start
  The first line.
  [[play intro]]
  [[load Two]]
  The second line.
end

scene Two
  The other scene.
end
`;

const coordinator = (h: UIHarness): any => (h.game as any)._coordinator;

const text = (h: UIHarness) => beatText(h.game.vm).trim();

async function begin(source: string): Promise<UIHarness> {
  const h = createHarness(source, 0, {
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.jumpToFlow("start");
  h.game.start();
  await flushMicrotasks(20);
  return h;
}

const skip = async (h: UIHarness) => {
  const result = await h.game.skipForward("beat");
  await flushMicrotasks(30);
  return result;
};

const goOn = async (h: UIHarness) => {
  h.game.clickedToContinue();
  await flushMicrotasks(30);
  for (let i = 0; i < 4; i += 1) {
    await updateGame(h, 16);
  }
};

const moves = (h: UIHarness) =>
  wire(h.messages).filter(
    (m: any) =>
      m.method === "ui/animate" ||
      (["ui/write-text", "ui/write-image"].includes(m.method) &&
        m.params.instructions?.length > 0 &&
        !m.params.instant),
  );

const started = (h: UIHarness, channel: string) =>
  wire(h.messages)
    .filter((m: any) => m.method === "audio/batch" && m.params.channel === channel)
    .flatMap((m: any) => m.params.updates)
    .filter((update: any) => update.control === "start")
    .map((update: any) => update.key);

describe("skipping forward from the newest line", () => {
  test("passes a line that carries on by itself, shows the next line at once, and moves and waits for nothing", async () => {
    const h = await begin(LINES);
    expect(text(h)).toBe("The first line.");
    h.reset();
    const states: unknown[] = [];
    const lines: string[] = [];
    const show = h.game.module.ui.line.bind(h.game.module.ui);
    h.game.module.ui.line = (instructions) => {
      states.push(h.game.context.system.skipping);
      lines.push((instructions.text?.["dialogue"] ?? []).map((event) => event.text ?? "").join(""));
      show(instructions);
    };
    const result = await skip(h);
    expect(result).toMatchObject({ moved: true, skipped: true, stopped: false });
    expect(text(h)).toBe("The second line.");
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(moves(h)).toEqual([]);
    expect(lines).toContain("The passing line.");
    expect(lines.at(-1)).toBe("The second line.");
    expect(new Set(states)).toEqual(new Set([true]));
    expect(h.game.context.system.skipping).toBe(false);
  });

  test("starts the music a passed line starts, and not its voice", async () => {
    const h = await begin(LINES);
    h.reset();
    await skip(h);
    expect(text(h)).toBe("The second line.");
    expect(started(h, "music")).toEqual(["audio.theme"]);
    expect(started(h, "voice")).toEqual([]);
  });

  test("the same lines move and type when the player clicks through them", async () => {
    const h = await begin(LINES);
    h.reset();
    await goOn(h);
    expect(text(h)).toBe("The passing line.");
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(started(h, "voice")).toEqual(["audio.hello"]);
    const methods = moves(h).map((m: any) => m.method);
    expect(methods).toContain("ui/write-image");
    expect(methods).toContain("ui/write-text");
    for (let i = 0; i < 400 && text(h) !== "The second line."; i += 1) {
      await updateGame(h, 16);
    }
    expect(text(h)).toBe("The second line.");
    expect(coordinator(h)._finishedExecution).toBe(false);
  });

  test("passes a cutscene and a load line without playing the one or opening the loading screen of the other", async () => {
    const skipped = await begin(SCREENS);
    const loading = vi.spyOn(skipped.game.module.ui, "beginLoading");
    skipped.reset();
    await skip(skipped);
    expect(text(skipped)).toBe("The second line.");
    const played = (h: UIHarness) =>
      wire(h.messages).filter((m: any) => m.method === "ui/play-cutscene").length;
    expect(played(skipped)).toBe(0);
    expect(loading).not.toHaveBeenCalled();
    const clicked = await begin(SCREENS);
    clicked.reset();
    await goOn(clicked);
    expect(played(clicked)).toBe(1);
    expect(text(clicked)).not.toBe("The second line.");
  });

  test("leaves the next line the player goes on to with its own typing", async () => {
    const h = await begin(LINES);
    await skip(h);
    h.reset();
    await goOn(h);
    expect(text(h)).toBe("The third line.");
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(moves(h).some((m: any) => m.method === "ui/write-text")).toBe(true);
  });

  test("stops at a menu, and at the end of the story, with the reason", async () => {
    const h = await begin(LINES);
    for (let i = 0; i < 10 && !h.game.history.skipForwardRefusal; i += 1) {
      await skip(h);
    }
    expect(await skip(h)).toMatchObject({ moved: false, reason: "Make a choice to skip on." });
    h.game.chosePathToContinue(0);
    await flushMicrotasks(30);
    for (let i = 0; i < 10 && !h.game.ending; i += 1) {
      await skip(h);
    }
    expect(h.game.ending).not.toBeNull();
    expect(await skip(h)).toMatchObject({ moved: false, reason: "The story has ended." });
  });

  test("steps through the lines already seen before it goes on to new ones", async () => {
    const h = await begin(LINES);
    await skip(h);
    await h.game.rollBack("beat");
    expect(text(h)).toBe("The first line.");
    expect(await skip(h)).toMatchObject({ moved: true, restored: {} });
    expect(text(h)).toBe("The second line.");
    expect(await skip(h)).toMatchObject({ moved: true, skipped: true });
    expect(text(h)).toBe("The third line.");
  });

  test("stops on a line with a breakpoint and says so", async () => {
    const h = await begin(LINES);
    const line = LINES.split("\n").findIndex((l) => l.includes("The third line."));
    h.game.setBreakpoints([{ file: MAIN_URI, line }]);
    await skip(h);
    expect(await skip(h)).toMatchObject({ moved: true, skipped: true, stopped: true });
    expect(h.game.awaitingResume).toBe(true);
  });

  test("shows the rest of a line it leaves while the line types", async () => {
    const h = await begin(LINES);
    expect(coordinator(h)._finishedExecution).toBe(false);
    const left = coordinator(h);
    await skip(h);
    expect(left._finishedExecution).toBe(true);
  });

  test("clears the skip state when the story raises on the way", async () => {
    const h = await begin(LINES);
    h.game.continue = () => {
      throw new Error("raised");
    };
    await expect(h.game.skipForward("beat")).rejects.toThrow("raised");
    expect(h.game.context.system.skipping).toBe(false);
  });
});
