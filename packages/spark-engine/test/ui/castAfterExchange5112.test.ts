import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { collectNodes, type MountedCast } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { storyWays, type Harness } from "./harness/storyWays";
import { flattenMessages } from "./harness/uiTestHarness";

const PICTURES = ["mia@happy", "mia@sad", "sam@calm", "sam@cross"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const { played, playTo, everyWay } = storyWays({ assets: PICTURES as never });

const DEFINES = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

layout talk {
  stream {
    template.line #kind=dialogue { text }
  }
}
`;

const story = (after: string) => `${DEFINES}
replace layout stage {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
}

override style.stage {
  (>> actor) {
    transition = "translate 0.18s"
    (@initial) { translate = "64px 0" }
  }
}

scene start
  [[open talk]]
  [[mia@happy]]
  MIA: One.
  [[sam@calm]]
  SAM: Two.
  [[close talk]]
${after}
end
`;

const entries = (h: Harness) => h.game.module.ui.casts.entries("stage");

const speakers = (h: Harness) => entries(h).map(({ speaker }) => speaker);

const idOf = (h: Harness, speaker: string) => entries(h).find((entry) => entry.speaker === speaker)?.id;

const arrivals = (h: Harness): string[] => {
  const actors = ((h.game.module.ui as any).findElements("actor") as { id: string }[]).map(({ id }) => id);
  return (flattenMessages(h.messages) as any[])
    .filter((message) => message?.method === "ui/presence")
    .flatMap((message) => message.params.effects)
    .filter((effect) => effect.presence === "show" && actors.includes(effect.element))
    .map((effect) => effect.element);
};

describe("a cast after an exchange in a stream (I-5112)", () => {
  const NARRATED = story(`  Narration.
  [[mia@happy]]
  MIA: Three.
  [[sam@calm]]
  SAM: Four.`);

  test("the other speaker's emptied entry gives way to the first one shown, in every way to reach the line", async () => {
    const { play, after } = await everyWay(NARRATED, "Three.", "Four.", speakers);
    expect({ play, after }).toEqual({ play: ["mia"], after: ["sam"] });
  });

  test("the speaker who returns keeps their entry, and the different speaker's new entry plays its @initial", async () => {
    const h = await played(NARRATED, "Two.");
    const mia = idOf(h, "mia");
    const sam = idOf(h, "sam");
    await playTo(h, "Narration.");
    expect(speakers(h)).toEqual(["mia", "sam"]);
    h.reset();
    await playTo(h, "Three.");
    expect(idOf(h, "mia")).toBe(mia);
    expect(arrivals(h)).toEqual([]);
    h.reset();
    await playTo(h, "Four.");
    expect(idOf(h, "sam")).not.toBe(sam);
    expect(arrivals(h)).toHaveLength(1);
  });

  test("a speaker who goes straight on after the exchange leaves no emptied entry of the other one", async () => {
    const source = story(`  [[mia@sad]]
  MIA: Three.
  [[sam@calm]]
  SAM: Four.`);
    const { play, after } = await everyWay(source, "Three.", "Four.", speakers);
    expect({ play, after }).toEqual({ play: ["mia"], after: ["sam"] });
  });

  test("a line that shows both characters again keeps both entries", async () => {
    const h = await played(
      story(`  Narration.
  [[mia@happy]]
  [[sam@cross]]
  They turn.`),
      "Two.",
    );
    const ids = entries(h).map(({ id }) => id);
    await playTo(h, "They turn.");
    expect(entries(h).map(({ id }) => id)).toEqual(ids);
  });

  test("a line that only moves or animates the emptied portraits drops neither entry", async () => {
    const h = await played(
      story(`  Narration.
  [[animate portrait with shake]]
  Still quiet.`),
      "Still quiet.",
    );
    expect(speakers(h)).toEqual(["mia", "sam"]);
  });
});

describe("a cast drawn twice after an exchange in a stream (I-5112)", () => {
  const cards = (h: Harness): string[][] => {
    const mounts: MountedCast[] = (h.game.module.ui.casts as any).live();
    const inPageOrder = (element: Element): string[][] => {
      const mount = mounts.find((cast) => cast.element === element);
      if (!mount) {
        return element.children.flatMap(inPageOrder);
      }
      const shown = new Map([...mount.views.values()].map(({ entry, group }) => [collectNodes(group)[0], entry!.speaker]));
      return [element.children.flatMap((child) => shown.get(child) ?? [])];
    };
    return inPageOrder((h.game.module.ui as any).elementTree.root);
  };

  test("the other speaker leaves only the drawing that emptied them", async () => {
    const source = `${DEFINES}
store yes = true
store no = false

component troupe(wipe) {
  cast {
    template {
      content #kind=dialogue #clear={wipe} { text }
    }
  }
}

layout phone {
  troupe(yes)
  troupe(no)
}

scene start
  [[open phone]]
  [[open talk]]
  MIA: One.
  SAM: Two.
  [[close talk]]
  Narration.
  MIA: Three.
  SAM: Four.
end
`;
    const { play, after } = await everyWay(source, "Three.", "Four.", cards);
    expect(play).toEqual([["mia"], ["mia", "sam"]]);
    expect(after).toEqual([["sam"], ["mia", "sam"]]);
  });
});
