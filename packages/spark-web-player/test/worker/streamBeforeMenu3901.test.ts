import { afterEach, describe, expect, it } from "vitest";
import { createPlayerHarness, lettersIn, MAIN_URI, settle } from "./playerHarness";

const story = (props: string, menu: string) => `store mode = "auto"
store pause = 0.3
store unset = nil
store run = "run"
store kept = 1
store top = "top"
store seen = 0

function slower()
  mode = "click"
  seen = seen + 1
  return seen
end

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
  MIA: One.
  MIA: Two.
  MIA: Three {slower()}.
  MIA: Four.
  & mode = "auto"
  MIA: Five.
  MIA: Six.
${menu}
end
`;

const CHOOSE = `  choose
    * [Go on]
      MIA: Seven.
  end`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

const harnesses: Harness[] = [];

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

const lineOf = (text: string, words: string) => text.split("\n").findIndex((line) => line.includes(`MIA: ${words}`));

function bubbles(h: Harness): string[] {
  const shown: string[] = [];
  const walk = (node: any) => {
    if (node?.class?.split(" ").includes("bubble")) {
      if (!node.style?.includes("visibility: hidden")) {
        shown.push(lettersIn(node, "bubble"));
      }
      return;
    }
    node?.children?.forEach(walk);
  };
  walk(h.snapshotDOM());
  return shown;
}

async function openedAt(text: string, words: string) {
  const line = lineOf(text, words);
  const h = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }], startFrom: { file: MAIN_URI, line } });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(40);
  return h;
}

async function freshAt(text: string, words: string) {
  const h = await openedAt(text, words);
  const shown = bubbles(h);
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
  return shown;
}

const SHOWN: [clicked: string, thread: string[]][] = [
  ["Two.", ["One.", "Two."]],
  ["Four.", ["One.", "Two.", "Three 1.", "Four."]],
  ["Five.", ["One.", "Two.", "Three 1.", "Four.", "Five."]],
  ["Six.", ["One.", "Two.", "Three 1.", "Four.", "Five.", "Six."]],
];

describe("the preview of the lines a stream gathers up to a menu (I-3901)", () => {
  it.each([
    ["a live #advance and a `*` choice", "#advance={mode} #pause=0.3s", CHOOSE],
    ["a live #advance and a `+` choice", "#advance={mode}", CHOOSE.replace("*", "+")],
    ["a live #pause", "#advance=auto #pause={pause}", CHOOSE],
    ["a live #replace that is not set", "#advance=auto #replace={unset}", CHOOSE],
    ["a live #carry", "#advance=auto #carry={kept}", CHOOSE],
    ["a live #stack", "#advance=auto #stack={top}", CHOOSE],
  ])("shows each line once with %s", async (_, props, menu) => {
    const text = story(props, menu);
    for (const [words, thread] of SHOWN.slice(-2)) {
      expect(await freshAt(text, words), `opened at ${words}`).toEqual(thread);
    }
  }, 240_000);

  it("shows each line once as the lines are clicked in turn", async () => {
    const text = story("#advance={mode} #pause=0.3s", CHOOSE);
    const h = await openedAt(text, "Six.");
    for (const [words, thread] of [...SHOWN, ...[...SHOWN].reverse()]) {
      await h.select(lineOf(text, words));
      await settle(40);
      expect(bubbles(h), `clicked ${words}`).toEqual(thread);
    }
  }, 240_000);

  it("shows only the run's lines with a live #replace", async () => {
    const text = story("#advance={mode} #replace={run}", CHOOSE);
    expect(await freshAt(text, "Five.")).toEqual(["Five."]);
    expect(await freshAt(text, "Six.")).toEqual(["Five.", "Six."]);
  }, 240_000);
});
