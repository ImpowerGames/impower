import { describe, expect, test } from "vitest";
import { drawnInLayouts } from "./harness/drawnElements";
import { settle, storyWays, type Harness } from "./harness/storyWays";
import { wire } from "./harness/wireMessages";

const { everyWay, playTo, steppedBack } = storyWays();

const STREAM = "stream { template #kind=dialogue { text } }";

const story = (layout: string, extra = "") => `define character.MARA {
  name = "MARA"
}

store open = true
store gold = 1
store bag = { "rope" }
${extra}
layout phone {
  ${layout}
}

scene start
  [[open phone]]
  MARA: One.
  & open = false
  & gold = 2
  & table.insert(bag, "lamp")
  The room is quiet.
  & open = true
  & gold = 3
  & table.insert(bag, "coin")
  MARA: Two.
  The rain stops.
end
`;

const QUIET = "The room is quiet.";

interface Painted {
  text: string;
  attributes: Record<string, unknown>;
  style: Record<string, unknown>;
}

function painted(h: Harness): string[] {
  const elements = new Map<string, Painted>();
  for (const { method, params } of wire(h.messages) as any[]) {
    if (method !== "ui/create" && method !== "ui/update") {
      continue;
    }
    const known =
      (method === "ui/update" && elements.get(params.element)) || { text: "", attributes: {}, style: {} };
    elements.set(params.element, {
      text: params.content?.text ?? known.text,
      attributes: { ...known.attributes, ...params.attributes },
      style: { ...known.style, ...params.style },
    });
  }
  const { elementTree } = h.game.module.ui as any;
  const phone = elementTree.findElements("phone")[0];
  const read = (el: any): string[] => {
    const { text, attributes, style } = elements.get(el.id)!;
    const props = [attributes["title"], style["width"]].filter(Boolean);
    return [[el.name, text, ...props].filter(Boolean).join(" "), ...el.children.flatMap(read)];
  };
  return phone.children.flatMap(read);
}

const words = (h: Harness): string[] => drawnInLayouts(h)["phone"] ?? [];

describe("a layout after a step back shows what it showed when the line was first played", () => {
  test.each([
    ["a stream alone in an `if`", `if open then\n    ${STREAM}\n  end`, [], ["One.", "Two."]],
    ["a stream beside one outside the `if`", `${STREAM}\n  if open then\n    ${STREAM}\n  end`, ["One."], ["One.", "Two.", "One.", "Two."]],
    ["a stream that clears", `if open then\n    stream #clear { template #kind=dialogue { text } }\n  end`, [], ["Two."]],
    ["a cast", `if open then\n    cast { template { content #kind=dialogue { text } } }\n  end`, [], ["Two."]],
  ])("%s", async (_name, layout, quiet, after) => {
    expect(await everyWay(story(layout), QUIET, "Two.", words)).toEqual({ play: quiet, after });
  }, 60_000);

  test("a stream in one branch of an `if` and a component in the other", async () => {
    const source = story(
      `if open then\n    thread { ${STREAM} }\n  else\n    notice\n  end`,
      `\ncomponent notice {\n  text "Nobody is here."\n}\n`,
    );
    expect(await everyWay(source, QUIET, "Two.", words)).toEqual({ play: [], after: ["One.", "Two."] });
    const { play, after } = await everyWay(source, QUIET, "Two.", painted);
    expect(play.join()).toContain("Nobody is here.");
    expect(after.join()).not.toContain("Nobody is here.");
  }, 60_000);

  test.each([
    ["fixed words in an `if`", `if open then\n    text "here"\n  end`, "here", false, true],
    ["words that read a value", `text "{gold} gold"`, "2 gold", true, false],
    ["a style that reads a value", `box #width="{gold}px"`, "2px", true, false],
    ["the rows of a `for`", `for item in bag do\n    text "{item}"\n  end`, "coin", false, true],
  ])("%s", async (_name, layout, mark, atLine, atLast) => {
    const { play, after } = await everyWay(story(layout), QUIET, "Two.", painted);
    expect([play.join().includes(mark), after.join().includes(mark)]).toEqual([atLine, atLast]);
  }, 60_000);

  test("a layout in a slot moves to the branch that holds its slot", async () => {
    const source = story(
      `if open then\n    hand { slot { inbox } }\n  else\n    pocket { slot { inbox } }\n  end`,
      `\nlayout inbox {\n  text "chat words"\n}\n`,
    );
    const places = (h: Harness) => painted(h).filter((name) => /^(hand|pocket|inbox)/.test(name));
    expect(await everyWay(source, QUIET, "Two.", places)).toEqual({ play: ["pocket", "inbox"], after: ["hand", "inbox"] });
  }, 60_000);

  test("a step forward again draws the later line's values", async () => {
    const h = await steppedBack(story(`if open then\n    ${STREAM}\n  end\n  text "{gold} gold"`), QUIET, "Two.");
    expect([words(h), painted(h).join().includes("2 gold")]).toEqual([[], true]);
    expect(await h.game.rollForward("beat")).toMatchObject({ moved: true });
    await settle(h);
    expect([words(h), painted(h).join().includes("3 gold")]).toEqual([["One.", "Two."], true]);
    await playTo(h, "The rain stops.");
    expect(words(h)).toEqual(["One.", "Two."]);
  }, 60_000);
});
