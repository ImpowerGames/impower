import { describe, expect, test } from "vitest";
import type { StreamState } from "../../src/game/modules/ui/types/StreamState";
import { coordinator, tick } from "./harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "./harness/storyWays";

const { started, playTo, previewed, steppedBack, loaded, resumed } = storyWays();

const TEMPLATE = "{ template #kind=dialogue { text } }";

const either = (whenTrue: string, whenFalse: string) => `layout stage_ui {
  if cfg then
    stream ${whenTrue} ${TEMPLATE}
  else
    stream ${whenFalse} ${TEMPLATE}
  end
}`;

const story = (layouts: string, lines: string, open = "[[open stage_ui]]") => `store cfg = nil
store rows = {}

function set_up()
  cfg = true
  rows = { 1 }
end

function put_away()
  cfg = nil
  rows = {}
end

define character.MIA {
  name = "MIA"
}

${layouts}

scene start
${`${open}\n${lines.trim()}`
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LINES = `MIA: one
MIA: two
MIA: three`;

const WAITS = { auto: false, pause: undefined };

const pacing = (h: Harness) => {
  const { auto, pause } = coordinator(h)._instructions;
  return { auto: Boolean(auto), pause };
};

const entries = (h: Harness, key: string): string[] =>
  ((h.game.module.ui.state.streams?.[key] as StreamState | undefined)?.entries ?? []).map((entry) =>
    (entry.text?.["dialogue"] ?? []).map(({ text }) => text).join(""),
  );

async function followedTo(h: Harness, line: string, limit = 20000) {
  for (let elapsed = 0; elapsed < limit && shownLine(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shownLine(h)).toBe(line);
  await settle(h);
  return h;
}

describe("a hidden stream beside a stream that shows", () => {
  test("a hidden stream that waits for a click does not hold a line the shown stream follows", async () => {
    const h = await started(story(either("", "#advance=auto"), LINES));
    expect(pacing(h)).toEqual({ auto: true, pause: 0.4 });
    await followedTo(h, "three");
    expect(entries(h, "stage_ui/0")).toEqual(["one", "two", "three"]);
    expect(entries(h, "stage_ui/1")).toEqual(["one", "two", "three"]);
  });

  test("a hidden stream's pause does not lengthen the wait", async () => {
    const h = await started(story(either("#advance=auto #pause=3s", "#advance=auto #pause=1s"), LINES));
    expect(pacing(h)).toEqual({ auto: true, pause: 1 });
  });

  test("a shown stream that waits for a click holds the line beside a hidden one that advances", async () => {
    const h = await started(story(either("#advance=auto", ""), LINES));
    expect(pacing(h)).toEqual(WAITS);
  });

  test("a hidden stream in another open layout does not hold the line", async () => {
    const layouts = `layout log_ui {
  if cfg then
    stream ${TEMPLATE}
  end
}

layout stage_ui {
  stream #advance=auto ${TEMPLATE}
}`;
    const h = await started(story(layouts, LINES, "[[open log_ui]]\n[[open stage_ui]]"));
    expect(pacing(h)).toEqual({ auto: true, pause: 0.4 });
    await followedTo(h, "three");
    expect(entries(h, "log_ui/0")).toEqual(["one", "two", "three"]);
  });

  test("a stream inside a component that is not drawn does not hold the line", async () => {
    const layouts = `component thread {
  stream ${TEMPLATE}
}

layout stage_ui {
  if cfg then
    thread
  end
  stream #advance=auto ${TEMPLATE}
}`;
    const h = await started(story(layouts, LINES));
    expect(pacing(h)).toEqual({ auto: true, pause: 0.4 });
  });
});

describe("a hidden stream at the limit of the lines a run gathers", () => {
  const lines = Array.from({ length: 102 }, (_, index) => `MIA: line ${index + 1} >>`).join("\n");

  test("a hidden stream that waits for a click does not wait at its hundredth line", async () => {
    const h = await followedTo(await started(story(either("", "#advance=auto"), lines)), "line 100", 200000);
    expect(pacing(h)).toEqual({ auto: true, pause: 0 });
    await followedTo(h, "line 101");
  });

  test("a hidden stream with an earlier hundredth line than a shown one does not wait at it", async () => {
    const layouts = `layout log_ui {
  if cfg then
    stream ${TEMPLATE}
  end
}

layout stage_ui {
  stream ${TEMPLATE}
}`;
    const opensLater = lines.replace("MIA: line 50 ", "[[open stage_ui]]\nMIA: line 50 ");
    const h = await started(story(layouts, opensLater, "[[open log_ui]]"));
    await followedTo(h, "line 100", 200000);
    expect(pacing(h)).toEqual({ auto: true, pause: 0 });
    expect(entries(h, "log_ui/0")[0]).toBe("line 1");
    expect(entries(h, "stage_ui/0")[0]).toBe("line 50");
  });

  test("a shown stream that waits for a click waits there", async () => {
    const h = await followedTo(await started(story(either("#advance=auto", ""), lines)), "line 100", 200000);
    expect(pacing(h)).toEqual(WAITS);
  });
});

describe("streams that take a line and are all hidden", () => {
  const hidden = (first: string, second: string) => `layout stage_ui {
  if cfg then
    stream ${first} ${TEMPLATE}
    stream ${second} ${TEMPLATE}
  end
}`;

  test.each([
    ["one waits for a click", "", "#advance=auto", WAITS],
    ["both advance", "#advance=auto #pause=3s", "#advance=auto #pause=1s", { auto: true, pause: 3 }],
  ])("pace it together: %s", async (_, first, second, paced) => {
    expect(pacing(await started(story(hidden(first, second), LINES)))).toEqual(paced);
  });
});

describe("a value that changes between lines", () => {
  const source = story(
    either("", "#advance=auto"),
    `MIA: one >
