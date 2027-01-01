import { describe, expect, test } from "vitest";
import type { File } from "@impower/sparkdown/src/compiler/types";
import { drawnInLayouts } from "./harness/drawnElements";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const NAMES = ["MARA", "TOM"];

const HAPPY = NAMES.map(
  (name): File => ({
    uri: `file:///${name}@happy.png`,
    type: "image",
    name: `${name}@happy`,
    ext: "png",
    src: `https://example.com/${name}@happy.png`,
    text: "",
    version: 1,
    languageId: "image",
  }),
);

const LINES = ["MARA: One.", "TOM: Two."];

const story = (layout: string, lines: readonly string[] = LINES, components = "") => `define character.MARA {
  name = "MARA"
}

define character.TOM {
  name = "TOM"
}

store fancy = false
store keeps = false
store items = {}

function turn()
  fancy = true
end

${components}layout phone {
  ${layout}
}

scene start
  [[open phone]]
${lines.map((line) => `  ${line}\n`).join("")}end
`;

const cast = (template: string) => `cast {\n    template {\n      ${template}\n    }\n  }`;

const beatWords = (h: Harness): string =>
  Object.entries(((h.game as any)._shownBeatOnScreen?.text ?? {}) as Record<string, { text: string }[]>)
    .filter(([target]) => !target.startsWith("speaker"))
    .flatMap(([, events]) => events.map((event) => event.text))
    .join("");

const started = async (source: string, save?: string) => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, assets: HAPPY });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  if (save !== undefined) {
    expect(h.game.loadToResume(save)).toBe(true);
    await h.reconnect();
  }
  h.game.start();
  await flushMicrotasks(40);
  await typed(h);
  return h;
};

const playTo = async (h: Harness, line: string) => {
  for (let i = 0; i < 12 && beatWords(h) !== line; i += 1) {
    await clickToContinue(h);
    await flushMicrotasks(40);
    await typed(h);
  }
  expect(beatWords(h)).toBe(line);
  return h;
};

const previewed = async (source: string, line: string): Promise<Harness> => {
  const at = source.split("\n").findIndex((text) => text.endsWith(line));
  const h = createHarness(source, at, { reactive: true, autoOpenAll: false, connect: false, assets: HAPPY });
  h.game.setStartFrom({ file: MAIN_URI, line: at });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await h.game.preview(MAIN_URI, at);
  await flushMicrotasks(40);
  return h;
};

const shown = (h: Harness) => ({
  speakers: h.game.module.ui.casts.entries("phone").map(({ speaker }) => speaker),
  words: (drawnInLayouts(h)["phone"] ?? []).filter((text) => !NAMES.includes(text)),
});

const everyWay = async (source: string, line = "Two.") => {
  const played = await playTo(await started(source), line);
  const loaded = await started(source, played.game.saveHere()!.data);
  return { played: shown(played), loaded: shown(loaded), preview: shown(await previewed(source, line)) };
};

const inEveryWay = <T>(state: T) => ({ played: state, loaded: state, preview: state });

const last = { speakers: ["TOM"], words: ["Two."] };

const either = (fancy: string, plain: string) => `if fancy then\n ${fancy}\n else\n ${plain}\n end`;

const MARKED = "content.plain #kind=dialogue #clear { text }";

const UNMARKED = "content #kind=dialogue { text }";

describe("a cast whose template holds #clear in every element that is drawn drops the last speaker's entry (I-4747)", () => {
  test.each([
    ["an if's other branch holds an element without #clear", cast(either(UNMARKED, MARKED)), ""],
    ["an if's other branch holds an element whose computed #clear is false", cast(either("content #kind=dialogue #clear={keeps} { text }", MARKED)), ""],
    ["the drawn element's own #clear is computed", cast(either(UNMARKED, "content.plain #kind=dialogue #clear={not keeps} { text }")), ""],
    ["a match's other case holds an element without #clear", cast(`match fancy do\n case true then\n ${UNMARKED}\n else\n ${MARKED}\n end`), ""],
    ["a loop over nothing holds an element without #clear", cast(`for item in items do\n ${UNMARKED}\n else\n ${MARKED}\n end`), ""],
    ["the if reads a parameter of the component around the cast", "troupe(fancy)", `component troupe(framed) {\n  ${cast(either(UNMARKED, MARKED).replace("fancy", "framed"))}\n}\n\n`],
  ])("where %s", async (_name, layout, components) => {
    expect(await everyWay(story(layout, LINES, components))).toEqual(inEveryWay(last));
  });

  test("also while the cast itself is hidden", async () => {
    const hidden = `if keeps then\n ${cast(either(UNMARKED, MARKED))}\n end`;
    expect(await everyWay(story(hidden))).toEqual(inEveryWay({ speakers: ["TOM"], words: [] }));
  });

  test("a picture leaves with its entry where the unmarked element beside it holds none", async () => {
    const pictures = cast("if not fancy then\n portrait #clear { image }\n end\n portrait.big { image }");
    const lines = ["[[MARA@happy]]", "MARA: One.", "[[TOM@happy]]", "TOM: Two."];
    const speakers = async (source: string) => {
      const ways = await everyWay(source);
      return Object.fromEntries(Object.entries(ways).map(([way, state]) => [way, state.speakers]));
    };
    expect(await speakers(story(pictures, lines))).toEqual(inEveryWay(["TOM"]));
    expect(await speakers(story(pictures, ["& fancy = true", ...lines]))).toEqual(inEveryWay(NAMES));
  });
});

describe("a cast keeps the last speaker's entry while an element without #clear is drawn (I-4747)", () => {
  test("in place of a marked one", async () => {
    expect(await everyWay(story(cast(either(MARKED, UNMARKED))))).toEqual(inEveryWay({ speakers: NAMES, words: ["One.", "Two."] }));
  });

  test("beside a marked one", async () => {
    expect(await everyWay(story(cast(`${UNMARKED}\n ${either("box { }", MARKED)}`)))).toEqual(
      inEveryWay({ speakers: NAMES, words: ["One.", "Two.", "Two."] }),
    );
  });

  test("by the branch drawn when the next line shows", async () => {
    const template = cast(either(UNMARKED, MARKED));
    const turning = (value: boolean) => [LINES[0]!, `& fancy = ${value}`, LINES[1]!, "MARA: Three."];
    expect(await everyWay(story(template, turning(true)))).toEqual(inEveryWay({ speakers: NAMES, words: ["One.", "Two."] }));
    expect(await everyWay(story(template, ["& fancy = true", ...turning(false)]))).toEqual(inEveryWay(last));
  });

  test.each([
    ["marked", MARKED],
    ["whose computed #clear is true", "content.plain #kind=dialogue #clear={not keeps} { text }"],
  ])("and an element %s that takes its place later does not show the words that were cleared", async (_name, marked) => {
    const layout = [cast(either(marked, UNMARKED)), 'button "Turn" @click=turn'].join("\n  ");
    const h = await playTo(await started(story(layout)), "Two.");
    const words = () => shown(h).words.filter((text) => text !== "Turn");
    expect(words()).toEqual(["One.", "Two."]);
    h.emitEvent("click", h.observedElementIds()[0]!);
    await flushMicrotasks(40);
    expect(words()).toEqual(["Two."]);
  });
});
