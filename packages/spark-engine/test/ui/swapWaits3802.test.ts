import { describe, expect, test } from "vitest";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import {
  atRest,
  branchSource,
  castSource,
  click,
  destroyed,
  emptied,
  finish,
  ids,
  letters,
  lineBatches,
  looks,
  marked,
  moves,
  openStage,
  pairSource,
  play,
  settle,
  slotSource,
  written,
} from "./harness/swapStage";
import type { UIHarness } from "./harness/uiTestHarness";

const RESIZES = `
define style.main {
  transition = "layout 0.2s"
}
`;

const STILL = `
define style.main {
  (@hide) { opacity = 0 }
}
`;

const STYLES = /^define style\.\w+ \{\n(?: {2}.*\n)*\}\n/gm;

const speech = (character: string, picture: string, text: string) => ({
  speaker: { character },
  text: { said: letters(text), caption: letters("Out.") },
  image: { portrait: [{ control: "show", assets: [picture], startsWithLine: true }] },
});

const outside = {
  scenery: [{ control: "show", assets: ["tree"], startsWithLine: true }],
};

interface Place {
  name: string;
  removes: boolean;
  words: string;
  source: (swap?: string) => string;
  begin: (h: UIHarness) => Promise<string[]>;
  line: Record<string, any>;
  arriving: (h: UIHarness) => string[];
}

const PLACES: Place[] = [
  {
    name: "a `cast`",
    removes: true,
    words: "said",
    source: castSource,
    begin: async (h) => {
      await play(h, speech("mia", "mia@happy", "One."));
      await settle(h);
      return ids(h, "actor");
    },
    line: speech("sam", "sam@calm", "Two."),
    arriving: (h) => ids(h, "actor"),
  },
  {
    name: "an element around `#clear` elements",
    removes: false,
    words: "aside",
    source: pairSource,
    begin: async (h) => {
      await play(h, { text: { thought: letters("Hm."), caption: letters("One.") } });
      await settle(h);
      return ids(h, "thought");
    },
    line: { text: { aside: letters("Psst."), caption: letters("Out.") } },
    arriving: (h) => ids(h, "aside"),
  },
  {
    name: "an element around an `if`",
    removes: true,
    words: "said",
    source: branchSource,
    begin: async (h) => {
      await play(h, { text: { caption: letters("One.") } });
      await settle(h);
      const leaving = ids(h, "plate");
      setGlobal(h.game.vm, "shown", true);
      return leaving;
    },
    line: { text: { said: letters("In."), caption: letters("Out.") } },
    arriving: (h) => ids(h, "badge"),
  },
  {
    name: "an element around a `slot`",
    removes: true,
    words: "said",
    source: slotSource,
    begin: async (h) => {
      await play(h, { text: { caption: letters("One.") } });
      await settle(h);
      return ids(h, "home");
    },
    line: {
      layout: { menu: [{ control: "open", name: "menu", to: ["settings"] }] },
      text: { said: letters("In."), caption: letters("Out.") },
    },
    arriving: (h) => ids(h, "settings"),
  },
];

const start = async (place: Place, swap?: string, more = "", options: Parameters<typeof openStage>[1] = {}) => {
  const h = await openStage(place.source(swap) + more, options);
  const leaving = await place.begin(h);
  expect(leaving.length).toBeGreaterThan(0);
  h.reset();
  const line = { ...place.line, image: { ...place.line["image"], ...outside } };
  const coordinator = await play(h, line);
  const arriving = place.arriving(h).filter((id) => !leaving.includes(id));
  expect(arriving).toHaveLength(1);
  return { h, leaving: leaving[0]!, arriving: arriving[0]!, coordinator, line };
};

const gone = (place: Place, messages: any[], leaving: string) => [
  ...new Set((place.removes ? destroyed(messages) : emptied(messages)).filter((id) => id === leaving)),
];

describe("what arrives in an element with `#swap=wait` waits for what leaves it (#3802)", () => {
  for (const place of PLACES) {
    test(`${place.name}: the arrival starts once the departure has ended, with the move of what closes up, and the rest of the line starts at once`, async () => {
      const { h, leaving, arriving } = await start(place, undefined, RESIZES, { holdLayout: true });
      const [scenery] = ids(h, "scenery");
      const [first] = lineBatches(h);
      expect(looks([first])).toContainEqual([leaving, "hide"]);
      expect(looks(h.messages)).not.toContainEqual([arriving, "show"]);
      expect(first.params.messages).toContainEqual(
        expect.objectContaining({ method: "ui/write-image", params: expect.objectContaining({ elements: [scenery] }) }),
      );
      expect(written([first], "caption")).toHaveLength(1);
      expect(written(h.messages, place.words)).toEqual([]);
      expect(marked([first])).toEqual([[arriving, "waiting"]]);
      expect(gone(place, h.messages, leaving)).toEqual([]);
      h.reset();
      await finish(h, "hide");
      const second = lineBatches(h)[0];
      expect(gone(place, [second], leaving)).toEqual([leaving]);
      expect(looks([second])).toContainEqual([arriving, "show"]);
      expect(looks([second]).filter(([, look]) => look !== "show")).toEqual([]);
      expect(marked([second])).toEqual([[arriving, null]]);
      expect(moves([second])).toHaveLength(1);
      expect(written([second], place.words)).toHaveLength(1);
      expect(written(h.messages, "caption")).toEqual([]);
      await settle(h);
      expect(atRest(h)).toEqual([]);
    });

    test(`${place.name}: without the prop the two overlap`, async () => {
      const { h, leaving, arriving } = await start(place, "");
      expect(looks([lineBatches(h)[0]])).toEqual(expect.arrayContaining([[leaving, "hide"], [arriving, "show"]]));
      expect(marked(h.messages)).toEqual([]);
    });

    test(`${place.name}: a click while the old one leaves finishes both`, async () => {
      const { h, leaving, arriving, coordinator } = await start(place);
      h.reset();
      await click(coordinator);
      expect(gone(place, h.messages, leaving)).toEqual([leaving]);
      expect(marked(h.messages)).toContainEqual([arriving, null]);
      expect(written(h.messages, place.words).at(-1)?.params.instant).toBe(true);
      await settle(h);
      expect(atRest(h)).toEqual([]);
      expect(marked(h.messages).filter(([, state]) => state !== null)).toEqual([]);
    });

    test(`${place.name}: a click while the new one comes in finishes it`, async () => {
      const { h, leaving, arriving, coordinator } = await start(place);
      await finish(h, "hide");
      expect(looks(h.messages)).toContainEqual([arriving, "show"]);
      h.reset();
      await click(coordinator);
      expect(place.removes ? destroyed(h.messages) : []).toEqual([]);
      expect(written(h.messages, place.words).at(-1)?.params.instant).toBe(true);
      await settle(h);
      expect(atRest(h)).toEqual([]);
    });

    test(`${place.name}: what leaves without a motion makes nothing wait`, async () => {
      const h = await openStage(place.source().replaceAll(STYLES, "") + STILL);
      const leaving = await place.begin(h);
      h.reset();
      await play(h, place.line);
      expect(gone(place, h.messages, leaving[0]!)).toEqual(leaving);
      expect(marked(h.messages).filter(([, state]) => state === "waiting")).toEqual([]);
      expect(written([lineBatches(h)[0]], place.words)).toHaveLength(1);
      await settle(h);
      expect(atRest(h)).toEqual([]);
    });
  }
});
