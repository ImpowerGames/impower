import { DidChangeGameStateMessage } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import { DrawAheadMessage } from "@impower/spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import { afterEach, describe, expect, it } from "vitest";
import { PreviewHintMessage } from "../../src/main/workers/messages/PreviewHintMessage";
import { createPlayerHarness, MAIN_URI } from "./playerHarness";

const SOURCE = `define HAPPY as image with
  src = "https://example.com/happy.png"
end

define SAD as image with
  src = "https://example.com/sad.png"
end

scene start
  HERO:
    [[show portrait HAPPY]]
    The first line.

  HERO:
    The second line.
end
`;
const LINE = SOURCE.split("\n").findIndex((l) => l.includes("show portrait"));
const START = SOURCE.split("\n")[LINE]!.indexOf("HAPPY");

const replace = (text: string) => [
  {
    range: {
      start: { line: LINE, character: START },
      end: { line: LINE, character: START + "HAPPY".length },
    },
    text,
  },
];

let h: Awaited<ReturnType<typeof createPlayerHarness>> | undefined;

const open = async () => {
  h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line: LINE },
  });
  await h.compile();
  return h;
};

const hintsIn = (messages: any[]) =>
  messages
    .filter((m) => PreviewHintMessage.type.isNotification(m))
    .map((m) => m.params);

const draws = (messages: any[]) =>
  messages.filter((m) => m.method === DrawAheadMessage.method).length;

const states = (messages: any[]) =>
  messages
    .filter((m) => m.method === DidChangeGameStateMessage.method)
    .map((m) => m.params);

afterEach(() => {
  h?.dispose();
  h = undefined;
});

describe("the preview of a highlighted suggestion (#3499)", () => {
  it("asks the page for the suggestion's picture before its compile starts, and leaves the scene's window alone", async () => {
    const { workerState, toPage, suggest } = await open();
    const { compiler } = workerState.compilerState;
    const compile = compiler.previewCompile.bind(compiler);
    const askedBefore: any[][] = [];
    compiler.previewCompile = (params) => {
      askedBefore.push(hintsIn(toPage));
      return compile(params);
    };

    toPage.length = 0;
    await suggest(replace("SAD"), LINE);
    expect(askedBefore).toEqual([
      [{ cursor: [{ kind: "image", src: "https://example.com/sad.png" }], near: [], rest: null }],
    ]);

    toPage.length = 0;
    await suggest(replace("NOBODY"), LINE);
    expect(askedBefore.at(-1)).toEqual([]);
  }, 120_000);

  it("draws nothing ahead, while the script's own line does", async () => {
    const { toPage, suggest, closeSuggestions } = await open();
    expect(draws(toPage)).toBeGreaterThan(0);

    toPage.length = 0;
    await suggest(replace("SAD"), LINE);
    expect(toPage.some((m) => m.method === "ui/beat")).toBe(true);
    expect(draws(toPage)).toBe(0);

    toPage.length = 0;
    await closeSuggestions();
    expect(draws(toPage)).toBeGreaterThan(0);
  }, 120_000);

  it("publishes one state when it has displayed, and that state says the suggestion is showing", async () => {
    const { toEditor, suggest } = await open();
    toEditor.length = 0;
    await suggest(replace("SAD"), LINE);
    expect(states(toEditor).map((s) => s.completion?.status)).toEqual(["preparing", "showing"]);
    expect(states(toEditor).at(-1)!.position).toEqual({ uri: MAIN_URI, line: LINE });
  }, 120_000);
});
