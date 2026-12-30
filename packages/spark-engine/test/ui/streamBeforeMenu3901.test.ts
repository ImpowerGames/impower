import { describe, expect, test } from "vitest";
import type { StreamState } from "../../src/game/modules/ui/types/StreamState";
import { finishThenPress } from "./harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "./harness/storyWays";
import { createHarness, MAIN_URI } from "./harness/uiTestHarness";

const { everyWay, loaded, resumed, played, playTo, started, previewed } = storyWays();

const story = (props: string, first = "One.") => `store mode = "auto"

define character.MIA {
  name = "MIA"
}

layout phone {
  stream.thread ${props} {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  [[open phone]]
  MIA: ${first}
  MIA: Two.
  MIA: Three.
  choose
    * [Go on]
      MIA: Four.
    * [Turn back]
      MIA: Eight.
  end
end
`;

const thread = (h: Harness): string[] =>
  ((h.game.module.ui.state.streams?.["phone/0"] as StreamState | undefined)?.entries ?? []).map((entry) =>
    (entry.text?.["dialogue"] ?? []).map(({ text }) => text).join(""),
  );

const waiting = (h: Harness): string[] =>
  h.game.module.interpreter.queuedBeats.map((beat) =>
    (beat.text?.["dialogue"] ?? []).map(({ text }) => text).join(""),
  );

async function resumedFrom(source: string, saved: string) {
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    beforeConnect: (game) => expect(game.loadToResume(saved)).toBe(true),
  });
  await h.ready;
  h.game.context.system.previewing = undefined;
  h.game.start();
  await settle(h);
  return h;
}

const read = (h: Harness) => ({ line: shownLine(h), thread: thread(h), waiting: waiting(h) });

describe("a run of lines gathered up to a menu (I-3901)", () => {
  test.each(["#advance=auto", "#advance={mode}"])(
    "goes on from the line shown after a load and a resume, with %s",
    async (props) => {
      const source = story(props);
      const first = { line: "One.", thread: ["One.", "Two.", "Three."], waiting: ["Two.", "Three."] };
      const last = { line: "Three.", thread: ["One.", "Two.", "Three."], waiting: [] };
      expect(read(await started(source))).toEqual(first);
      expect(read(await played(source, "Three."))).toEqual(last);
      for (const h of [await loaded(source, "One.", "Three."), await resumed(source, "One.")]) {
        expect(read(h)).toEqual(first);
        await finishThenPress(h);
        await settle(h);
        expect(read(h)).toEqual(last);
      }
      expect(read(await resumed(source, "Three."))).toEqual(last);
    },
    60_000,
  );

  test.each(["#advance=auto", "#advance={mode}"])(
    "holds the same entries however its lines are reached, with %s",
    async (props) => {
      await everyWay(story(props, "One. >"), "One.", "Three.", thread);
      expect(thread(await previewed(story(props), "Two."))).toEqual(["One.", "Two.", "Three."]);
    },
    60_000,
  );

  test("goes on from the menu stepped back to, by another choice and after a resume", async () => {
    const source = story("#advance=auto").replace(
      "      MIA: Four.\n",
      "      MIA: Four.\n      MIA: Five.\n      choose\n        * [Stop]\n          MIA: Six.\n      end\n",
    );
    const menu = { line: "Three.", thread: ["One.", "Two.", "Three."], waiting: [] };
    const h = await played(source, "Three.");
    h.game.chosePathToContinue(0);
    await settle(h);
    await playTo(h, "Five.");
    expect(await h.game.rollBack("choice")).toMatchObject({ moved: true });
    await settle(h);
    for (let i = 0; i < 5 && shownLine(h) !== "Three."; i += 1) {
      await h.game.rollBack("beat");
      await settle(h);
    }
    expect(read(h)).toEqual(menu);
    const next = await resumedFrom(source, h.game.saveHere()!.data);
    expect(read(next)).toEqual(menu);
    for (const game of [h, next]) {
      game.game.chosePathToContinue(1);
      await settle(game);
      expect(read(game)).toEqual({ line: "Eight.", thread: ["One.", "Two.", "Three.", "Eight."], waiting: [] });
    }
  }, 60_000);

  test("shows a line once after a resume from a breakpoint that stopped the story behind it", async () => {
    const source = story("#advance=auto", "One. >").replace(
      "  MIA: Three.\n",
      "  mode = \"click\"\n  mode = \"auto\"\n  MIA: Three.\n",
    );
    const line = source.split("\n").findIndex((text) => text === "  mode = \"auto\"");
    const h = await started(source);
    h.game.setBreakpoints([{ file: MAIN_URI, line }]);
    await finishThenPress(h);
    await settle(h);
    expect(read(h)).toEqual({ line: "Two.", thread: ["One.", "Two."], waiting: [] });
    const saved = h.game.saveHere()!.data;
    const next = await resumedFrom(source, saved);
    expect(read(next)).toEqual({ line: "Two.", thread: ["One.", "Two."], waiting: ["Three."] });
    await playTo(next, "Three.");
    expect(thread(next)).toEqual(["One.", "Two.", "Three."]);
  }, 60_000);
});