& set_up()
MIA: two
MIA: three
& put_away()
MIA: four
MIA: five
MIA: six`,
  );
  const PACED = { one: WAITS, two: WAITS, three: WAITS, four: { auto: true, pause: 0.4 } };

  test("sets the pace from the line after it", async () => {
    const h = await started(source);
    for (const [line, paced] of Object.entries(PACED)) {
      await playTo(h, line);
      expect({ line, ...pacing(h) }).toEqual({ line, ...paced });
    }
    await followedTo(h, "six");
    expect(entries(h, "stage_ui/0")).toEqual(["one", "two", "three", "four", "five", "six"]);
  });

  test.each(["one", "two", "three"])("paces `%s` the same after a step back and in a loaded save", async (line) => {
    const ways = {
      "stepped back": await steppedBack(source, line, "six"),
      loaded: await loaded(source, line, "six"),
      resumed: await resumed(source, line),
    };
    for (const [way, h] of Object.entries(ways)) {
      expect({ way, ...pacing(h) }).toEqual({ way, ...PACED[line as keyof typeof PACED] });
    }
  });

  test("follows on from a line reached in a loaded save", async () => {
    for (const h of [await loaded(source, "three", "six"), await resumed(source, "three")]) {
      await playTo(h, "four");
      expect(pacing(h)).toEqual(PACED.four);
    }
  });

  test.each(["one", "two", "three", "four", "five", "six"])("the preview on `%s` holds the run play holds", async (line) => {
    const h = await started(source);
    for (const stop of ["one", "two", "three", "four"]) {
      if (shownLine(h) !== line) {
        await playTo(h, stop);
      }
    }
    await followedTo(h, line);
    const runs = h.game.module.ui.state.streamRuns;
    expect(runs).toBeDefined();
    expect((await previewed(source, line)).game.module.ui.state.streamRuns).toEqual(runs);
  });

  test("sets the pace of the whole run it is made in", async () => {
    const lines = "MIA: one\n& set_up()\nMIA: two\nMIA: three";
    const h = await started(story(either("", "#advance=auto"), lines));
    for (const line of ["one", "two", "three"]) {
      await playTo(h, line);
      expect({ line, ...pacing(h) }).toEqual({ line, ...WAITS });
    }
  });

  const looped = `layout stage_ui {
  for row in rows do
    stream ${TEMPLATE}
  end
  stream #advance=auto ${TEMPLATE}
}`;

  describe.each([
    ["an `if`", either("", "#advance=auto")],
    ["a `for`", looped],
  ])("in a layout that opened by itself, which is read past its waits, with %s", (_, layout) => {
    const LINES_READ_AHEAD = `MIA: one
MIA: two >
& set_up()
MIA: three
MIA: four >
& put_away()
MIA: five
MIA: six
[[clear dialogue]]
MIA: seven`;
    const byItself = story(layout.replace("layout stage_ui", "replace layout dialogue"), LINES_READ_AHEAD).replace(
      "  [[open stage_ui]]\n",
      "",
    );
    const AUTO = { auto: true, pause: 0.4 };
    const READ_AHEAD = { one: AUTO, two: WAITS, three: WAITS, four: WAITS, five: AUTO, six: WAITS };

    test("each line keeps the pace of the streams that show when it is read", async () => {
      const h = await started(byItself);
      for (const [line, paced] of Object.entries(READ_AHEAD)) {
        if (line === "two" || line === "six") {
          await followedTo(h, line);
        } else {
          await playTo(h, line);
        }
        expect({ line, ...pacing(h) }).toEqual({ line, ...paced });
      }
    });

    test.each(["two", "three", "four"])("a loaded save on `%s` keeps it", async (line) => {
      for (const h of [await loaded(byItself, line, "six"), await resumed(byItself, line)]) {
        expect(pacing(h)).toEqual(READ_AHEAD[line as keyof typeof READ_AHEAD]);
        await playTo(h, "five");
        expect(pacing(h)).toEqual(AUTO);
      }
    });
  });

  test("a button that shows a stream reaches the lines that have not started", async () => {
    const layout = either("", "#advance=auto").replace(/\}$/, '  button "Show" @click=set_up\n}');
    const h = await started(story(layout, LINES));
    expect(pacing(h)).toEqual({ auto: true, pause: 0.4 });
    h.emitEvent("click", h.observedElementIds()[0]!);
    await followedTo(h, "two");
    expect(pacing(h)).toEqual(WAITS);
  });
});
