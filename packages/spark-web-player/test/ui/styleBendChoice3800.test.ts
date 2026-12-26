import { describe, expect, test } from "vitest";
import type { StylePictureWrite } from "../../../spark-engine/src/game/modules/ui/classes/messages/StyleBendsMessage";
import type { StyleBendReport } from "../../../spark-engine/src/game/modules/ui/classes/messages/StyleImageMessage";
import type { WriteImageInstruction } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { StyleBends } from "../../src/app/managers/StyleBends";

const FIRST = "box:first";
const SECOND = "box:second";
const THIRD = "box:third";

const writeTo = (picture: string, from?: string): StylePictureWrite => ({
  picture,
  instructions: [{ control: "show", name: `${from ?? "known"} to ${picture}` } as unknown as WriteImageInstruction],
  instant: false,
  ...(from ? { from } : {}),
});

const FROM_ANY = [FIRST, SECOND, THIRD].flatMap((from) => [FIRST, SECOND, THIRD].filter((picture) => picture !== from).map((picture) => writeTo(picture, from)));

async function chosen(standing: string, named: string, writes: StylePictureWrite[], drawn = true, hidden = false) {
  const holder = document.createElement("div");
  holder.style.display = hidden ? "none" : "";
  holder.innerHTML = `<div class="image">${standing ? `<span image="${standing}"></span>` : ""}</div>`;
  document.body.replaceChildren(holder);
  const reports: StyleBendReport[] = [];
  const played: string[] = [];
  const bends = new StyleBends({
    overlay: () => document.body,
    element: () => holder,
    holder: () => holder,
    picture: () => named,
    sample: () => named,
    applying: () => false,
    draws: () => true,
    drawn: () => drawn,
    discard: () => {},
    write: async (_target, instructions) => {
      played.push(...instructions.map((each) => (each as unknown as { name: string }).name));
    },
    show: () => {},
    refit: () => {},
    report: (params) => reports.push(params),
  });
  const moved = await bends.bend({ bend: 4, choices: [{ element: "box", target: "box", writes }] });
  return { played, reports, moved };
}

describe("a line whose sender had not heard which picture the page stands on (#3800)", () => {
  test("bends from the picture that stands", async () => {
    expect(await chosen(SECOND, FIRST, [writeTo(SECOND), writeTo(THIRD), ...FROM_ANY])).toEqual({
      played: [`${SECOND} to ${FIRST}`],
      reports: [{ element: "box", image: FIRST, bend: 4, stands: FIRST, drew: true }],
      moved: ["box"],
    });
  });

  test("leaves the picture that stands when its style still names it", async () => {
    expect(await chosen(SECOND, SECOND, [writeTo(SECOND), writeTo(THIRD), ...FROM_ANY])).toEqual({
      played: [],
      reports: [{ element: "box", image: SECOND, bend: 4, stands: SECOND }],
      moved: [],
    });
  });

  test("says which picture stands when it cannot play the one its style names", async () => {
    expect(await chosen(SECOND, FIRST, [writeTo(SECOND), writeTo(THIRD), ...FROM_ANY], false)).toEqual({
      played: [],
      reports: [{ element: "box", image: FIRST, bend: 4, stands: SECOND }],
      moved: [],
    });
  });
});

test("a line whose sender knew the picture bends to the one its style names", async () => {
  expect(await chosen(FIRST, SECOND, [writeTo(SECOND), writeTo(THIRD)])).toEqual({
    played: [`known to ${SECOND}`],
    reports: [{ element: "box", image: SECOND, bend: 4, stands: SECOND, drew: true }],
    moved: ["box"],
  });
});

test.each([
  ["a picture its style no longer names", FIRST, "", FIRST],
  ["a picture in a box that is not shown", FIRST, "", FIRST, true],
  ["no picture", "", FIRST, ""],
] as [string, string, string, string, boolean?][])("says that %s stands when no write came for what its style names", async (_, standing, named, stands, hidden = false) => {
  expect(await chosen(standing, named, [], true, hidden)).toEqual({
    played: [],
    reports: [{ element: "box", image: named, bend: 4, stands }],
    moved: [],
  });
});

test("says which picture stands when its style names that one and no write came for it", async () => {
  expect(await chosen(FIRST, FIRST, [writeTo(SECOND)])).toEqual({
    played: [],
    reports: [{ element: "box", image: FIRST, bend: 4, stands: FIRST }],
    moved: [],
  });
});
