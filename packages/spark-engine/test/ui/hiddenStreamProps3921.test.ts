import { describe, expect, test } from "vitest";
import { ErrorType } from "../../src/game/core/enums/ErrorType";
import type { StreamState } from "../../src/game/modules/ui/types/StreamState";
import { coordinator, tick } from "./harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "./harness/storyWays";

const { started, played, previewed, everyWay } = storyWays();

const HEAD = `store cfg = nil
store gap = "1s"
store none = {}

function set_up()
  cfg = { pause = "2s", stack = "bottom", advance = "auto", replace = "run", carry = 1, add = "after", from = "draft", kind = "x" }
end

function put_away()
  cfg = nil
end

define character.MIA {
  name = "MIA"
}
`;

const story = (layouts: string, lines: string) => `${HEAD}
${layouts}

scene start
${`[[open stage_ui]]\n${lines.trim()}`
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LINES = `MIA: one
MIA: two
MIA: three`;

const stage = (stream: string) => `layout stage_ui {
  ${stream}
  content.draft #kind=dialogue { text }
  content #kind=action #clear { text }
}`;

const guarded = (props: string, template = "") => `if cfg then
    stream ${props} { template #kind=dialogue ${template} { text } }
  end`;

const PLACES: Record<string, (props: string, template?: string) => string> = {
  "an `if`": (props, template) => stage(guarded(props, template)),
  "an empty `for`": (props, template = "") =>
    stage(`for item in none do
    stream ${props} { template #kind=dialogue ${template} { text } }
  end`),
  "a component": (props, template) => `component thread {
  ${guarded(props, template)}
}

${stage("thread")}`,
  "a component that is not drawn": (props, template = "") => `component thread {
  stream ${props} { template #kind=dialogue ${template} { text } }
}

${stage(`if cfg then
    thread
  end`)}`,
};

const STREAM_PROPS = ["advance", "pause", "replace", "carry", "stack"];
const TEMPLATE_PROPS = ["add", "from", "variant", "speaker"];

const errors = (h: Harness): string[] =>
  h.messages
    .filter((message) => message.method === "game/runtimeError")
    .map((message) => (message.params as { message: string }).message);

const held = (h: Harness) => {
  const stream = h.game.module.ui.state.streams?.["stage_ui/0"] as StreamState | undefined;
  return {
    entries: (stream?.entries ?? []).map((entry) => (entry.text?.["dialogue"] ?? []).map(({ text }) => text).join("")),
    stack: stream?.stack,
    errors: errors(h),
  };
};

const pacing = (h: Harness) => {
  const { auto, pause } = coordinator(h)._instructions;
  return { auto: Boolean(auto), pause };
};

async function followed(source: string, line: string) {
  const h = await started(source);
  for (let elapsed = 0; elapsed < 20000 && shownLine(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shownLine(h)).toBe(line);
  await settle(h);
  return h;
}

describe("a live prop of a stream that is hidden", () => {
  for (const [place, layouts] of Object.entries(PLACES)) {
    test.each(STREAM_PROPS)(`does not raise in ${place}: #%s`, async (prop) => {
      const h = await played(story(layouts(`#${prop}={cfg.${prop}}`), LINES), "three");
      expect(errors(h)).toEqual([]);
    });

    test.each(TEMPLATE_PROPS)(`does not raise on its template in ${place}: #%s`, async (prop) => {
      const h = await played(story(layouts("", `#${prop}={cfg.${prop === "variant" ? "kind" : prop}}`), LINES), "three");
      expect(errors(h)).toEqual([]);
    });
  }

  test("does not raise at `[[clear]]`", async () => {
    const lines = "MIA: one\n[[clear stage_ui]]\nMIA: two";
    const h = await played(story(stage(guarded("#carry={cfg.carry}")), lines), "two");
    expect(errors(h)).toEqual([]);
  });

  test("is read again once the stream shows", async () => {
    const lines = `MIA: one
& set_up()
MIA: two
MIA: three`;
    const source = story(stage(guarded("#stack={cfg.stack} #pause={cfg.pause} #advance={cfg.advance}")), lines);
    const { play, after } = await everyWay(source, "one", "two", held);
    expect(play).toMatchObject({ stack: "top", errors: [] });
    expect(after).toMatchObject({ stack: "bottom", errors: [] });
    expect(pacing(await played(source, "two"))).toEqual({ auto: true, pause: 2 });
  });

  test("is no longer read once the stream is hidden again", async () => {
    const lines = `& set_up()
MIA: one
& put_away()
MIA: two
MIA: three`;
    const source = story(stage(guarded("#stack={cfg.stack} #carry={cfg.carry}")), lines);
    const { play, after } = await everyWay(source, "one", "three", held);
    expect(play).toMatchObject({ stack: "bottom", errors: [] });
    expect(after.errors).toEqual([]);
  });

  test.each([
    ["is hidden", "& set_up()\nMIA: one\n& put_away()\nMIA: two\nMIA: three"],
    ["comes back", "MIA: one\n& set_up()\nMIA: two\n& put_away()\nMIA: three"],
  ])("does not raise in a run of lines during which the stream %s", async (_, lines) => {
    const props = "#advance=auto #pause={cfg.pause} #replace={cfg.replace} #carry={cfg.carry} #stack={cfg.stack}";
    const template = "#add={cfg.add} #from={cfg.from}";
    const source = story(stage(guarded(props, template)), lines);
    for (const line of ["one", "two", "three"]) {
      const play = held(await followed(source, line));
      expect(play.errors).toEqual([]);
      expect({ line, held: held(await previewed(source, line)) }).toEqual({ line, held: play });
    }
  });

  test("still sets a value that can be read", async () => {
    const h = await started(story(stage(guarded("#advance=auto #pause={gap}")), LINES));
    expect(pacing(h)).toEqual({ auto: true, pause: 1 });
    expect(errors(h)).toEqual([]);
  });
});

describe("a live prop of a stream that shows", () => {
  test.each([...STREAM_PROPS.map((prop) => [prop, "stream"]), ...TEMPLATE_PROPS.map((prop) => [prop, "template"])])(
    "reports a value that raises: #%s on the %s",
    async (prop, on) => {
      const live = `#${prop}={cfg.${prop}}`;
      const stream = `stream ${on === "stream" ? live : ""} { template #kind=dialogue ${on === "template" ? live : ""} { text } }`;
      const h = await started(story(stage(stream), LINES));
      await settle(h);
      expect(errors(h)[0]).toContain(`attempt to index nil with '${prop}'`);
      const sent = h.messages.find((message) => message.method === "game/runtimeError")!.params as { type: ErrorType };
      expect(sent.type).toBe(ErrorType.Error);
    },
  );

  test("reports it in the preview", async () => {
    const source = story(stage("stream #pause={cfg.pause} { template #kind=dialogue { text } }"), LINES);
    await expect(previewed(source, "two")).rejects.toThrow("to be 'success'");
  });
});
