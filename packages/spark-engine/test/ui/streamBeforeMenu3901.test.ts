import { describe, expect, test } from "vitest";
import type { StreamState } from "../../src/game/modules/ui/types/StreamState";
import { finishThenPress } from "./harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "./harness/storyWays";

const { everyWay, loaded, resumed, played, started, previewed } = storyWays();

const story = (props: string, first = "One.") => `store mode = "auto"

define character.MIA {
  name = "MIA"
}

layout phone {
  stream.thread ${props} {
    template.dialogue.bubble { text }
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
});
