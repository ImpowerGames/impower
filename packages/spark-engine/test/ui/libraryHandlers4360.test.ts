import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

const clicked = async (handler: string): Promise<string[]> => {
  const h = createHarness(
    `store hits = 0
store list = {}
store kept = function() hits = hits + 1 end
function own()
  hits = hits + 1
end
layout sheet {
  text "Hits: {hits} {#list}"
  button @click=${handler} {
    text "Go"
  }
}
scene start
  A.
end
`,
    0,
    { reactive: true },
  );
  await h.ready;
  const id = h.observedElementIds()[0];
  expect(id).toBeTruthy();
  h.reset();
  h.emitEvent("click", id!);
  const errors = h.messages.filter(({ method }) => method === "game/runtimeError").map(({ params }) => `error: ${params.message}`);
  const texts = h.snapshotFiltered("ui/update").map((update: any) => update.params?.content?.text);
  return [...errors, ...texts.filter((text) => text?.startsWith("Hits:"))];
};

describe("a function a layout's handler names", { timeout: 240_000 }, () => {
  test.each([
    ["a library function", "pcall(own)", "Hits: 1 0"],
    ["a library function that raises", 'error("raised")', "error: raised"],
    ["a library function with a dotted name", "table.insert(list, 1)", "Hits: 0 1"],
    ["a function kept in a store", "kept()", "Hits: 1 0"],
    ["a declared function", "own()", "Hits: 1 0"],
    ["a declared function's name alone", "own", "Hits: 1 0"],
  ])("%s runs when it is clicked", async (_, handler, expected) => {
    expect(await clicked(handler)).toEqual([expected]);
  });

  test.each(["error", "table.insert", "kept"])("%s runs nothing as a name alone", async (handler) => {
    expect(await clicked(handler)).toEqual([]);
  });
});
