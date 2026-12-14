import { describe, expect, it } from "vitest";
import { lastSearchStats } from "@impower/sparkdown/src/compiler/utils/planRoute";
import { createPlayerHarness, MAIN_URI, settle, writtenText } from "./playerHarness";

const script = (depth: number) => `scene start
  Hello.
  & local n = recurse(${depth})
  fin
end

function recurse(n)
  if n == 0 then
    return 0
  end
  return 1 + recurse(n - 1)
end
`;

const HELLO = 1;

describe("the preview of a line inside a self-recursive function", () => {
  it.each([
    ["the self-call, at depth 1", 1, 10],
    ["the self-call, at depth 6000", 6000, 10],
    ["the base case's return, at depth 50", 50, 8],
  ] as const)(
    "at %s, shows no beat and leaves the next line's preview prompt",
    async (_name, depth, line) => {
      const h = await createPlayerHarness({
        files: [{ uri: MAIN_URI, text: script(depth) }],
        startFrom: { file: MAIN_URI, line: HELLO },
      });
      try {
        await h.compile();
        await settle(40);
        const before = h.toRouter.length;
        await h.select(line);
        await settle(40);
        expect({
          text: writtenText(h.toRouter.slice(before)),
          nodes: lastSearchStats.nodesExpanded,
          steps: lastSearchStats.stepsUsed,
        }).toEqual({ text: "", nodes: 0, steps: 0 });
        const shown = h.toRouter.length;
        await h.select(HELLO);
        await settle(40);
        expect(writtenText(h.toRouter.slice(shown))).toContain("Hello.");
      } finally {
        h.dispose();
      }
    },
    120_000,
  );
});
