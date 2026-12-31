import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

const LAYOUT = `replace layout main {
  button "Go"
}
`;

const drawn = async (source: string) => {
  const h = createHarness(source, 0, { reactive: true });
  await h.ready;
  return h.snapshotFiltered("ui/create").map(({ params }: any) => [params.type, params.name, params.content?.text]);
};

describe("a component cannot take the name of a built-in element (I-3609)", () => {
  test.each(["", "replace "])("`%scomponent button` leaves a `button` line the built-in button", async (keyword) => {
    const own = `${keyword}component button {
  column.mine { text "Mine" }
}
`;
    expect(await drawn(own + LAYOUT)).toEqual(await drawn(LAYOUT));
  });
});
