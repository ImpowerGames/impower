import { describe, expect, test } from "vitest";
import { drawnElements } from "./harness/drawnElements";
import { finishThenPress } from "./harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "./harness/storyWays";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const ASSETS = {
  assets: ["DAY", "NIGHT"].map((name) => ({
    uri: `file:///${name}.png`,
    type: "image",
    name,
    ext: "png",
    src: `https://example.com/${name}.png`,
  })) as never,
};

const { played, previewed } = storyWays(ASSETS);

const WATCHED = ["emblem", "seal", "crest", "tag", "memo"];

const LAYOUTS = `layout banner {
  emblem #clear { text "DAY" }
  seal #clear { image "DAY" }
  crest #clear { image #image=DAY }
}
layout ribbon {
  tag #clear { text "TAG" }
}
layout note {
  memo { text "STAYS" }
}
layout page {
  content.own #kind=action #clear { text }
  emblem #clear { text "PAGE" }
}
layout sign {
  emblem #clear { text "SIGN" }
}
layout flag {
  tag #clear { text "FLAG" }
}
layout frame {
  slot { sign | flag }
}
component medal() {
  emblem #clear { text "MEDAL" }
}
layout medals {
  medal
}
override style.stage {
${WATCHED.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
`;

const story = (...lines: string[]) => `${LAYOUTS}
scene start
  First.
${lines.map((line) => `  ${line}`).join("\n")}
  Target.
  Last.
end
`;

const TARGETS = ["emblem", "seal", "crest", "tag", "action", "own"];

const held = (h: Harness) => {
  const ui = h.game.module.ui as any;
  return {
    holds: Object.fromEntries(
      TARGETS.map((target) => [target, ui.textElements(target).map((el: any) => [...ui.timeline.contentsOf(el)].sort())]),
    ),
    showing: WATCHED.filter((name) => ui.styleImages.styleConditionTruth()[`showing:${name}`]),
  };
};

const screen = (h: Harness) => {
  const drawn = drawnElements(h);
  const { text, textWritten, textCleared, image, pictureCleared } = h.game.module.ui.state;
  return {
    ...held(h),
    written: Object.fromEntries(TARGETS.map((target) => [target, drawn(target)])),
    records: { text, textWritten, textCleared, image, pictureCleared },
  };
};

async function sameInPreview(source: string, line: string) {
  expect(screen(await previewed(source, line))).toEqual(screen(await played(source, line)));
}

async function routed(source: string) {
  const row = source.split("\n").findIndex((text) => text.trim().startsWith("Target."));
  const h = createHarness(source, row, { autoOpenAll: false, reactive: true, connect: false, ...ASSETS });
  h.game.setStartFrom({ file: MAIN_URI, line: row });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(10);
  return { h, row };
}

const CASES: [string, string[]][] = [
  ["a layout opened on the line before", ["[[open banner]]"]],
  ["with a using clause", ["[[open banner using fade over 1s]]"]],
  ["two layouts on two lines", ["[[open banner]]", "[[open ribbon]]"]],
  ["two layouts on one line", ["[[open banner]] [[open ribbon]]"]],
  ["a layout that takes the line", ["[[open page]]"]],
  ["beside one that takes the line", ["[[open banner]] [[open page]]"]],
  ["in a slot", ["[[open frame to flag]]"]],
  ["swapped in a slot", ["[[open frame to flag]]", "Mid.", "[[open frame to sign]]"]],
  ["a component", ["[[open medals]]"]],
  ["closed and opened again", ["[[open banner]]", "Mid.", "[[close banner]]", "[[open banner]]"]],
  ["opened while open", ["[[open banner]]", "Mid.", "[[open banner]]"]],
  ["closed", ["[[open banner]]", "Mid.", "[[close banner]]"]],
  ["after a written element", ["[[open banner]]", "@emblem: Hi.", "[[open ribbon]]"]],
];

const SOME = CASES.filter(([name]) =>
  ["with a using clause", "two layouts on two lines", "beside one that takes the line", "swapped in a slot"].includes(name),
);

describe("a layout opened on the line above keeps nothing that the line clears (I-5072)", () => {
  test("the words and the pictures that the layout writes are gone, and what has no `#clear` stays", async () => {
    const open = ["[[open banner]] [[open ribbon]] [[open note]]"];
    expect(held(await played(story(...open), "Target.")).showing).toEqual(["memo"]);
    for (const lines of [open, ["[[open banner]]", "[[open ribbon]]", "[[open note]]"], ["[[open note]]", "[[open banner]]"]]) {
      const { holds, showing } = held(await previewed(story(...lines), "Target."));
      expect(showing).toEqual(["memo"]);
      expect(holds).toMatchObject({ emblem: [[]], seal: [[]], crest: [[]] });
    }
  }, 60_000);

  test.each(CASES)("%s", async (_, lines) => {
    await sameInPreview(story(...lines), "Target.");
  }, 60_000);

  test.each(SOME)("%s, with a layout opened on the line itself", async (_, lines) => {
    const source = story(...lines).replace("  Target.", "  Target. [[open medals]]");
    await sameInPreview(source, "Target. ");
  }, 60_000);

  test.each(SOME)("%s, in Replay beat and Play From Here", async (_, lines) => {
    const source = story(...lines);
    const play = await played(source, "Target.");
    const replay = await routed(source);
    await replay.h.game.preview(MAIN_URI, replay.row, undefined, undefined, { playId: 1 });
    await flushMicrotasks(30);
    expect(replay.h.game.playingBeat).toBe(true);
    expect({ way: "replayed", drawn: held(replay.h) }).toEqual({ way: "replayed", drawn: held(play) });
    const { h } = await routed(source);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    expect(shownLine(h)).toBe("Target.");
    expect({ way: "played from here", drawn: held(h) }).toEqual({ way: "played from here", drawn: held(play) });
    await finishThenPress(h);
    await settle(h);
    expect({ way: "played on from here", drawn: screen(h) }).toEqual({
      way: "played on from here",
      drawn: screen(await played(source, "Last.")),
    });
  }, 60_000);
});
